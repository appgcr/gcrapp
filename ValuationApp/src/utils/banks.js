import { useEffect, useState } from 'react';
import { API_BASE_URL } from '../config/api';
import { findBank } from './bankMatch';

// The one bank list (Settings → Banks, managed by the Super Admin). Every bank picker uses it,
// so adding or renaming a bank shows up everywhere at once.
let cached = null;
let pending = null;

// Only a real answer is kept: a failed load (server waking up, weak signal, not signed in yet) is tried again,
// never remembered as "no banks" (that made every bank show "not in the bank list" until the app was closed).
export async function loadBanks(force = false) {
  if (cached && cached.length && !force) return cached;
  if (!pending) {
    pending = fetch(`${API_BASE_URL}/api/banks`, { cache: 'no-store' })
      .then((r) => { if (!r.ok) throw new Error(`banks ${r.status}`); return r.json(); })
      .then((d) => { const list = Array.isArray(d.banks) ? d.banks : []; if (list.length) cached = list; return cached || list; })
      .catch(() => cached || [])
      .finally(() => { pending = null; });
  }
  return pending;
}

/** The bank list to check against: the one shown, or (when it is still empty) loaded again now. */
export async function banksForCheck(current) {
  if (Array.isArray(current) && current.length) return current;
  return loadBanks(true);
}

export function banksChanged() {
  cached = null;
  window.dispatchEvent(new Event('gcr_banks_changed'));
}

/** Active banks: [{ id, name, shortName, aliases, format, policies }] */
export function useBanks() {
  const [banks, setBanks] = useState(cached || []);
  useEffect(() => {
    let alive = true;
    let tries = 0; let retry = null;
    const refresh = (force) => loadBanks(force).then((list) => {
      if (!alive) return;
      setBanks(list);
      // Still empty (no signal / server waking up): try again a few times, a little slower each time
      clearTimeout(retry);
      if (!list.length && tries < 8) { tries += 1; retry = setTimeout(() => refresh(true), Math.min(3000 * tries, 15000)); }
    });
    refresh(false);
    const onChange = () => { tries = 0; refresh(true); };
    const onBack = () => { if (!cached || !cached.length) { tries = 0; refresh(true); } };
    const onVisible = () => { if (document.visibilityState === 'visible') onBack(); };
    window.addEventListener('gcr_banks_changed', onChange);
    window.addEventListener('online', onBack);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      alive = false; clearTimeout(retry);
      window.removeEventListener('gcr_banks_changed', onChange);
      window.removeEventListener('online', onBack);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);
  return banks;
}

const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');

/** Matches a typed name, short name or old spelling to a bank in the list. */
export function matchBank(banks, text) {
  const key = norm(text);
  if (!key) return null;
  return banks.find((b) => [b.name, b.shortName, ...(b.aliases || [])].some((n) => n && norm(n) === key)) || null;
}

// "INDIAN BANK" / "SBI Kadapa main" → the bank in the app's list (longest name that matches)
export function bankFromText(banks, text) {
  const t = String(text || '').toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!t) return null;
  const exact = matchBank(banks, text);
  if (exact) return exact;
  const names = (b) => [b.name, b.shortName, ...(b.aliases || [])].filter(Boolean).map((n) => String(n).toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim());
  let best = null; let len = 0;
  for (const b of banks) for (const n of names(b)) if (n.length > 2 && (` ${t} `).includes(` ${n} `) && n.length > len) { best = b; len = n.length; }
  // Old names of merged banks, words in another order, small mishearings ("Andhra Bank", "Kenara Bank")
  return best || findBank(banks, text)?.bank || null;
}

/**
 * A bank name TYPED by a person → { bank, note } when it is clearly one bank (exact name, short name, other spelling,
 * or the old name of a merged bank), or { suggest } when it only looks close ("Indian O", "Kenara") — ask before using it.
 */
export function resolveTypedBank(banks, text) {
  const exact = matchBank(banks, text);
  if (exact) return { bank: exact };
  const hit = findBank(banks, text);
  if (!hit) return {};
  if (hit.how === 'merged' || hit.how === 'learned') return { bank: hit.bank, note: `“${String(text).trim()}” is now ${hit.bank.name}.` };
  return { suggest: hit.bank };
}

/**
 * Banks to show in a picker. A box that already holds a full bank name (picked before, or filled by voice) lists
 * EVERY bank, so a wrong one can be changed; only a half-typed name narrows the list. Nothing matching → every bank.
 */
export function pickerBanks(banks, text) {
  const q = norm(text);
  if (!q || banks.some((b) => norm(b.name) === q)) return banks;
  const hits = searchBanks(banks, text);
  if (hits.length) return hits;
  const close = findBank(banks, text)?.bank;
  return close ? [close, ...banks.filter((b) => b !== close)] : banks;
}

/** Search helper for pickers: name, short name or any other spelling contains the text. */
export function searchBanks(banks, text) {
  const q = norm(text);
  if (!q) return banks;
  return banks.filter((b) => [b.name, b.shortName, ...(b.aliases || [])].some((n) => n && norm(n).includes(q)));
}
