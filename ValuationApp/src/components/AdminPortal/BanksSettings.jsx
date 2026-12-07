import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Plus, Loader2, Landmark, Search, X, MapPin } from 'lucide-react';
import toast from 'react-hot-toast';
import { API_BASE_URL } from '../../config/api';
import { banksChanged } from '../../utils/banks';
import { BANKS } from '../../config/site';

const TYPES = [
  ['house', 'Independent House'],
  ['apartment', 'Apartment'],
  ['openSite', 'Open Site'],
  ['agriculture', 'Agriculture Land'],
  ['industrial', 'Industrial Unit'],
];


// No logo file yet: the lender's name, neatly in the same white box ("Shriram Finance", not "SHRIR")
const logoText = (b) => String(b.name || '').replace(/\(.*?\)/g, '').replace(/\b(ltd|limited|pvt|private|co|company)\.?$/i, '').trim().split(/\s+/).slice(0, 3).join(' ');

// Official logo (public/bank-logos/<key>.png) for the 13 built-in banks — matched by the bank's format key or name.
const logoFor = (b) => {
  const name = (b.name || '').trim().toLowerCase();
  const hit = BANKS.find((k) => k.logo && (k.key === b.format || k.name.toLowerCase() === name));
  return hit ? `/bank-logos/${hit.key}.png` : null;
};

const isSet = (p) => p && p.realizable != null && p.distress != null;
const pctSummary = (b) => {
  const set = TYPES.filter(([k]) => isSet(b.policies?.[k])).length;
  return set === TYPES.length ? 'All % set' : set === 0 ? '% not set' : `% set for ${set} of ${TYPES.length}`;
};

