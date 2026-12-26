const express = require('express');
const { pool } = require('../db');
const authn = require('../middleware/authn');
const authz = require('../middleware/authz');
const { isValidYear } = require('../schedule');

// Contractor pricing and staff time: editors and admins only. Viewers may be clients.
const router = express.Router();
router.use(authn, authz('editor'));

// Flat key map like /api/done: { "siteId::year::monthIdx::comp": { cost_zar, days_on_site, note, at, by } }
router.get('/', async (req, res) => {
  const { rows } = await pool.query(
    `SELECT c.site_id, c.year, c.month_idx, c.component, c.cost_zar, c.days_on_site, c.external, c.note, c.updated_at, u.email AS updated_by
     FROM activity_costs c LEFT JOIN users u ON u.id = c.updated_by`
  );
  const out = {};
  for (const r of rows) {
    out[`${r.site_id}::${r.year}::${r.month_idx}::${r.component}`] = {
      cost_zar: r.cost_zar == null ? null : Number(r.cost_zar),
      days_on_site: r.days_on_site == null ? null : Number(r.days_on_site),
      external: r.external,
      note: r.note || null,
      at: r.updated_at,
      by: r.updated_by || null
    };
  }
  res.json(out);
});

function amount(v, max) {
  if (v === null || v === undefined || v === '') return { ok: true, value: null };
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0 || n > max) return { ok: false };
  return { ok: true, value: Math.round(n * 100) / 100 };
}

// Set what one activity cost (cleans), how many days it took (inspections), or what
// equipment was hired for the site that month (equip).
// Sending all fields empty removes the record, so the site rate applies again.
router.put('/', async (req, res) => {
  const { site_id, component } = req.body || {};
  const year = Number(req.body && req.body.year);
  const m = Number(req.body && req.body.month_idx);
  if (!site_id || !Number.isInteger(m) || m < 0 || m > 11) return res.status(400).json({ error: 'site_id and month_idx (0-11) required' });
  if (!isValidYear(year)) return res.status(400).json({ error: 'Invalid year' });
  if (!['cln', 'insp', 'equip'].includes(component)) return res.status(400).json({ error: 'component must be cln, insp or equip' });
  const cost = amount(req.body.cost_zar, 10000000);
  const days = amount(req.body.days_on_site, 60);
  if (!cost.ok) return res.status(400).json({ error: 'Cost must be a rand amount from 0 to 10 000 000' });
  if (!days.ok) return res.status(400).json({ error: 'Days on site must be from 0 to 60' });
  // An inspection by Forest staff carries days; only one by a contractor carries a rand value
  const external = component === 'insp' && req.body.external === true;
  if (component === 'insp' && !external && cost.value != null) return res.status(400).json({ error: 'An inspection by Forest staff records days on site, not a cost' });
  if (component === 'equip' && days.value != null) return res.status(400).json({ error: 'Equipment records a cost, not days' });
  const note = typeof req.body.note === 'string' && req.body.note.trim() ? req.body.note.trim().slice(0, 500) : null;
  const key = `${site_id}::${year}::${m}::${component}`;

  const before = await pool.query(
    'SELECT cost_zar, days_on_site, external, note FROM activity_costs WHERE site_id=$1 AND year=$2 AND month_idx=$3 AND component=$4',
    [site_id, year, m, component]
  );
  if (cost.value == null && days.value == null && !external && !note) {
    await pool.query('DELETE FROM activity_costs WHERE site_id=$1 AND year=$2 AND month_idx=$3 AND component=$4', [site_id, year, m, component]);
    if (before.rows[0]) {
      await pool.query(
        'INSERT INTO audit_log (user_id, action, entity_type, entity_id, before) VALUES ($1,$2,$3,$4,$5)',
        [req.user.sub, 'cost.clear', 'cost', key, JSON.stringify(before.rows[0])]
      );
    }
    return res.json({ ok: true, record: null });
  }
  const { rows } = await pool.query(
    `INSERT INTO activity_costs (site_id, year, month_idx, component, cost_zar, days_on_site, note, updated_at, updated_by, external)
     VALUES ($1,$2,$3,$4,$5,$6,$7,now(),$8,$9)
     ON CONFLICT (site_id, year, month_idx, component)
     DO UPDATE SET cost_zar=$5, days_on_site=$6, note=$7, updated_at=now(), updated_by=$8, external=$9
     RETURNING updated_at`,
    [site_id, year, m, component, cost.value, days.value, note, req.user.sub, external]
  );
  const after = { cost_zar: cost.value, days_on_site: days.value, external, note };
  await pool.query(
    'INSERT INTO audit_log (user_id, action, entity_type, entity_id, before, after) VALUES ($1,$2,$3,$4,$5,$6)',
    [req.user.sub, 'cost.set', 'cost', key, before.rows[0] ? JSON.stringify(before.rows[0]) : null, JSON.stringify(after)]
  );
  res.json({ ok: true, record: { ...after, at: rows[0].updated_at, by: req.user.email } });
});

module.exports = router;
