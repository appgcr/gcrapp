// The two valuers whose samples the bank formats come from. The engineer picks one at Submit; the report then
// carries his letterhead, name and (when the Super Admin saved it) his signature. Text swapping is done in
// services/reports/letterhead.py (VALUERS there uses the same ids).
const VALUERS = [
  { id: 'neelakanta', name: 'G. Neelakanta Reddy', detail: 'Sri Gouru Neelakanta Reddy, B.Tech., MISTE. · Indian Institution of Valuers F – 13622 · 94401 64412' },
  { id: 'chanikya', name: 'G. Chanikya Reddy', detail: 'Er. G. Chanikya Reddy, B.Tech., M.Sc., M.I.E. · Institution of Valuers A – 25379 · 90525 89896' },
];
const IDS = VALUERS.map((v) => v.id);

/** The valuer whose sample a bank format is (his letterhead is already in it): used when none was chosen. */
function nativeValuer(bankFormat, propertyType) {
  const f = String(bankFormat || '').toLowerCase();
  const t = String(propertyType || '').toLowerCase();
  if (f === 'bom') return 'chanikya';
  if (f === 'cbi' && /open|site|plot|land/.test(t)) return 'chanikya';
  return 'neelakanta';
}

/** Saved signatures: AppConfig.valuers = { neelakanta: { signature, signatureAt }, chanikya: {…} } */
async function savedSignature(valuerId) {
  if (!IDS.includes(valuerId)) return '';
  const AppConfig = require('../models/AppConfig');
  const cfg = await AppConfig.findOne({ key: 'global' }).select('valuers').lean().catch(() => null);
  return (cfg && cfg.valuers && cfg.valuers[valuerId] && cfg.valuers[valuerId].signature) || '';
}

module.exports = { VALUERS, IDS, nativeValuer, savedSignature };
