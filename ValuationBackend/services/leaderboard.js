// Engineers' monthly leaderboard (India time). Points are simple and shown to everyone, so each engineer knows how
// to climb: +10 per report approved, +5 more if approved first time (never returned), +3 if submitted within 2 days of
// the case coming in, +1 per day present, −3 per report returned for corrections. Same numbers as the daily reports.
const ValuationCase = require('../models/ValuationCase');
const ValuationCaseVersion = require('../models/ValuationCaseVersion');
const Attendance = require('../models/Attendance');
const User = require('../models/User');
const Branch = require('../models/Branch');
const { istParts, istDate } = require('./istTime');

const DAY = 86400000;
const POINTS = { approved: 10, firstTime: 5, fast: 3, present: 1, returned: -3 };
const FAST_DAYS = 2;
const MIN_FOR_BADGE = 3; // approved reports needed before "zero returns" / "fastest" count

/** 'YYYY-MM' (India time) → { from, to, label, ym } */
function monthRange(ym) {
  const now = istParts(new Date()).ymd.slice(0, 7);
  const m = /^\d{4}-(0[1-9]|1[0-2])$/.test(String(ym || '')) ? ym : now;
  const [y, mo] = m.split('-').map(Number);
  const next = mo === 12 ? `${y + 1}-01` : `${y}-${String(mo + 1).padStart(2, '0')}`;
  const from = istDate(`${m}-01`, 0);
  const to = istDate(`${next}-01`, 0);
  const label = istDate(`${m}-15`, 12 * 60).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', month: 'long', year: 'numeric' });
  return { ym: m, from, to, label, current: m === now };
}

/** Leaderboard for a month. branchId: only that branch (null = every branch). */
async function leaderboard(ym, { branchId = null } = {}) {
  const range = monthRange(ym);
  const engineers = await User.find({ role: 'ENGINEER', status: { $ne: 'Inactive' }, ...(branchId ? { branchId } : {}) })
    .select('id username name branchId').lean();
  const ids = engineers.flatMap((e) => [e.id, e.username].filter(Boolean));
  const inRange = (d) => d && new Date(d) >= range.from && new Date(d) < range.to;
  const [att, cases, branches] = await Promise.all([
    Attendance.find({ userId: { $in: ids }, attendanceType: 'Clock-In', timestamp: { $gte: range.from, $lt: range.to } }).select('userId timestamp').lean(),
    ValuationCase.find({ assignedEngineerId: { $in: ids }, $or: [{ approvedAt: { $gte: range.from, $lt: range.to } }, { returnedAt: { $gte: range.from, $lt: range.to } }] })
      .select('id assignedEngineerId approvedAt returnedAt createdAt requestedAt').lean(),
    Branch.find({}).select('id name').lean(),
  ]);
  const branchName = Object.fromEntries(branches.map((b) => [b.id, b.name]));
  // Every submission of these cases: how many times each was sent (1 = approved first time) and the first send time
  const versions = await ValuationCaseVersion.find({ caseId: { $in: cases.map((c) => c.id) } }).select('caseId version submittedAt').lean();
  const sends = new Map();
  for (const v of versions) {
    const s = sends.get(v.caseId) || { max: 0, first: null };
    s.max = Math.max(s.max, v.version || 0);
    if (!s.first || new Date(v.submittedAt) < s.first) s.first = new Date(v.submittedAt);
    sends.set(v.caseId, s);
  }

  const rows = engineers.map((e) => {
    const mine = (uid) => uid === e.id || uid === e.username;
    const c = cases.filter((x) => mine(x.assignedEngineerId));
    const approvedCases = c.filter((x) => inRange(x.approvedAt));
    const firstTime = approvedCases.filter((x) => (sends.get(x.id)?.max || 1) <= 1).length;
    const days = approvedCases.map((x) => {
      const s = sends.get(x.id); const start = x.requestedAt || x.createdAt;
      return s && s.first && start ? Math.max(0, (s.first - new Date(start)) / DAY) : null;
    }).filter((d) => d !== null);
    const fast = days.filter((d) => d <= FAST_DAYS).length;
    const returned = c.filter((x) => inRange(x.returnedAt)).length;
    const present = new Set(att.filter((r) => mine(r.userId)).map((r) => istParts(new Date(r.timestamp)).ymd)).size;
    const parts = {
      approved: approvedCases.length * POINTS.approved, firstTime: firstTime * POINTS.firstTime,
      fast: fast * POINTS.fast, present: present * POINTS.present, returned: returned * POINTS.returned,
    };
    const points = Math.max(0, Object.values(parts).reduce((a, b) => a + b, 0));
    return {
      id: e.id, name: e.name || e.username, branchId: e.branchId || null, branchName: branchName[e.branchId] || '',
      approved: approvedCases.length, firstTime, fast, returned, present,
      avgDays: days.length ? Math.round((days.reduce((a, b) => a + b, 0) / days.length) * 10) / 10 : null,
      firstTimePct: approvedCases.length ? Math.round((firstTime / approvedCases.length) * 100) : null,
      points, parts, badges: [],
    };
  });

  rows.sort((a, b) => b.points - a.points || b.approved - a.approved || a.name.localeCompare(b.name));
  let rank = 0; let prev = null;
  rows.forEach((r, i) => { if (r.points !== prev) { rank = i + 1; prev = r.points; } r.rank = r.points > 0 ? rank : null; });

  // Badges
  const top = rows[0];
  if (top && top.points > 0) top.badges.push('champion');
  rows.filter((r) => r.approved >= MIN_FOR_BADGE && r.returned === 0).forEach((r) => r.badges.push('zeroReturns'));
  const speedy = rows.filter((r) => r.approved >= MIN_FOR_BADGE && r.avgDays !== null).sort((a, b) => a.avgDays - b.avgDays)[0];
  if (speedy) speedy.badges.push('fastest');
  const mostDays = Math.max(0, ...rows.map((r) => r.present));
  if (mostDays >= 5) rows.filter((r) => r.present === mostDays).forEach((r) => r.badges.push('regular'));

  // Branch totals (points per engineer, so a small branch can win too)
  const byBranch = new Map();
  for (const r of rows) {
    if (!r.branchId) continue;
    const b = byBranch.get(r.branchId) || { id: r.branchId, name: r.branchName, engineers: 0, points: 0, approved: 0, firstTime: 0 };
    b.engineers += 1; b.points += r.points; b.approved += r.approved; b.firstTime += r.firstTime;
    byBranch.set(r.branchId, b);
  }
  const branchRows = [...byBranch.values()].map((b) => ({
    ...b, perEngineer: b.engineers ? Math.round(b.points / b.engineers) : 0,
    firstTimePct: b.approved ? Math.round((b.firstTime / b.approved) * 100) : null,
  })).sort((a, b) => b.perEngineer - a.perEngineer);

  return { month: range.ym, label: range.label, current: range.current, points: POINTS, fastDays: FAST_DAYS, rows, branches: branchRows };
}

module.exports = { leaderboard, monthRange, POINTS };
