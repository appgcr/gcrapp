const express = require('express');
const router = express.Router();
const Notification = require('../models/Notification');
const { notify } = require('../services/notify');
const { authenticateToken, requireRole } = require('../middleware/auth');
const User = require('../models/User');
const { TYPE_TO_CATEGORY } = require('../services/notificationCategories');
const mongoose = require('mongoose');

// GET /api/notifications/stats?days=30 — Super Admin: how useful each alert type is.
// (Declared before '/:user' so "stats" isn't treated as a user id.)
// GET /api/notifications/delivery?type=good_morning&date=2026-11-27 — Super Admin: who got this notification, did it
// reach their phone, did they open / see it. One row per person (latest of that day).
const DELIVERY_TYPES = {
  good_morning: ['good_morning'], daily_report: ['daily_report'], weekly_report: ['weekly_report'],
  checkin_reminder: ['checkin_reminder'], login_approval: ['login_approval'], announcement: ['announcement'],
  case_assigned: ['case_assigned'], morning_digest: ['morning_digest'], good_evening: ['good_evening'], revaluation_due: ['revaluation_due'], leaderboard: ['leaderboard'],
};
router.get('/delivery', authenticateToken, requireRole('SUPER_ADMIN'), async (req, res) => {
  try {
    const kind = DELIVERY_TYPES[req.query.type] ? req.query.type : 'good_morning';
    const ymd = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.date || '')) ? String(req.query.date) : new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
    const start = new Date(`${ymd}T00:00:00+05:30`); const end = new Date(start.getTime() + 86400000);
    const list = await Notification.find({ type: { $in: DELIVERY_TYPES[kind] }, createdAt: { $gte: start, $lt: end } })
      .select('targetUser branchId title pushStatus pushResult deliverAfter readAt openedAt mutedFor createdAt').sort({ createdAt: -1 }).lean();
    // 'ADMIN' alerts (e.g. sign-in approvals, announcements) are one record for many people: shown as one row
    const ids = [...new Set(list.map((n) => n.targetUser).filter((t) => t && t !== 'ADMIN'))];
    const users = await User.find({ $or: [{ id: { $in: ids } }, { username: { $in: ids } }] }).select('id username name role branchId').lean();
    const Branch = require('../models/Branch');
    const bnames = Object.fromEntries((await Branch.find({}).select('id name').lean()).map((b) => [b.id, b.name]));
    const seen = new Set();
    const rows = [];
    for (const n of list) {
      const key = n.targetUser;
      if (seen.has(key)) continue; seen.add(key);
      const u = users.find((x) => x.id === key || x.username === key);
      const pr = n.pushResult || {};
      const phone = n.pushStatus === 'muted' ? 'off' : n.pushStatus === 'held' ? 'held' : pr.sent > 0 ? 'delivered'
        : pr.reason === 'no-devices' ? 'no-phone' : pr.reason === 'fcm-disabled' ? 'server-off' : pr.failed > 0 ? 'failed' : n.pushStatus === 'sent' ? 'unknown' : 'pending';
      rows.push({
        to: u ? u.name || u.username : key === 'ADMIN' ? 'Admins' : key, role: u ? (u.role === 'ADMIN' ? 'Branch Admin' : u.role === 'SUPER_ADMIN' ? 'Super Admin' : u.role === 'ENGINEER' ? 'Engineer' : u.role) : '',
        branch: u && u.branchId ? bnames[u.branchId] || '' : '', title: n.title, at: n.createdAt, phone, deliverAfter: n.deliverAfter,
        openedAt: n.openedAt, readAt: n.readAt,
      });
    }
    const totals = {
      people: rows.length,
      delivered: rows.filter((r) => r.phone === 'delivered').length,
      notOnPhone: rows.filter((r) => ['no-phone', 'server-off', 'failed', 'off'].includes(r.phone)).length,
      opened: rows.filter((r) => r.openedAt || r.readAt).length,
    };
    res.json({ type: kind, date: ymd, totals, rows });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/stats', authenticateToken, requireRole('SUPER_ADMIN'), async (req, res) => {
  try {
    const days = Math.min(365, Math.max(1, parseInt(req.query.days, 10) || 30));
    const since = new Date(Date.now() - days * 24 * 3600 * 1000);
    const rows = await Notification.find({ createdAt: { $gte: since } })
      .select('type title createdAt readAt openedAt pushStatus mutedFor priority').lean();

    const byType = new Map();
    for (const n of rows) {
      const cat = TYPE_TO_CATEGORY.get(n.type);
      const key = n.type || 'general';
      const g = byType.get(key) || {
        type: key, label: cat ? cat.label : (n.title || key), audience: cat ? cat.role : 'ALL',
        sent: 0, pushed: 0, held: 0, muted: 0, read: 0, opened: 0, readDelays: [],
      };
      g.sent += 1;
      if (n.pushStatus === 'sent' || n.pushStatus === 'bundled') g.pushed += 1;
      if (n.pushStatus === 'held') g.held += 1;
      if (n.pushStatus === 'muted' || (n.mutedFor && n.mutedFor.length)) g.muted += 1;
      if (n.openedAt) g.opened += 1;
      if (n.readAt || n.openedAt) {
        g.read += 1;
        const at = new Date(n.openedAt || n.readAt) - new Date(n.createdAt);
        if (at >= 0) g.readDelays.push(at);
      }
      byType.set(key, g);
    }

    const median = (a) => { if (!a.length) return null; const b = [...a].sort((x, y) => x - y); const m = Math.floor(b.length / 2); return b.length % 2 ? b[m] : (b[m - 1] + b[m]) / 2; };
    const types = [...byType.values()].map((g) => ({
      type: g.type, label: g.label, audience: g.audience,
      sent: g.sent, pushed: g.pushed, held: g.held, muted: g.muted,
      read: g.read, opened: g.opened,
      readRate: g.sent ? Math.round((g.read / g.sent) * 100) : 0,
      medianMinutesToRead: g.readDelays.length ? Math.round(median(g.readDelays) / 60000) : null,
    })).sort((a, b) => b.sent - a.sent);

    const total = types.reduce((t, x) => ({ sent: t.sent + x.sent, read: t.read + x.read, opened: t.opened + x.opened }), { sent: 0, read: 0, opened: 0 });
    res.json({ days, since, total: { ...total, readRate: total.sent ? Math.round((total.read / total.sent) * 100) : 0 }, types });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/notifications/opened — the user tapped a phone notification. Body: { ids: [...] }
// POST /api/notifications/test-push — "Send test notification" in Settings: checks the server can send, this person
// has a phone registered, then (after a few seconds, so the app can be closed) sends a real phone notification.
const lastTest = new Map(); // userId → { at, sent, failed, errors } (shown when the app is opened again)
router.get('/test-push', authenticateToken, (req, res) => res.json(lastTest.get(req.user.id) || null));
router.post('/test-push', authenticateToken, async (req, res) => {
  try {
    const User = require('../models/User');
    const { sendPush } = require('../services/notify');
    const { fcmStatus } = require('../config/services');
    const status = typeof fcmStatus === 'function' ? fcmStatus() : 'unknown';
    const me = await User.findOne({ id: req.user.id }).select('id name pushTokens').lean();
    const devices = ((me && me.pushTokens) || []).map((t) => ({ platform: t.platform || 'phone', updatedAt: t.updatedAt }));
    if (status !== 'ready') return res.json({ ok: false, problem: 'server', detail: status, devices: devices.length });
    if (!devices.length) return res.json({ ok: false, problem: 'no-device', devices: 0 });
    const delay = Math.min(30, Math.max(0, Number((req.body || {}).delaySeconds) || 10));
    res.json({ ok: true, devices: devices.length, platforms: [...new Set(devices.map((d) => d.platform))], delaySeconds: delay });
    // After the reply: wait, then send (the person closes the app meanwhile, so it shows in the notification panel)
    setTimeout(() => {
      sendPush([me], { title: 'Test notification', message: 'Phone notifications are working for Gouru Valuations.', type: 'system', priority: 'urgent' })
        .then((r) => { lastTest.set(req.user.id, { at: new Date(), ...r }); console.log('test push:', req.user.id, JSON.stringify(r)); })
        .catch((err) => { lastTest.set(req.user.id, { at: new Date(), sent: 0, failed: 1, errors: [err.message] }); console.warn('test push failed:', err.message); });
    }, delay * 1000);
  } catch (err) {
    if (!res.headersSent) res.status(500).json({ error: err.message });
  }
});

router.post('/opened', authenticateToken, async (req, res) => {
  try {
    const ids = (Array.isArray(req.body?.ids) ? req.body.ids : [])
      .map(String).filter((id) => mongoose.Types.ObjectId.isValid(id)).slice(0, 50);
    if (!ids.length) return res.status(400).json({ error: 'ids are required.' });
    const now = new Date();
    await Notification.updateMany({ _id: { $in: ids }, openedAt: null }, { $set: { openedAt: now } });
    await Notification.updateMany({ _id: { $in: ids }, readAt: null }, { $set: { readAt: now, isRead: true } });
    res.json({ success: true });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// GET /api/notifications/:user
// :user can be 'ADMIN' or the employee ID
router.get('/:user', authenticateToken, async (req, res) => {
  try {
    const want = req.params.user;
    let filter;
    if (want === 'ADMIN') {
      // Admin alerts: Super Admin sees all (or the branch being viewed); Branch Admin only theirs
      if (!['ADMIN', 'SUPER_ADMIN'].includes(req.user.role)) return res.json([]);
      const b = req.user.role === 'ADMIN' ? (req.user.branchId || '__none__') : (req.headers['x-branch-scope'] && req.headers['x-branch-scope'] !== 'all' ? req.headers['x-branch-scope'] : null);
      filter = b ? { targetUser: 'ADMIN', $or: [{ branchId: b }, { branchId: null, type: 'announcement' }] } : { targetUser: 'ADMIN' };
    } else {
      if (want !== req.user.id && want !== req.user.username && req.user.role !== 'SUPER_ADMIN') return res.json([]);
      filter = { targetUser: want };
    }
    const notifications = await Notification.find(filter)
      .sort({ createdAt: -1 })
      .limit(50);
    res.json(notifications);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/notifications — e.g. admin announcements.
// Accepts { targetUser | userId, title, message, caseId? } and also sends a phone push.
router.post('/', authenticateToken, async (req, res) => {
  try {
    const { title, message, caseId = '', type = 'announcement' } = req.body || {};
    const targetUser = req.body?.targetUser || req.body?.userId;
    if (!targetUser || !title || !message) {
      return res.status(400).json({ error: 'targetUser (or userId), title and message are required.' });
    }
    // Engineers may only alert their own branch's admins; a Branch Admin only their own branch
    const role = req.user.role;
    if (!['SUPER_ADMIN', 'ADMIN', 'ENGINEER'].includes(role)) return res.status(403).json({ error: 'Not allowed.' });
    let branchId = null;
    if (targetUser === 'ADMIN') {
      branchId = role === 'SUPER_ADMIN' ? null : (req.user.branchId || null);
    } else if (role === 'ENGINEER') {
      return res.status(403).json({ error: 'Engineers can only send alerts to their admin.' });
    } else if (role === 'ADMIN') {
      const to = await User.findOne({ $or: [{ id: targetUser }, { username: targetUser }] }).select('branchId').lean();
      if (!to || to.branchId !== req.user.branchId) return res.status(403).json({ error: 'That person is in another branch.' });
    }
    // Announcements are sent deliberately by the admin → deliver immediately
    const result = await notify({ to: targetUser, branchId, title, message, caseId, type, priority: 'urgent' });
    if (!result) return res.status(500).json({ error: 'Could not save notification.' });
    res.status(201).json({ ...result.record.toObject(), push: result.push });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// PUT /api/notifications/:id/read
router.put('/:id/read', authenticateToken, async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) return res.status(400).json({ error: 'Bad notification id.' });
    // Keep the FIRST read time (engagement tracking)
    await Notification.updateOne({ _id: req.params.id, readAt: null }, { $set: { readAt: new Date() } });
    const updated = await Notification.findByIdAndUpdate(
      req.params.id,
      { isRead: true },
      { new: true }
    );
    res.json(updated);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

module.exports = router;
