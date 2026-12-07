import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Trophy, Loader2, ChevronLeft, ChevronRight, Star, Zap, CalendarCheck, ChevronDown } from 'lucide-react';
import { API_BASE_URL } from '../../config/api';

// Engineers' monthly leaderboard (routes/leaderboard.js). Super Admin: every branch, or one; branch admins and
// engineers: their branch. Tap a row for how the points were earned.
const BADGES = {
  champion: ['Champion', Trophy, '#b45309', '#fef3c7'],
  zeroReturns: ['Zero returns', Star, '#047857', '#d1fae5'],
  fastest: ['Fastest', Zap, '#1d4ed8', '#dbeafe'],
  regular: ['Most days', CalendarCheck, '#7c3aed', '#ede9fe'],
};
const MEDAL = ['🥇', '🥈', '🥉'];
const ymNow = () => new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 7);
const shiftYm = (ym, d) => { const [y, m] = ym.split('-').map(Number); const t = new Date(Date.UTC(y, m - 1 + d, 15)); return t.toISOString().slice(0, 7); };

export function useLeaderboardTop() {
  const [top, setTop] = useState(null);
  useEffect(() => {
    fetch(`${API_BASE_URL}/api/leaderboard`).then((r) => (r.ok ? r.json() : null)).then((d) => {
      if (!d) return;
      const leader = d.rows.find((r) => r.points > 0);
      const mine = d.me ? d.rows.find((r) => r.id === d.me) : null;
      setTop({ leader, mine, label: d.label });
    }).catch(() => {});
  }, []);
  return top;
}

