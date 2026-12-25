const express = require('express');
const rateLimit = require('express-rate-limit');
const { pool } = require('../db');
const { signToken, verifyMicrosoftToken } = require('../auth');
const authn = require('../middleware/authn');

const router = express.Router();

// Counts failures only: a whole office can share one address
const loginLimiter = rateLimit({ windowMs: 15 * 60 * 1000, max: 50, skipSuccessfulRequests: true, standardHeaders: true, legacyHeaders: false });

// Swap a Forest Microsoft token for a dashboard session, if the person is on the access list
router.post('/microsoft', loginLimiter, async (req, res) => {
  const token = req.body && req.body.token;
  if (!token || typeof token !== 'string') return res.status(400).json({ error: 'Microsoft sign-in did not complete. Try again.' });
  let names;
  try {
    names = await verifyMicrosoftToken(token);
  } catch (e) {
    console.warn('Microsoft sign-in refused:', e.code || e.message);
    return res.status(401).json({ error: 'Microsoft sign-in was not accepted. Try again.' });
  }
  const { rows } = await pool.query('SELECT id, email, role FROM users WHERE lower(email) = ANY($1) AND NOT disabled', [names]);
  const user = rows[0];
  if (!user) return res.status(403).json({ error: `${names[0] || 'This account'} does not have access to this dashboard. Ask Ruan to add you.` });
  await pool.query('UPDATE users SET last_login_at = now() WHERE id = $1', [user.id]);
  res.json({ token: signToken(user) });
});

router.get('/me', authn, (req, res) => {
  res.json({ id: req.user.sub, email: req.user.email, role: req.user.role });
});

module.exports = router;