/** Super Admin → Settings → Banks: the one bank list used by every screen, case and report. */
export default function BanksSettings() {
  const [banks, setBanks] = useState(null);
  const [formats, setFormats] = useState([]);
  const [editing, setEditing] = useState(null); // bank object, or {} for a new bank
  const [q, setQ] = useState('');
  const [showInactive, setShowInactive] = useState(false);

  const load = async () => {
    try {
      const r = await fetch(`${API_BASE_URL}/api/banks?all=1`);
      const d = await r.json();
      setBanks(Array.isArray(d.banks) ? d.banks : []);
      setFormats(d.formats || []);
    } catch { setBanks([]); }
  };
  useEffect(() => { load(); }, []);

  const term = q.trim().toLowerCase();
  const list = (banks || [])
    .filter((b) => showInactive || b.status !== 'Inactive')
    .filter((b) => !term || [b.name, b.shortName, ...(b.aliases || [])].some((n) => n && n.toLowerCase().includes(term)));
  const inactiveCount = (banks || []).filter((b) => b.status === 'Inactive').length;
  const fmtLabel = (k) => (formats.find((f) => f.key === k)?.label || k);

  return (
    <div className="bk-wrap">
      <div className="bk-toolbar">
        <label className="bk-search">
          <Search size={16} aria-hidden="true" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search banks" aria-label="Search banks" />
        </label>
        <button type="button" className="bk-add" onClick={() => setEditing({})}><Plus size={17} strokeWidth={2.4} /> Add Bank</button>
      </div>

      {banks === null && <div className="bk-empty"><Loader2 size={20} className="spin" /></div>}

      {banks && (
        <div className="ios-group">
          {list.length === 0 && <div className="bk-empty">No banks match “{q}”.</div>}
          {list.map((b) => (
            <button key={b.id} type="button" className="ios-row is-link bk-row" onClick={() => setEditing(b)}>
              <span className="bk-slot" aria-hidden="true">
                {logoFor(b)
                  ? <span className={`bk-img ${b.status === 'Inactive' ? 'off' : ''}`}><img src={logoFor(b)} alt="" loading="lazy" /></span>
                  : <span className={`bk-img bk-name-logo ${b.status === 'Inactive' ? 'off' : ''}`}>{logoText(b)}</span>}
              </span>
              <span className="bk-text">
                <span className="bk-name">{b.name}{b.status === 'Inactive' && <em> · Hidden</em>}</span>
                <span className="bk-sub">
                  {fmtLabel(b.format)} · <span className={isSet(b.policies?.house) || isSet(b.policies?.apartment) ? '' : 'bk-warn'}>{pctSummary(b)}</span>
                  {b.caseCount ? ` · ${b.caseCount} case${b.caseCount > 1 ? 's' : ''}` : ''}
                </span>
              </span>
            </button>
          ))}
        </div>
      )}

      {inactiveCount > 0 && (
        <button type="button" className="bk-toggle" onClick={() => setShowInactive((v) => !v)}>
          {showInactive ? 'Hide hidden banks' : `Show ${inactiveCount} hidden bank${inactiveCount > 1 ? 's' : ''}`}
        </button>
      )}
      <p className="ios-footnote">
        Every bank picker, case and report uses this list. Renaming a bank updates all its cases.
        Set the realizable and distress percentages for each property type the bank accepts — reports for a type without them can’t be submitted.
      </p>

      {editing && (
        <BankSheet
          bank={editing}
          formats={formats}
          onClose={() => setEditing(null)}
          onSaved={() => { setEditing(null); load(); banksChanged(); }}
        />
      )}
      <style>{`
        .bk-toolbar { display: flex; gap: 10px; align-items: center; margin: 0 0 14px; }
        .bk-search { flex: 1; min-width: 0; display: flex; align-items: center; gap: 8px; background: rgba(118,118,128,.12); border-radius: 10px; padding: 0 10px; height: 38px; color: #8e8e93; }
        .bk-search input { flex: 1; min-width: 0; border: 0; background: none; outline: none; font-size: 15px; color: #000; }
        .bk-add { flex-shrink: 0; display: inline-flex; align-items: center; gap: 5px; height: 38px; padding: 0 14px; border: 0; border-radius: 10px; background: #007aff; color: #fff; font-size: 14.5px; font-weight: 600; cursor: pointer; }
        .bk-row { gap: 12px; }
        .bk-logo { width: 38px; height: 38px; flex-shrink: 0; border-radius: 9px; display: grid; place-items: center; background: linear-gradient(160deg,#2f6bff,#1d4ed8); color: #fff; font-size: 10.5px; font-weight: 800; letter-spacing: .3px; }
        .bk-logo.off { background: #c7c7cc; }
        .bk-name-logo { color: #1d4ed8; font-weight: 800; font-size: 12.5px; line-height: 1.15; text-align: center; letter-spacing: .1px; overflow: hidden; }
        .bk-name-logo.off { color: #8e8e93; }
        .bk-slot { width: 96px; flex-shrink: 0; display: flex; align-items: center; justify-content: center; }
        .bk-img { width: 96px; height: 44px; overflow: hidden; border-radius: 9px; background: #fff; border: 1px solid #e5e5ea; display: grid; place-items: center; padding: 4px 6px; box-sizing: border-box; }
        .bk-img img { max-width: 84px; max-height: 34px; width: auto; height: auto; object-fit: contain; display: block; }
        .bk-img.off img { filter: grayscale(1); opacity: .5; }
        .bk-text { flex: 1; min-width: 0; display: flex; flex-direction: column; text-align: left; }
        .bk-name { font-size: 15.5px; color: #000; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .bk-name em { color: #8e8e93; font-style: normal; font-size: 13px; }
        .bk-sub { font-size: 12.5px; color: #8e8e93; margin-top: 1px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .bk-warn { color: #ff9500; font-weight: 600; }
        .bk-empty { padding: 22px; text-align: center; color: #8e8e93; font-size: 14px; }
        .bk-toggle { display: block; margin: 10px auto 0; border: 0; background: none; color: #007aff; font-size: 14px; cursor: pointer; }
        .bk-pct { display: grid; grid-template-columns: 1fr 74px 74px; gap: 8px; align-items: center; padding: 9px 16px; border-top: 0.5px solid rgba(60,60,67,.18); font-size: 15px; }
        .bk-pct:first-child { border-top: 0; }
        .bk-pct.head { font-size: 12px; color: #8e8e93; padding-top: 10px; padding-bottom: 4px; }
        .bk-pct input { width: 100%; min-width: 0; box-sizing: border-box; text-align: center; border: 1px solid rgba(60,60,67,.2); border-radius: 8px; padding: 7px 4px; font-size: 15px; outline: none; background: #fff; }
        .bk-pct input:focus { border-color: #007aff; }
        .bk-pct .lbl { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      `}</style>
    </div>
  );
}

