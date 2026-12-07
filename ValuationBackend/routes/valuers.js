// GET    /api/valuers                     → { valuers: [{ id, name, detail, hasSignature, signatureAt }] } (staff)
// GET    /api/valuers/:id/signature       → { signature } (admins)
// PUT    /api/valuers/:id/signature       { dataUrl } — save that valuer's signature (Super Admin)
// DELETE /api/valuers/:id/signature       (Super Admin)
const express = require('express');
const { authenticateToken, requireRole } = require('../middleware/auth');
const AppConfig = require('../models/AppConfig');
const { VALUERS, IDS } = require('../services/valuers');

const router = express.Router();
router.use(authenticateToken, (req, res, next) => (['ENGINEER', 'ADMIN', 'SUPER_ADMIN'].includes(req.user && req.user.role)
  ? next() : res.status(403).json({ error: 'Not available for this login.' })));

const config = () => AppConfig.findOne({ key: 'global' }).select('valuers').lean().catch(() => null);

router.get('/', async (req, res) => {
  const cfg = await config();
  const saved = (cfg && cfg.valuers) || {};
  res.json({ valuers: VALUERS.map((v) => ({ ...v, hasSignature: !!(saved[v.id] && saved[v.id].signature), signatureAt: (saved[v.id] && saved[v.id].signatureAt) || null })) });
});

router.get('/:id/signature', requireRole('ADMIN', 'SUPER_ADMIN'), async (req, res) => {
  if (!IDS.includes(req.params.id)) return res.status(404).json({ error: 'Unknown valuer.' });
  const cfg = await config();
  res.json({ signature: (cfg && cfg.valuers && cfg.valuers[req.params.id] && cfg.valuers[req.params.id].signature) || '' });
});

// Same checks as a person's own signature (routes/auth.js): a real PNG / JPG / WEBP, max 400 KB
function signatureError(dataUrl) {
  if (!/^data:image\/(png|jpe?g|webp);base64,[A-Za-z0-9+/=]+$/.test(dataUrl)) return 'The signature must be a PNG or JPG image.';
  if (dataUrl.length > 550000) return 'The signature image is too large (max 400 KB).';
  const bytes = Buffer.from(dataUrl.split(',')[1], 'base64');
  const isPng = bytes.length > 60 && bytes.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]))
    && bytes.slice(12, 16).toString('latin1') === 'IHDR' && bytes.readUInt32BE(16) > 0 && bytes.readUInt32BE(20) > 0;
  const isJpg = bytes.length > 100 && bytes[0] === 0xFF && bytes[1] === 0xD8 && bytes[2] === 0xFF;
  const isWebp = bytes.length > 30 && bytes.slice(0, 4).toString('latin1') === 'RIFF' && bytes.slice(8, 12).toString('latin1') === 'WEBP';
  return isPng || isJpg || isWebp ? '' : 'This file is not a readable signature image.';
}

router.put('/:id/signature', requireRole('SUPER_ADMIN'), async (req, res) => {
  try {
    if (!IDS.includes(req.params.id)) return res.status(404).json({ error: 'Unknown valuer.' });
    const dataUrl = String((req.body && req.body.dataUrl) || '');
    const err = signatureError(dataUrl);
    if (err) return res.status(400).json({ error: err });
    const at = new Date();
    await AppConfig.updateOne({ key: 'global' }, { $set: { [`valuers.${req.params.id}`]: { signature: dataUrl, signatureAt: at, by: req.user.id } } }, { upsert: true });
    res.json({ success: true, signatureAt: at });
  } catch (e) {
    res.status(500).json({ error: 'Could not save the signature.' });
  }
});

router.delete('/:id/signature', requireRole('SUPER_ADMIN'), async (req, res) => {
  if (!IDS.includes(req.params.id)) return res.status(404).json({ error: 'Unknown valuer.' });
  await AppConfig.updateOne({ key: 'global' }, { $unset: { [`valuers.${req.params.id}`]: 1 } });
  res.json({ success: true });
});

module.exports = router;
