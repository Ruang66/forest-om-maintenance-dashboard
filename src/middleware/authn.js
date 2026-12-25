const { pool } = require('../db');
const { verifyToken } = require('../auth');

// The role is read on every request, so removing someone or changing their role applies at once
module.exports = async function authn(req, res, next) {
  const header = req.headers['authorization'];
  if (!header || !header.startsWith('Bearer ')) return res.status(401).json({ error: 'Unauthorised' });
  let session;
  try {
    session = verifyToken(header.slice(7));
  } catch {
    return res.status(401).json({ error: 'Token invalid or expired' });
  }
  const { rows } = await pool.query('SELECT id, email, role FROM users WHERE id = $1 AND NOT disabled', [session.sub]);
  if (!rows[0]) return res.status(401).json({ error: 'You no longer have access' });
  req.user = { sub: rows[0].id, email: rows[0].email, role: rows[0].role };
  next();
};
