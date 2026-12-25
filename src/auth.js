const jwt = require('jsonwebtoken');
const { createRemoteJWKSet, jwtVerify } = require('jose');
const { pool } = require('./db');

const JWT_SECRET = process.env.JWT_SECRET;
// Short, so someone whose Microsoft account is closed loses access within a working day.
// The sign-in page renews it silently while the Microsoft session is alive.
const TOKEN_EXPIRY = '12h';

// Microsoft sign-in, using the ForestOS app registration (same as FY27 Targets and O&M Inspect).
// This service's /login.html must be an SPA redirect URI on that app registration.
const TENANT_ID = process.env.ENTRA_TENANT_ID || '506a0067-aec5-4621-a0fc-21aed851648d';
const CLIENT_ID = process.env.ENTRA_CLIENT_ID || '028b4c5e-d7b9-4da2-8f64-2223243b4184';
const jwks = createRemoteJWKSet(new URL(`https://login.microsoftonline.com/${TENANT_ID}/discovery/v2.0/keys`));

function signToken(user) {
  return jwt.sign({ sub: user.id, email: user.email, via: 'microsoft' }, JWT_SECRET, { expiresIn: TOKEN_EXPIRY });
}

function verifyToken(token) {
  const p = jwt.verify(token, JWT_SECRET);
  // Sessions from the old password sign-in are no longer accepted
  if (p.via !== 'microsoft') throw new Error('Old session');
  return p;
}

// Returns the sign-in names on a genuine Forest Microsoft token, or throws.
async function verifyMicrosoftToken(token) {
  const { payload: p } = await jwtVerify(token, jwks, {
    issuer: [`https://login.microsoftonline.com/${TENANT_ID}/v2.0`, `https://sts.windows.net/${TENANT_ID}/`],
    audience: [CLIENT_ID, `api://${CLIENT_ID}`]
  });
  if (p.tid !== TENANT_ID) throw new Error('Wrong tenant');
  if (!String(p.scp || '').split(' ').includes('access_as_user')) throw new Error('Wrong scope');
  // Sign-in names only. The "email" claim is a contact detail, so it does not grant access.
  return [...new Set([p.preferred_username, p.upn, p.unique_name].filter(Boolean).map(a => String(a).toLowerCase()))];
}

async function ensureAdminUser() {
  const adminEmail = (process.env.ADMIN_EMAIL || '').toLowerCase().trim();
  if (!adminEmail) {
    console.warn('ADMIN_EMAIL not set - skipping admin bootstrap');
    return;
  }
  const { rows } = await pool.query('SELECT id FROM users WHERE lower(email) = $1', [adminEmail]);
  if (rows.length > 0) return;
  await pool.query("INSERT INTO users (email, role) VALUES ($1, 'admin')", [adminEmail]);
  console.log('Admin added from ADMIN_EMAIL');
}

module.exports = { signToken, verifyToken, verifyMicrosoftToken, ensureAdminUser };