export default function Leaderboard() {
  const [ym, setYm] = useState(ymNow());
  const [branch, setBranch] = useState('');
  const [view, setView] = useState('people'); // people | branches
  const [d, setD] = useState(null);
  const [open, setOpen] = useState(null);
  useEffect(() => {
    setD(null);
    fetch(`${API_BASE_URL}/api/leaderboard?month=${ym}${branch ? `&branch=${encodeURIComponent(branch)}` : ''}`, { cache: 'no-store' })
      .then(async (r) => { const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || 'Could not load.'); return j; })
      .then(setD).catch((e) => setD({ error: e.message }));
  }, [ym, branch]);
  const [branchList, setBranchList] = useState([]);
  useEffect(() => {
    fetch(`${API_BASE_URL}/api/branches`).then((r) => (r.ok ? r.json() : [])).then((l) => setBranchList(Array.isArray(l) ? l.filter((b) => b.status !== 'Inactive') : [])).catch(() => {});
  }, []);

  const rows = d && d.rows ? d.rows : [];
  const me = d && d.me ? rows.find((r) => r.id === d.me) : null;
  return (
    <div className="lb">
      <div className="lb-head">
        <span className="lb-ic"><Trophy size={20} /></span>
        <span className="lb-ht"><b>Leaderboard</b><small>Engineers ranked by points this month</small></span>
      </div>
      <div className="lb-month">
        <button type="button" onClick={() => setYm(shiftYm(ym, -1))} aria-label="Previous month"><ChevronLeft size={18} /></button>
        <span>{d && d.label ? d.label : ' '}{d && d.current ? ' · so far' : ''}</span>
        <button type="button" onClick={() => setYm(shiftYm(ym, 1))} disabled={ym >= ymNow()} aria-label="Next month"><ChevronRight size={18} /></button>
      </div>
      {d && d.canPickBranch && (
        <div className="lb-filters">
          <select value={branch} onChange={(e) => setBranch(e.target.value)} aria-label="Branch">
            <option value="">All branches</option>
            {branchList.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </select>
          {!branch && (
            <div className="lb-seg" role="tablist">
              <button role="tab" aria-selected={view === 'people'} className={view === 'people' ? 'on' : ''} onClick={() => setView('people')}>Engineers</button>
              <button role="tab" aria-selected={view === 'branches'} className={view === 'branches' ? 'on' : ''} onClick={() => setView('branches')}>Branches</button>
            </div>
          )}
        </div>
      )}

      {!d ? <div className="lb-empty"><Loader2 size={18} className="spin" /></div> : d.error ? <div className="lb-empty">{d.error}</div> : (
        <>
          {me && (
            <div className="lb-me">
              <span>Your place</span>
              <b>{me.rank ? `#${me.rank}` : '—'}</b>
              <span>{me.points} points{me.badges.length ? ` · ${me.badges.map((k) => BADGES[k][0]).join(', ')}` : ''}</span>
            </div>
          )}

          {view === 'branches' && !branch && d.canPickBranch ? (
            <div className="lb-list">
              {d.branches.length === 0 && <div className="lb-empty">No points yet this month.</div>}
              {d.branches.map((b, i) => (
                <div className="lb-row" key={b.id}>
                  <span className="lb-rank">{i < 3 && b.perEngineer > 0 ? MEDAL[i] : i + 1}</span>
                  <span className="lb-who"><b>{b.name}</b><small>{b.engineers} engineer{b.engineers === 1 ? '' : 's'} · {b.approved} approved{b.firstTimePct !== null ? ` · ${b.firstTimePct}% first time` : ''}</small></span>
                  <span className="lb-pts"><b>{b.perEngineer}</b><small>per engineer</small></span>
                </div>
              ))}
            </div>
          ) : (
            <div className="lb-list">
              {rows.length === 0 && <div className="lb-empty">No engineers here yet.</div>}
              {rows.map((r) => (
                <div key={r.id} className={`lb-row-wrap${r.id === (d && d.me) ? ' me' : ''}`}>
                  <button type="button" className="lb-row" onClick={() => setOpen(open === r.id ? null : r.id)} aria-expanded={open === r.id}>
                    <span className="lb-rank">{r.rank && r.rank <= 3 ? MEDAL[r.rank - 1] : r.rank || '—'}</span>
                    <span className="lb-who">
                      <b>{r.name}</b>
                      <small>{[!branch && d.scope === 'all' ? r.branchName : '', `${r.approved} approved`, r.firstTimePct !== null ? `${r.firstTimePct}% first time` : '', r.returned ? `${r.returned} returned` : ''].filter(Boolean).join(' · ')}</small>
                      {r.badges.length > 0 && (
                        <span className="lb-badges">{r.badges.map((k) => { const [l, I, c, bg] = BADGES[k]; return <span key={k} style={{ color: c, background: bg }}><I size={12} /> {l}</span>; })}</span>
                      )}
                    </span>
                    <span className="lb-pts"><b>{r.points}</b><small>points</small></span>
                    <ChevronDown size={16} className={`lb-ch${open === r.id ? ' up' : ''}`} />
                  </button>
                  {open === r.id && (
                    <div className="lb-break">
                      <span>{r.approved} approved × 10</span><b>+{r.parts.approved}</b>
                      <span>{r.firstTime} first time × 5</span><b>+{r.parts.firstTime}</b>
                      <span>{r.fast} within {d.fastDays} days × 3</span><b>+{r.parts.fast}</b>
                      <span>{r.present} day{r.present === 1 ? '' : 's'} present × 1</span><b>+{r.parts.present}</b>
                      <span>{r.returned} returned × 3</span><b className={r.returned ? 'neg' : ''}>{r.parts.returned ? r.parts.returned : '0'}</b>
                      {r.avgDays !== null && <><span>Average time to submit</span><b>{r.avgDays} day{r.avgDays === 1 ? '' : 's'}</b></>}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
          <p className="lb-note">Points: +10 per report approved, +5 more if approved first time, +3 if submitted within {d.fastDays} days of the case coming in, +1 per day present, −3 per report returned for corrections. Winners are announced on the 1st of every month.</p>
        </>
      )}
      <style>{`
        .lb { display: flex; flex-direction: column; gap: 12px; }
        .lb-head { display: flex; align-items: center; gap: 10px; }
        .lb-ic { width: 40px; height: 40px; border-radius: 12px; background: #f59e0b; color: #fff; display: grid; place-items: center; flex: none; }
        .lb-ht { display: flex; flex-direction: column; } .lb-ht b { font-size: 17px; color: #0f172a; } .lb-ht small { font-size: 12.5px; color: #64748b; }
        .lb-month { display: flex; align-items: center; justify-content: space-between; font-weight: 700; font-size: 15px; color: #0f172a; }
        .lb-month button { width: 36px; height: 36px; border-radius: 50%; border: 1px solid #e2e8f0; background: #fff; display: grid; place-items: center; cursor: pointer; color: #334155; }
        .lb-month button:disabled { opacity: .35; }
        .lb-filters { display: flex; flex-direction: column; gap: 8px; }
        .lb-filters select { width: 100%; border: 1px solid #e2e8f0; border-radius: 12px; padding: 10px 12px; font-size: 15px; background: #fff; font-family: inherit; }
        .lb-seg { display: flex; gap: 4px; background: #e2e8f0; border-radius: 10px; padding: 3px; }
        .lb-seg button { flex: 1; border: 0; background: none; border-radius: 8px; padding: 8px; font-weight: 600; font-size: 14px; color: #475569; cursor: pointer; font-family: inherit; }
        .lb-seg button.on { background: #fff; color: #0f172a; box-shadow: 0 1px 2px rgba(15,23,42,.1); }
        .lb-me { display: flex; align-items: center; gap: 10px; background: #fffbeb; border: 1px solid #fde68a; border-radius: 14px; padding: 10px 14px; font-size: 13px; color: #92400e; }
        .lb-me b { font-size: 22px; color: #b45309; }
        .lb-list { background: #fff; border: 1px solid #eef2f7; border-radius: 14px; overflow: hidden; }
        .lb-row-wrap { border-top: 1px solid #f1f5f9; } .lb-row-wrap:first-child { border-top: 0; }
        .lb-row-wrap.me { background: #fffbeb; }
        .lb-row { width: 100%; display: flex; align-items: center; gap: 10px; padding: 10px 12px; border: 0; background: none; text-align: left; cursor: pointer; font-family: inherit; color: inherit; border-top: 1px solid #f1f5f9; }
        .lb-list > .lb-row:first-child, .lb-row-wrap > .lb-row { border-top: 0; }
        .lb-rank { width: 30px; flex: none; text-align: center; font-size: 18px; font-weight: 700; color: #64748b; }
        .lb-who { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
        .lb-who b { font-size: 15px; color: #0f172a; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        .lb-who small { font-size: 12px; color: #64748b; line-height: 1.35; }
        .lb-badges { display: flex; flex-wrap: wrap; gap: 4px; margin-top: 2px; }
        .lb-badges span { display: inline-flex; align-items: center; gap: 3px; font-size: 11px; font-weight: 700; border-radius: 99px; padding: 2px 7px; }
        .lb-pts { flex: none; display: flex; flex-direction: column; align-items: flex-end; } .lb-pts b { font-size: 19px; color: #0f172a; } .lb-pts small { font-size: 11px; color: #94a3b8; }
        .lb-ch { color: #94a3b8; flex: none; transition: transform .15s; } .lb-ch.up { transform: rotate(180deg); }
        .lb-break { display: grid; grid-template-columns: 1fr auto; gap: 4px 12px; padding: 0 14px 12px 52px; font-size: 13px; color: #475569; }
        .lb-break b { text-align: right; color: #047857; } .lb-break b.neg { color: #dc2626; }
        .lb-empty { display: flex; justify-content: center; padding: 20px; color: #64748b; font-size: 14px; }
        .lb-note { font-size: 12px; color: #64748b; line-height: 1.45; margin: 0; }
        body.dark-theme .lb-ht b, body.dark-theme .lb-month, body.dark-theme .lb-who b, body.dark-theme .lb-pts b { color: #fff; }
        body.dark-theme .lb-list, body.dark-theme .lb-month button, body.dark-theme .lb-filters select { background: #1c1c1e; border-color: #3a3a3c; color: #fff; }
        body.dark-theme .lb-row-wrap.me, body.dark-theme .lb-me { background: #2a2410; border-color: #854d0e; }
        body.dark-theme .lb-seg { background: #2c2c2e; } body.dark-theme .lb-seg button.on { background: #3a3a3c; color: #fff; }
      `}</style>
    </div>
  );
}

export function LeaderboardSheet({ onClose }) {
  return createPortal(
    <div className="fs-bg" onClick={onClose}>
      <div className="fs-sheet" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label="Leaderboard">
        <div className="fs-nav"><span /><span className="fs-title">Leaderboard</span><button type="button" className="fs-link fs-strong" onClick={onClose}>Done</button></div>
        <Leaderboard />
      </div>
    </div>,
    document.body,
  );
}
