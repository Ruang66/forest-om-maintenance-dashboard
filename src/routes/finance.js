const express = require('express');
const { pool } = require('../db');
const authn = require('../middleware/authn');
const authz = require('../middleware/authz');
const { isValidYear } = require('../schedule');
const { siteIncome } = require('../income');

// SLA income, budget and rate per clean, per site and year. Editors and admins only.
const router = express.Router();
router.use(authn, authz('editor'));

const FIELDS = ['income_zar', 'budget_zar', 'clean_rate_zar'];
const toRecord = r => Object.fromEntries(FIELDS.map(f => [f, r[f] == null ? null : Number(r[f])]));

// Returns { "siteId::year": { income_zar, budget_zar, clean_rate_zar } }
router.get('/', async (req, res) => {
  const { rows } = await pool.query('SELECT site_id, year, income_zar, budget_zar, clean_rate_zar FROM site_finance');
  res.json(Object.fromEntries(rows.map(r => [`${r.site_id}::${r.year}`, toRecord(r)])));
});

// SLA income per site and month from the O&M Financial dashboard
router.get('/income', async (req, res) => {
  if (!isValidYear(req.query.year)) return res.status(400).json({ error: 'Invalid year' });
  res.json(await siteIncome(Number(req.query.year)));
});

// Data cost per month for all sites together, per year: { "2026": 1000 }
router.get('/data', async (req, res) => {
  const { rows } = await pool.query('SELECT year, monthly_zar FROM data_cost WHERE monthly_zar IS NOT NULL');
  res.json(Object.fromEntries(rows.map(r => [r.year, Number(r.monthly_zar)])));
});

router.put('/data', async (req, res) => {
  const { value } = req.body || {};
  const year = Number(req.body && req.body.year);
  if (!isValidYear(year)) return res.status(400).json({ error: 'Invalid year' });
  const v = value === null || value === undefined || value === '' ? null : Number(value);
  if (v !== null && (!Number.isFinite(v) || v < 0 || v > 10000000)) return res.status(400).json({ error: 'Amount must be 0 or more' });
  const before = await pool.query('SELECT monthly_zar FROM data_cost WHERE year = $1', [year]);
  await pool.query(
    `INSERT INTO data_cost (year, monthly_zar, updated_by) VALUES ($1,$2,$3)
     ON CONFLICT (year) DO UPDATE SET monthly_zar = $2, updated_at = now(), updated_by = $3`,
    [year, v, req.user.sub]
  );
  await pool.query(
    'INSERT INTO audit_log (user_id, action, entity_type, entity_id, before, after) VALUES ($1,$2,$3,$4,$5,$6)',
    [req.user.sub, 'data_cost.set', 'data_cost', String(year),
     JSON.stringify({ monthly_zar: before.rows[0] ? before.rows[0].monthly_zar : null }), JSON.stringify({ monthly_zar: v })]
  );
  res.json({ ok: true, value: v });
});

// Sets one figure for one site and year. Empty clears it, and the year falls back to the last earlier one.
router.put('/', async (req, res) => {
  const { site_id, field, value } = req.body || {};
  const year = Number(req.body && req.body.year);
  if (!site_id || !isValidYear(year)) return res.status(400).json({ error: 'site_id and a valid year required' });
  if (!FIELDS.includes(field)) return res.status(400).json({ error: 'Unknown field' });
  const v = value === null || value === undefined || value === '' ? null : Number(value);
  if (v !== null && (!Number.isFinite(v) || v < 0 || v > 100000000)) return res.status(400).json({ error: 'Amount must be 0 or more' });
  const site = await pool.query('SELECT 1 FROM sites WHERE id = $1', [site_id]);
  if (!site.rows[0]) return res.status(404).json({ error: 'Site not found' });
  const before = await pool.query('SELECT income_zar, budget_zar, clean_rate_zar FROM site_finance WHERE site_id = $1 AND year = $2', [site_id, year]);
  // field is one of FIELDS above, never free text
  const { rows } = await pool.query(
    `INSERT INTO site_finance (site_id, year, ${field}, updated_by) VALUES ($1,$2,$3,$4)
     ON CONFLICT (site_id, year) DO UPDATE SET ${field} = $3, updated_at = now(), updated_by = $4
     RETURNING income_zar, budget_zar, clean_rate_zar`,
    [site_id, year, v, req.user.sub]
  );
  await pool.query(
    'INSERT INTO audit_log (user_id, action, entity_type, entity_id, before, after) VALUES ($1,$2,$3,$4,$5,$6)',
    [req.user.sub, 'finance.set', 'finance', `${site_id}::${year}`,
     JSON.stringify({ [field]: before.rows[0] ? before.rows[0][field] : null }), JSON.stringify({ [field]: v })]
  );
  res.json({ ok: true, record: toRecord(rows[0]) });
});

module.exports = router;
