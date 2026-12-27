// Gouru AI (Gemini) health: every Gemini call reports its answer here. When Google says the quota is used up
// (HTTP 429 "exceeded your current quota"), the paid credit is finished (402) or the key is refused (401/403), engineers get a clear message instead of
// "could not hear that", the Super Admin is told at once (at most every 6 hours), and the admin dashboard shows it.
const ALERT_EVERY_MS = 6 * 60 * 60 * 1000;
const CLEAR_AFTER_MS = 20 * 60 * 1000; // a quota problem not seen for 20 minutes is taken as over

const state = { quotaAt: 0, keyAt: 0, lastOkAt: 0, credit: false, alertedAt: {}, detail: '' };

const ALERTS = {
  credit: ['Gouru AI credit finished', 'Google has stopped Gouru AI: the paid credit is finished or a payment failed. Voice fill, document reading and the review call are paused. Add credit at aistudio.google.com → Billing.'],
  quota: ['Gouru AI limit reached', 'Google has stopped Gouru AI for now (quota used up). Voice fill, document reading and the review call are paused. Raise the limit / add billing in Google AI Studio.'],
  key: ['Gouru AI key refused', 'Google refused the Gouru AI key. Voice fill and document reading are off until the GEMINI_API_KEY is fixed on the server.'],
};

function alertAdmins(kind) {
  if (Date.now() - (state.alertedAt[kind] || 0) < ALERT_EVERY_MS) return;
  state.alertedAt[kind] = Date.now();
  const [title, message] = ALERTS[kind];
  try {
    const { notify } = require('./notify');
    notify({
      to: 'ADMIN', type: 'system', priority: 'urgent',
      title, message,
    }).catch(() => {});
  } catch { /* alerts are best effort */ }
}

/** Every Gemini answer: status code (+ the error text when not OK) */
function note(status, text = '') {
  if (status >= 200 && status < 300) { state.lastOkAt = Date.now(); return; }
  // Credit finished: 402, or a 429 that names the prepaid credit (the ordinary free-limit 429 also says "billing", so not that word)
  const credit = status === 402 || (status === 429 && /pre-?pa(id|y\w*)|credits?\b.{0,40}\b(deplet|exhaust|finish|run out)/i.test(text));
  if (credit || (status === 429 && /quota|exceeded|billing|resource.?exhausted/i.test(text))) {
    state.quotaAt = Date.now(); state.credit = credit; state.detail = String(text).replace(/\s+/g, ' ').slice(0, 200); alertAdmins(credit ? 'credit' : 'quota');
  } else if (status === 401 || status === 403) {
    state.keyAt = Date.now(); state.detail = String(text).replace(/\s+/g, ' ').slice(0, 200); alertAdmins('key');
  }
}

function status() {
  const now = Date.now();
  const quota = state.quotaAt && now - state.quotaAt < CLEAR_AFTER_MS && state.quotaAt > state.lastOkAt;
  const key = state.keyAt && now - state.keyAt < CLEAR_AFTER_MS && state.keyAt > state.lastOkAt;
  // problem stays 'quota' when the credit is finished, so app versions already on phones show the right banner
  return { ok: !quota && !key, problem: quota ? 'quota' : key ? 'key' : '', credit: !!(quota && state.credit), since: quota ? state.quotaAt : key ? state.keyAt : 0, lastOkAt: state.lastOkAt };
}

/** The message for the engineer when Gouru AI gave no answer */
function failMessage(fallback) {
  const s = status();
  if (s.credit) return 'Gouru AI is paused just now, so it cannot read this. Please type the details — the office has been told.';
  if (s.problem === 'quota') return 'Gouru AI has reached its daily limit, so it cannot read this now. Please type the details — the office has been told.';
  if (s.problem === 'key') return 'Gouru AI is switched off on the server just now. Please type the details — the office has been told.';
  return fallback;
}

module.exports = { note, status, failMessage };