/** The bank's branches as rows: rename in place, × to remove, and an "Add branch" row (Enter adds) */
function BranchList({ list, onChange }) {
  const [draft, setDraft] = useState('');
  const clean = (v) => v.replace(/\s+/g, ' ').trim();
  const add = (text = draft) => {
    const parts = text.split(/[\n,]/).map(clean).filter(Boolean);       // a pasted list works too
    if (!parts.length) return;
    const have = new Set(list.map((b) => b.toLowerCase()));
    const fresh = parts.filter((b) => !have.has(b.toLowerCase()) && have.add(b.toLowerCase()));
    if (!fresh.length) { toast('Already in the list'); setDraft(''); return; }
    onChange([...list, ...fresh]); setDraft('');
  };
  return (
    <div className="fs-group bl">
      {list.map((b, i) => (
        <div className="bl-row" key={i}>
          <MapPin size={16} className="bl-pin" />
          <input value={b} aria-label={`Branch ${i + 1}`} autoComplete="off"
            onChange={(e) => onChange(list.map((x, j) => (j === i ? e.target.value : x)))}
            onBlur={(e) => { const v = clean(e.target.value); onChange(v ? list.map((x, j) => (j === i ? v : x)) : list.filter((_, j) => j !== i)); }}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); e.currentTarget.blur(); } }} />
          <button type="button" className="bl-x" aria-label={`Remove ${b}`} onClick={() => onChange(list.filter((_, j) => j !== i))}><X size={15} /></button>
        </div>
      ))}
      <div className="bl-row bl-add">
        <Plus size={16} className="bl-pin" />
        <input value={draft} onChange={(e) => setDraft(e.target.value)} placeholder={list.length ? 'Add another branch' : 'Add a branch, e.g. ITI Road'} autoComplete="off"
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); add(); } }}
          onPaste={(e) => { const t = e.clipboardData.getData('text'); if (/[\n,]/.test(t)) { e.preventDefault(); add(t); } }} />
        <button type="button" className="bl-addbtn" disabled={!clean(draft)} onClick={() => add()}>Add</button>
      </div>
      <style>{`
        .bl-row { display: flex; align-items: center; gap: 10px; padding: 0 12px 0 16px; min-height: 48px; border-bottom: 1px solid rgba(0,0,0,.06); }
        .bl-row:last-of-type { border-bottom: 0; }
        .bl-pin { color: #94a3b8; flex-shrink: 0; }
        .bl-add .bl-pin { color: #2563eb; }
        .bl-row input { flex: 1; min-width: 0; border: 0; outline: none; background: transparent; font: inherit; font-size: 16px; padding: 12px 0; color: inherit; }
        .bl-row input::placeholder { color: #a3aec0; }
        .bl-x { flex-shrink: 0; width: 28px; height: 28px; border-radius: 50%; border: 0; background: #f1f5f9; color: #64748b; display: grid; place-items: center; cursor: pointer; }
        .bl-x:hover { background: #fee2e2; color: #dc2626; }
        .bl-addbtn { flex-shrink: 0; border: 0; background: #2563eb; color: #fff; border-radius: 999px; padding: 6px 14px; font: inherit; font-size: 14px; font-weight: 700; cursor: pointer; }
        .bl-addbtn:disabled { background: #cbd5e1; cursor: default; }
        body.dark-theme .bl-row { border-color: rgba(255,255,255,.08); }
        body.dark-theme .bl-x { background: #2c2c2e; color: #a1a1aa; }
        body.dark-theme .bl-addbtn:disabled { background: #3a3a3c; }
      `}</style>
    </div>
  );
}

