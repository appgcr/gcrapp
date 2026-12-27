// Bank name as said or typed → the bank in the app's list.
// Handles: exact name / short name / other spellings, corrections engineers made before, old names of merged
// banks (Andhra Bank → Union Bank of India …), words in another order ("Maharashtra Bank"), part of the name
// ("Central Bank") and small mishearings ("Kenara", "Indiya", "Sentral", "Stet Bank").
// The same code is in ValuationApp/src/utils/bankMatch.js — keep the two copies the same.

// Old bank → the bank it merged into (used only when that bank is in the list)
const MERGED = [
  ['Andhra Bank', 'Union Bank of India'], ['Corporation Bank', 'Union Bank of India'],
  ['Syndicate Bank', 'Canara Bank'],
  ['Vijaya Bank', 'Bank of Baroda'], ['Dena Bank', 'Bank of Baroda'],
  ['Allahabad Bank', 'Indian Bank'],
  ['Oriental Bank of Commerce', 'Punjab National Bank'], ['OBC', 'Punjab National Bank'], ['United Bank of India', 'Punjab National Bank'],
  ['State Bank of Hyderabad', 'State Bank of India'], ['SBH', 'State Bank of India'], ['State Bank of Mysore', 'State Bank of India'],
  ['Saptagiri Grameena Bank', 'Andhra Pradesh Grameena Bank'], ['Chaitanya Godavari Grameena Bank', 'Andhra Pradesh Grameena Bank'],
  ['Andhra Pradesh Grameena Vikas Bank', 'Andhra Pradesh Grameena Bank'], ['APGVB', 'Andhra Pradesh Grameena Bank'],
  ['Andhra Pragathi Grameena Bank', 'Andhra Pradesh Grameena Bank'],
];
const STOP = new Set(['bank', 'of', 'the', 'ltd', 'limited', 'and', 'co']);

const key = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
// How a word sounds, so small mishearings still match: c/k/q → k, sh → s, ph → f, y → i, double letters once
const sound = (w) => String(w || '').toLowerCase().replace(/[^a-z0-9]/g, '')
  .replace(/ph/g, 'f').replace(/sh/g, 's').replace(/[cq]/g, 'k').replace(/y/g, 'i').replace(/w/g, 'v')
  .replace(/(.)\1+/g, '$1')
  .replace(/^gram[ei]n[aei]?$/, 'gramena'); // Gramin / Grameen / Gramina / Grameena are one word
const words = (s) => String(s || '').toLowerCase().replace(/\([^)]*\)/g, ' ').split(/[^a-z0-9]+/).filter((w) => w && !STOP.has(w)).map(sound);

function distance(a, b) {
  if (a === b) return 0;
  const dp = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i += 1) {
    let prev = dp[0]; dp[0] = i;
    for (let j = 1; j <= b.length; j += 1) {
      const t = dp[j];
      dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = t;
    }
  }
  return dp[b.length];
}

/**
 * banks: [{ name, shortName, aliases }]; text: what was said or typed;
 * learned (optional): [{ heard, fixed }] — corrections engineers made before.
 * → { bank, how: 'exact' | 'learned' | 'merged' | 'words' | 'close' } or null
 */
function findBank(banks = [], text = '', learned = []) {
  const k = key(text);
  if (!k || !Array.isArray(banks) || !banks.length) return null;
  const namesOf = (b) => [b.name, b.shortName, ...(b.aliases || [])].filter(Boolean);
  const byName = (name) => banks.find((b) => key(b.name) === key(name)) || null;

  // 1. The name, short name or another spelling in the list
  const exact = banks.find((b) => namesOf(b).some((x) => key(x) === k));
  if (exact) return { bank: exact, how: 'exact' };

  // 2. A correction an engineer made before ("heard X, it was Y")
  for (const l of learned || []) {
    if (key(l && l.heard) === k) { const b = byName(l.fixed); if (b) return { bank: b, how: 'learned' }; }
  }

  // 3. Old name of a merged bank
  const said = words(text);
  const saidJoin = said.join('');
  for (const [old, now] of MERGED) {
    if (key(old) === k || (said.length && words(old).join('') === saidJoin)) { const b = byName(now); if (b) return { bank: b, how: 'merged' }; }
  }
  if (!said.length) return null;

  // 4. Same words in any order ("Maharashtra Bank"), or part of only one bank's name ("Central Bank", "Punjab Bank")
  const cands = banks.map((b) => ({ b, sets: namesOf(b).map(words).filter((w) => w.length) }));
  const same = cands.filter((c) => c.sets.some((w) => w.length === said.length && said.every((x) => w.includes(x))));
  if (same.length === 1) return { bank: same[0].b, how: 'words' };
  const part = cands.filter((c) => c.sets.some((w) => said.every((x) => w.includes(x))));
  if (part.length === 1) return { bank: part[0].b, how: 'words' };

  // 5. Sounds close to only one bank (a small mishearing)
  let best = null; let bestScore = 0; let second = 0;
  for (const c of cands) {
    let score = 0;
    for (const w of c.sets) {
      const j = w.join('');
      const d = distance(saidJoin, j);
      const len = Math.max(saidJoin.length, j.length);
      const s = len >= 4 && d <= 1 ? Math.max(0.85, 1 - d / len) : 1 - d / len;
      if (s > score) score = s;
    }
    if (score > bestScore) { second = bestScore; bestScore = score; best = c.b; } else if (score > second) second = score;
  }
  if (best && bestScore >= 0.8 && bestScore - second >= 0.08) return { bank: best, how: 'close' };
  return null;
}

module.exports = { findBank, MERGED };
