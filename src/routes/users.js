const express = require('express');
const { pool } = require('../db');
const authn = require('../middleware/authn');
const authz = require('../middleware/authz');

const router = express.Router();
router.use(authn, authz('admin'));

const ROLES = ['admin', 'editor', 'viewer'];
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

const log = (req, action, email, after) => pool.query(
  'INSERT INTO audit_log (user_id, action, entity_type, entity_id, after) VALUES ($1,$2,$3,$4,$5)',
  [req.user.sub, action, 'user', email, after ? JSON.stringify(after) : null]
);

router.param('id', (req, res, next, id) => UUID.test(id) ? next() : res.status(404).json({ error: 'Person not found' }));

router.get('/', async (req, res) => {
  const { rows } = await pool.query('SELECT id, email, role, last_login_at FROM users WHERE NOT disabled ORDER BY lower(email)');
  res.json(rows);
});

// Adding someone who was removed before switches them back on
router.post('/', async (req, res) => {
  const email = String(req.body.email || '').toLowerCase().trim();
  const { role } = req.body;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ error: 'Enter a full email address' });
  if (!ROLES.includes(role)) return res.status(400).json({ error: 'Invalid role' });
  const { rows } = await pool.query('SELECT id, disabled FROM users WHERE lower(email) = $1', [email]);
  if (rows[0] && !rows[0].disabled) return res.status(409).json({ error: 'That person already has access' });
  if (rows[0]) await pool.query('UPDATE users SET disabled = false, role = $1 WHERE id = $2', [role, rows[0].id]);
  else await pool.query('INSERT INTO users (email, role) VALUES ($1, $2)', [email, role]);
  await log(req, 'user.add', email, { role });
  res.json({ ok: true });
});

router.patch('/:id/role', async (req, res) => {
  const { role } = req.body;
  if (!ROLES.includes(role)) return res.status(400).json({ error: 'Invalid role' });
  if (req.params.id === req.user.sub) return res.status(400).json({ error: 'Cannot change your own role' });
  const { rows } = await pool.query('UPDATE users SET role = $1 WHERE id = $2 AND NOT disabled RETURNING email', [role, req.params.id]);
  if (!rows[0]) return res.status(404).json({ error: 'Person not found' });
  await log(req, 'user.role', rows[0].email, { role });
  res.json({ ok: true });
});

router.delete('/:id', async (req, res) => {
  if (req.params.id === req.user.sub) return res.status(400).json({ error: 'Cannot remove yourself' });
  const { rows } = await pool.query('UPDATE users SET disabled = true WHERE id = $1 AND NOT disabled RETURNING email', [req.params.id]);
  if (!rows[0]) return res.status(404).json({ error: 'Person not found' });
  await log(req, 'user.remove', rows[0].email);
  res.json({ ok: true });
});

module.exports = router;
