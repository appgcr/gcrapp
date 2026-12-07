// GET /api/leaderboard?month=YYYY-MM[&branch=BR-001] — engineers' monthly leaderboard (services/leaderboard.js).
// Super Admin: every branch (or one) · branch admin and engineers: their own branch · bank staff: no.
const express = require('express');
const { authenticateToken } = require('../middleware/auth');
const { isSuper, isBranchAdmin, isBank } = require('../services/access');
const { leaderboard } = require('../services/leaderboard');

const router = express.Router();
router.get('/', authenticateToken, async (req, res) => {
  try {
    const u = req.user;
    if (isBank(u)) return res.status(403).json({ error: 'Not available for bank logins.' });
    const branchId = isSuper(u) ? (req.query.branch ? String(req.query.branch) : null) : (u.branchId || '__none__');
    const data = await leaderboard(req.query.month, { branchId });
    res.json({ ...data, scope: branchId ? 'branch' : 'all', me: u.role === 'ENGINEER' ? u.id : null, canPickBranch: isSuper(u), isAdmin: isSuper(u) || isBranchAdmin(u) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});
module.exports = router;