function BankSheet({ bank, formats, onClose, onSaved }) {
  const isNew = !bank.id;
  const [form, setForm] = useState(() => ({
    name: bank.name || '',
    shortName: bank.shortName || '',
    aliases: (bank.aliases || []).join(', '),
    // Branches filed under our offices; "general" = names in no office (shown to every office)
    groups: Object.fromEntries((bank.officeBranches || []).map((g) => [g.office, [...(g.names || [])]])),
    general: (() => {
      const filed = new Set((bank.officeBranches || []).flatMap((g) => g.names || []).map((n) => n.toLowerCase()));
      return (bank.branches || []).filter((b) => !filed.has(b.toLowerCase()));
    })(),
    email: bank.email || '',
    autoSend: bank.autoSend !== false,
    contacts: (bank.contacts || []).map((r) => ({ branch: r.branch || '', email: r.email || '', phone: r.phone || '' })),
    format: bank.format || 'standard',
    portal: bank.portal || '',
    revalYears: bank.revalYears ?? 3,
    status: bank.status || 'Active',
    fees: Object.fromEntries(TYPES.map(([k]) => [k, bank.fees?.[k] ?? ''])),
    policies: Object.fromEntries(TYPES.map(([k]) => [k, {
      realizable: bank.policies?.[k]?.realizable ?? '',
      distress: bank.policies?.[k]?.distress ?? '',
    }])),
  }));
  const [busy, setBusy] = useState(false);
  // Our offices (Kadapa, Proddatur…), so each gets its own branch list
  const [offices, setOffices] = useState([]);
  useEffect(() => {
    fetch(`${API_BASE_URL}/api/branches`).then((r) => (r.ok ? r.json() : [])).then((l) => setOffices((Array.isArray(l) ? l : []).map((b) => b.name).filter(Boolean))).catch(() => {});
  }, []);
  const officeNames = [...new Set([...offices, ...Object.keys(form.groups)])]
    .sort((a, b) => (Object.keys(form.groups).includes(b) - Object.keys(form.groups).includes(a)) || a.localeCompare(b));
  const totalBranches = form.general.length + Object.values(form.groups).reduce((n, l) => n + l.length, 0);
  const setGroup = (office, list) => setForm((f) => ({ ...f, groups: { ...f.groups, [office]: list } }));
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const setPct = (type, which) => (e) => {
    const v = e.target.value.replace(/[^\d.]/g, '').slice(0, 5);
    setForm((f) => ({ ...f, policies: { ...f.policies, [type]: { ...f.policies[type], [which]: v } } }));
  };

  const save = async (e) => {
    e?.preventDefault();
    if (!form.name.trim()) return toast.error('Enter the bank name.');
    for (const [k, label] of TYPES) {
      const p = form.policies[k];
      if ((p.realizable === '') !== (p.distress === '')) return toast.error(`${label}: enter both percentages, or leave both empty.`);
      if (p.realizable !== '' && Number(p.distress) > Number(p.realizable)) return toast.error(`${label}: distress % can’t be more than realizable %.`);
    }
    setBusy(true);
    try {
      const r = await fetch(`${API_BASE_URL}/api/banks${isNew ? '' : `/${bank.id}`}`, {
        method: isNew ? 'POST' : 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...form, groups: undefined, general: undefined,
          branches: form.general,
          officeBranches: Object.entries(form.groups).map(([office, names]) => ({ office, names })).filter((g) => g.names.length),
        }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || 'Could not save the bank.');
      toast.success(isNew ? `${form.name.trim()} added` : d.casesUpdated ? `Saved · ${d.casesUpdated} case${d.casesUpdated > 1 ? 's' : ''} updated` : 'Saved');
      onSaved();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  };

  const title = isNew ? 'New Bank' : 'Edit Bank';
  return createPortal(
    <div className="fs-bg" onClick={onClose}>
      <form className="fs-sheet" onSubmit={save} onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label={title}>
        <div className="fs-nav">
          <button type="button" className="fs-link" onClick={onClose}>Cancel</button>
          <span className="fs-title">{title}</span>
          <button type="submit" className="fs-link fs-strong" disabled={busy || !form.name.trim()}>{busy ? <Loader2 size={17} className="spin" /> : isNew ? 'Add' : 'Save'}</button>
        </div>

        <div className="fs-section">Bank</div>
        <div className="fs-group">
          <label className="fs-row"><span>Name</span><input value={form.name} onChange={set('name')} placeholder="e.g. Andhra Pradesh Grameena Bank" autoComplete="off" /></label>
          <label className="fs-row"><span>Short name</span><input value={form.shortName} onChange={set('shortName')} placeholder="e.g. APGB" autoComplete="off" /></label>
          <label className="fs-row"><span>Other names</span><input value={form.aliases} onChange={set('aliases')} placeholder="Old names, comma separated" autoComplete="off" /></label>
        </div>
        <p className="fs-foot">Typing the short name or an old name anywhere in the app picks this bank.{!isNew && ' A new name replaces the old one on all this bank’s cases.'}</p>

        <div className="fs-section">Branches{totalBranches ? ` (${totalBranches})` : ''}</div>
        {officeNames.map((office) => {
          const list = form.groups[office] || [];
          return (
            <details className="ob" key={office} open={list.length > 0 && list.length <= 4}>
              <summary><span className="ob-name">{office}</span><span className="ob-count">{list.length ? `${list.length} branch${list.length > 1 ? 'es' : ''}` : 'None yet'}</span></summary>
              <BranchList list={list} onChange={(l) => setGroup(office, l)} />
            </details>
          );
        })}
        <details className="ob" open={form.general.length > 0 && !officeNames.length}>
          <summary><span className="ob-name">All offices</span><span className="ob-count">{form.general.length ? `${form.general.length} branch${form.general.length > 1 ? 'es' : ''}` : 'None'}</span></summary>
          <BranchList list={form.general} onChange={(general) => setForm((f) => ({ ...f, general }))} />
        </details>
        <p className="fs-foot">Engineers see their own office’s branches when they create a case for this bank; “All offices” branches show to everyone.</p>
        <style>{`
          .ob { margin-bottom: 8px; }
          .ob > summary { list-style: none; display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 12px 16px; background: var(--fs-card, #fff); border-radius: 12px; cursor: pointer; font-size: 16px; }
          .ob > summary::-webkit-details-marker { display: none; }
          .ob > summary::after { content: '›'; color: #c7c7cc; font-size: 20px; transition: transform .15s; }
          .ob[open] > summary { border-radius: 12px 12px 0 0; border-bottom: .5px solid rgba(60,60,67,.18); }
          .ob[open] > summary::after { transform: rotate(90deg); }
          .ob[open] > .fs-group { border-radius: 0 0 12px 12px; margin-top: 0; }
          .ob-name { font-weight: 600; text-transform: capitalize; flex: 1; }
          .ob-count { color: #8e8e93; font-size: 14px; }
          body.dark-theme .ob > summary { background: #1c1c1e; color: #fff; }
          .fs-row.bk-wide > span { width: 150px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
          @media (max-width: 360px) { .fs-row.bk-wide > span { width: 128px; font-size: 15px; } }
          .bk-swrow { gap: 12px; padding-top: 8px; padding-bottom: 8px; cursor: pointer; }
          .fs-row.bk-swrow > .bk-swt { flex: 1 1 auto; width: auto; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
          .bk-swt b { font-weight: 400; font-size: 16px; } .bk-swt small { font-size: 12.5px; color: #8e8e93; }
          .bk-swrow input[role=switch] { appearance: none; -webkit-appearance: none; flex: 0 0 51px; width: 51px; height: 31px; border-radius: 31px; background: #e5e5ea; position: relative; cursor: pointer; transition: background .2s; margin: 0; }
          .bk-swrow input[role=switch]::after { content: ''; position: absolute; top: 2px; left: 2px; width: 27px; height: 27px; border-radius: 50%; background: #fff; box-shadow: 0 2px 4px rgba(0,0,0,.2); transition: transform .2s; }
          .bk-swrow input[role=switch]:checked { background: #34c759; } .bk-swrow input[role=switch]:checked::after { transform: translateX(20px); }
        `}</style>

        <div className="fs-section">Report delivery</div>
        <div className="fs-group">
          <label className="fs-row bk-swrow">
            <span className="bk-swt"><b>Email report on approval</b><small>{form.autoSend ? 'On: the report goes to the branch by itself' : 'Off: send it yourself from the Done tab'}</small></span>
            <input type="checkbox" role="switch" aria-label="Email report on approval" checked={form.autoSend} onChange={(e) => setForm((f) => ({ ...f, autoSend: e.target.checked }))} />
          </label>
          <label className="fs-row bk-wide"><span>Bank email</span><input type="email" value={form.email} onChange={set('email')} placeholder="If a branch has none" autoComplete="off" /></label>
        </div>

        <div className="fs-section">Branch contacts</div>
        <ContactsEditor list={form.contacts} branches={[...form.general, ...Object.values(form.groups).flat()]}
          onChange={(contacts) => setForm((f) => ({ ...f, contacts }))} />
        <p className="fs-foot">The approved report is emailed to that branch’s email (or the bank email above). The WhatsApp number is used for “Send on WhatsApp” and fee reminders.</p>

        <div className="fs-section">Report</div>
        <div className="fs-group">
          <label className="fs-row">
            <span>Format</span>
            <select value={form.format} onChange={set('format')}>
              {formats.map((f) => <option key={f.key} value={f.key}>{f.label}</option>)}
            </select>
          </label>
          <label className="fs-row">
            <span>Bank portal</span>
            <select value={form.portal} onChange={set('portal')}>
              <option value="">None</option>
              <option value="valocity">Valocity</option>
              <option value="vyom">LIC HFL VYOM</option>
            </select>
          </label>
          <label className="fs-row">
            <span>Revaluation</span>
            <select value={form.revalYears} onChange={(e) => setForm((f) => ({ ...f, revalYears: Number(e.target.value) }))}>
              <option value={0}>Not needed</option>
              {[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>Every {n === 1 ? 'year' : `${n} years`}</option>)}
            </select>
          </label>
        </div>
        <p className="fs-foot">Revaluation: Revaluation Radar lists this bank’s properties when they are due and reminds you on the 1st of each month.{form.portal === 'valocity' ? ' Valocity: this bank’s cases get a “Valocity files” list, and only those files go to the Valocity portal.' : form.portal === 'vyom' ? ' LIC VYOM: this lender’s cases get a “LIC VYOM files” list, and only those files go to the VYOM portal.' : ''}</p>

        <div className="fs-section">Our fee (₹, before GST)</div>
        <div className="fs-group">
          {TYPES.map(([k, label]) => (
            <label className="fs-row bk-wide" key={k}><span>{label}</span>
              <input inputMode="decimal" value={form.fees[k]} placeholder="—" onChange={(e) => { const v = e.target.value.replace(/[^\d]/g, '').slice(0, 8); setForm((f) => ({ ...f, fees: { ...f.fees, [k]: v } })); }} aria-label={`${label} fee`} />
            </label>
          ))}
        </div>
        <p className="fs-foot">Used for the invoice made when a report for this bank is approved. Can be changed per case in Fees.</p>

        <div className="fs-section">Valuation % of fair market value</div>
        <div className="fs-group">
          <div className="bk-pct head"><span>Property type</span><span style={{ textAlign: 'center' }}>Realizable</span><span style={{ textAlign: 'center' }}>Distress</span></div>
          {TYPES.map(([k, label]) => (
            <div className="bk-pct" key={k}>
              <span className="lbl">{label}</span>
              <input inputMode="decimal" value={form.policies[k].realizable} onChange={setPct(k, 'realizable')} placeholder="—" aria-label={`${label} realizable percent`} />
              <input inputMode="decimal" value={form.policies[k].distress} onChange={setPct(k, 'distress')} placeholder="—" aria-label={`${label} distress percent`} />
            </div>
          ))}
        </div>
        <p className="fs-foot">Example: APGB house 90 / 80, apartment 85 / 75. Leave a type empty if this bank doesn’t accept it.</p>

        {!isNew && (
          <>
            <div className="fs-group" style={{ marginTop: 18 }}>
              <label className="fs-row">
                <span>Visible</span>
                <select value={form.status} onChange={set('status')}>
                  <option value="Active">Shown in bank lists</option>
                  <option value="Inactive">Hidden</option>
                </select>
              </label>
            </div>
            <p className="fs-foot">Hiding a bank removes it from pickers for new cases. Its existing cases and reports stay as they are.</p>
          </>
        )}
      </form>
    </div>,
    document.body,
  );
}

// Branch contacts as a list: each row = branch, email, WhatsApp; "+ Add branch contact" opens three proper boxes
function ContactsEditor({ list, branches = [], onChange }) {
  const [edit, setEdit] = useState(null); // { i (index or -1 for new), branch, email, phone }
  const [err, setErr] = useState('');
  const okEmail = (e) => !e || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);
  const save = () => {
    const row = { branch: edit.branch.trim(), email: edit.email.trim().toLowerCase(), phone: edit.phone.replace(/[^\d]/g, '').slice(-10) };
    if (!row.branch) return setErr('Enter the branch name.');
    if (!row.email && !row.phone) return setErr('Enter an email or a WhatsApp number.');
    if (!okEmail(row.email)) return setErr('The email does not look right.');
    if (row.phone && row.phone.length !== 10) return setErr('Enter a 10-digit WhatsApp number.');
    if (list.some((r, j) => j !== edit.i && r.branch.toLowerCase() === row.branch.toLowerCase())) return setErr('This branch is already in the list.');
    onChange(edit.i < 0 ? [...list, row] : list.map((r, j) => (j === edit.i ? row : r)));
    setEdit(null); setErr('');
  };
  const form = edit && (
    <div className="bc-form">
      <label className="fs-row bk-wide"><span>Branch</span><input value={edit.branch} list="bc-branches" placeholder="ITI Road" autoFocus onChange={(e) => { setErr(''); setEdit({ ...edit, branch: e.target.value }); }} /></label>
      <label className="fs-row bk-wide"><span>Email</span><input type="email" inputMode="email" value={edit.email} placeholder="branch@bank.co.in" onChange={(e) => { setErr(''); setEdit({ ...edit, email: e.target.value }); }} /></label>
      <label className="fs-row bk-wide"><span>WhatsApp</span><input inputMode="tel" value={edit.phone} placeholder="10 digits" onChange={(e) => { setErr(''); setEdit({ ...edit, phone: e.target.value }); }} /></label>
      {err && <div className="bc-err">{err}</div>}
      <div className="bc-btns">
        <button type="button" className="bc-cancel" onClick={() => { setEdit(null); setErr(''); }}>Cancel</button>
        <button type="button" className="bc-save" onClick={save}>{edit.i < 0 ? 'Add' : 'Save'}</button>
      </div>
      <datalist id="bc-branches">{[...new Set(branches)].map((b) => <option key={b} value={b} />)}</datalist>
    </div>
  );
  return (
    <div className="fs-group">
      {list.map((r, i) => (edit && edit.i === i ? <React.Fragment key={i}>{form}</React.Fragment> : (
        <div className="bc-row" key={i}>
          <button type="button" className="bc-main" onClick={() => setEdit({ i, ...r })}>
            <b>{r.branch}</b>
            <small>{[r.email, r.phone && `WhatsApp ${r.phone}`].filter(Boolean).join(' · ')}</small>
          </button>
          <button type="button" className="bc-del" aria-label={`Remove ${r.branch}`} onClick={() => onChange(list.filter((_, j) => j !== i))}>×</button>
        </div>
      )))}
      {edit && edit.i < 0 ? form : !edit && (
        <button type="button" className="bc-add" onClick={() => setEdit({ i: -1, branch: '', email: '', phone: '' })}>+ Add branch contact</button>
      )}
      <style>{`
        .bc-row { display: flex; align-items: center; border-bottom: .5px solid rgba(60,60,67,.18); }
        .bc-main { flex: 1; min-width: 0; text-align: left; border: 0; background: none; padding: 10px 16px; display: flex; flex-direction: column; gap: 2px; cursor: pointer; font-family: inherit; color: inherit; }
        .bc-main b { font-weight: 500; font-size: 16px; } .bc-main small { font-size: 13px; color: #8e8e93; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        .bc-del { flex: none; width: 44px; height: 44px; border: 0; background: none; color: #ff3b30; font-size: 24px; cursor: pointer; }
        .bc-add { width: 100%; border: 0; background: none; padding: 13px 16px; text-align: left; color: #007aff; font-size: 16px; cursor: pointer; font-family: inherit; }
        .bc-form { background: rgba(0,122,255,.04); border-bottom: .5px solid rgba(60,60,67,.18); padding-bottom: 10px; }
        .bc-err { color: #ff3b30; font-size: 13px; padding: 4px 16px 0; }
        .bc-btns { display: flex; gap: 8px; padding: 8px 16px 0; justify-content: flex-end; }
        .bc-btns button { border-radius: 10px; padding: 9px 18px; font-size: 15px; font-weight: 600; cursor: pointer; font-family: inherit; }
        .bc-cancel { border: 1px solid #d1d1d6; background: #fff; color: #3a3a3c; } .bc-save { border: 0; background: #007aff; color: #fff; }
        body.dark-theme .bc-cancel { background: #2c2c2e; color: #fff; border-color: #3a3a3c; }
      `}</style>
    </div>
  );
}
