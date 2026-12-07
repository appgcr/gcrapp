import React, { useEffect, useState } from 'react';
import { BadgeCheck } from 'lucide-react';
import { API_BASE_URL } from '../../config/api';

// The two valuers whose samples the bank formats come from (same ids as the server: services/valuers.js)
const FALLBACK = [
  { id: 'neelakanta', name: 'G. Neelakanta Reddy', detail: 'B.Tech., MISTE. · IIV F – 13622' },
  { id: 'chanikya', name: 'G. Chanikya Reddy', detail: 'B.Tech., M.Sc., M.I.E. · IOV A – 25379' },
];

/** The valuer whose sample this bank format is (his letterhead is already in it). */
export function nativeValuer(bankFormat, propertyType) {
  const f = String(bankFormat || '').toLowerCase();
  if (f === 'bom') return 'chanikya';
  if (f === 'cbi' && /open|site|plot|land/i.test(String(propertyType || ''))) return 'chanikya';
  return 'neelakanta';
}

/**
 * Which valuer's letterhead, name and signature go on this case's report.
 * value: 'neelakanta' | 'chanikya' | '' (empty = the bank format's own valuer, set on first show)
 */
export default function ValuerPicker({ value, onChange, bankFormat, propertyType, compact = false }) {
  const [list, setList] = useState(FALLBACK);
  const native = nativeValuer(bankFormat, propertyType);
  const current = value || native;

  useEffect(() => {
    let alive = true;
    fetch(`${API_BASE_URL}/api/valuers`).then((r) => (r.ok ? r.json() : null)).then((d) => {
      if (alive && d && Array.isArray(d.valuers) && d.valuers.length) setList(d.valuers);
    }).catch(() => {});
    return () => { alive = false; };
  }, []);
  // Nothing chosen yet: the bank format's own valuer (so the report and the signature agree)
  useEffect(() => { if (!value && onChange) onChange(native); }, [value, native]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className={`vp ${compact ? 'vp-compact' : ''}`}>
      <div className="vp-h"><BadgeCheck size={16} /> Valuer on the report</div>
      <div className="vp-opts" role="radiogroup" aria-label="Valuer on the report">
        {list.map((v) => (
          <button key={v.id} type="button" role="radio" aria-checked={current === v.id}
            className={`vp-opt ${current === v.id ? 'on' : ''}`} onClick={() => onChange && onChange(v.id)}>
            <b>{v.name}</b>
            <small>{v.detail}</small>
            {v.id === native && <em>This bank's format</em>}
          </button>
        ))}
      </div>
      <p className="vp-foot">His letterhead, name and signature are printed on the bank report.</p>
      <style>{`
        .vp { margin-bottom: 20px; padding: 14px; border-radius: 12px; border: 1px solid #e2e8f0; background: #f8fafc; }
        .vp-h { display: flex; align-items: center; gap: 6px; font-size: 14px; font-weight: 700; color: var(--primary, #1d4ed8); margin-bottom: 10px; }
        .vp-opts { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 8px; }
        .vp-opt { text-align: left; display: flex; flex-direction: column; gap: 2px; padding: 10px 12px; border-radius: 10px; border: 1.5px solid #cbd5e1; background: #fff; cursor: pointer; font: inherit; color: #0f172a; }
        .vp-opt b { font-size: 14.5px; } .vp-opt small { font-size: 11.5px; color: #64748b; line-height: 1.35; }
        .vp-opt em { font-style: normal; font-size: 11px; font-weight: 700; color: #15803d; margin-top: 2px; }
        .vp-opt.on { border-color: #2563eb; background: #eff6ff; box-shadow: 0 0 0 2px rgba(37, 99, 235, .15); }
        .vp-foot { margin: 8px 0 0; font-size: 11.5px; color: #64748b; }
        .vp-compact { margin-bottom: 12px; padding: 10px; }
        body.dark-theme .vp { background: #1c1c1e; border-color: #3a3a3c; } body.dark-theme .vp-opt { background: #000; color: #fff; border-color: #3a3a3c; }
        body.dark-theme .vp-opt.on { background: #0b1e3f; border-color: #3b82f6; }
      `}</style>
    </div>
  );
}
