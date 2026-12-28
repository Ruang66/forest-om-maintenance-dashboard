const { pool } = require('./db');

// SLA income per site, read from the O&M Financial dashboard, which is the master for it.
// Off until FINANCE_URL and FINANCE_TOKEN are set. The last good answer is kept in
// income_feed, so the page still works when that dashboard is down.
const clean = v => (v || '').trim().replace(/^["']|["']$/g, '').trim();
// Only the host is used, always over https (plain http only for a local test server)
function base(v) {
  try {
    const u = new URL(/^https?:\/\//i.test(v) ? v : 'https://' + v);
    return u.hostname === 'localhost' ? u.origin : 'https://' + u.host;
  } catch (e) { return ''; }
}
const URL_SET = clean(process.env.FINANCE_URL);
const URL_BASE = URL_SET ? base(URL_SET) : '';
const TOKEN = clean(process.env.FINANCE_TOKEN);

// Says which setting to look at, never its value
function reasonFor(e) {
  if (e.http === 401) return TOKEN.length < 32 ? 'the password in FINANCE_TOKEN is shorter than 32 characters' : 'the password was refused. FINANCE_TOKEN here and INCOME_API_TOKEN there must be identical, and both projects redeployed';
  if (e.http) return 'it answered with error ' + e.http + '. Check FINANCE_URL';
  if (e.name === 'TimeoutError') return 'it took too long to answer';
  return e.message === 'unexpected answer' || e instanceof SyntaxError ? 'its answer was not income data. Check FINANCE_URL' : 'no connection. Check FINANCE_URL';
}
const FRESH_MS = 10 * 60 * 1000;

// "24232b" is a second plant on project 24232. Site IDs must be unique, project numbers need not be.
// Once the CRM supplies project_number, that wins.
function projectNumber(site) {
  const own = String((site.data && site.data.project_number) || '').trim();
  return (own || String(site.id).replace(/^([A-Za-z]{0,4}\d{5})[a-z]$/, '$1')).toUpperCase();
}

const words = s => (String(s || '').toLowerCase().match(/[a-z0-9]{4,}/g) || []).map(w => w.slice(0, 5));

// Phases such as "24223 (b)" or "26014 (a) and (b)" fall back to the number before the brackets
const baseNumber = no => no.replace(/^([A-Z]{0,4}\d{5})\s*\([A-Z]\).*$/, '$1');

// By project number. When plants share a number, the names decide, and a tie is left unmatched.
function matchIncome(sites, contracts) {
  const matched = {}, unmatched = [];
  for (const c of contracts) {
    const no = String(c.project_number || '').trim().toUpperCase();
    let hits = no ? sites.filter(s => projectNumber(s) === no) : [];
    if (no && !hits.length) hits = sites.filter(s => { const n = projectNumber(s); return baseNumber(n) === no || n === baseNumber(no); });
    if (hits.length > 1) {
      const w = new Set(words(c.client_name));
      const scored = hits.map(s => ({ s, n: words(s.data.name).filter(x => w.has(x)).length })).sort((a, b) => b.n - a.n);
      hits = scored[0].n > scored[1].n ? [scored[0].s] : [];
    }
    if (!hits.length) { if (c.months.some(m => m > 0)) unmatched.push({ project_number: c.project_number || null, client_name: c.client_name }); continue; }
    const id = hits[0].id;
    matched[id] = (matched[id] || Array(12).fill(0)).map((v, i) => Math.round((v + c.months[i]) * 100) / 100);
  }
  return { matched, unmatched };
}

async function readFeed(year) {
  const { rows } = await pool.query('SELECT contracts, fetched_at FROM income_feed WHERE year = $1', [year]);
  const saved = rows[0] || null;
  if (saved && Date.now() - new Date(saved.fetched_at).getTime() < FRESH_MS) return { ...saved, stale: false };
  try {
    const res = await fetch(`${URL_BASE}/api/site-income?year=${year}`, { headers: { Authorization: 'Bearer ' + TOKEN }, redirect: 'error', signal: AbortSignal.timeout(6000) });
    if (!res.ok) throw Object.assign(new Error('HTTP ' + res.status), { http: res.status });
    const { contracts } = await res.json();
    if (!Array.isArray(contracts) || contracts.some(c => !Array.isArray(c.months) || c.months.length !== 12 || c.months.some(m => typeof m !== 'number'))) throw new Error('unexpected answer');
    const w = await pool.query(
      'INSERT INTO income_feed (year, contracts, fetched_at) VALUES ($1,$2,now()) ON CONFLICT (year) DO UPDATE SET contracts = $2, fetched_at = now() RETURNING contracts, fetched_at',
      [year, JSON.stringify(contracts)]
    );
    return { ...w.rows[0], stale: false };
  } catch (e) {
    console.error('Income feed:', e.message);
    return { ...(saved || {}), stale: true, reason: reasonFor(e) };
  }
}

async function siteIncome(year) {
  if (!URL_SET && !TOKEN) return { status: 'off', sites: {}, unmatched: [] };
  if (!URL_BASE || !TOKEN) return { status: 'down', reason: (TOKEN ? 'FINANCE_URL' : 'FINANCE_TOKEN') + ' is missing or not valid', sites: {}, unmatched: [] };
  const feed = await readFeed(year);
  if (!feed.contracts) return { status: 'down', reason: feed.reason, sites: {}, unmatched: [] };
  const { rows } = await pool.query('SELECT id, data FROM sites');
  const { matched, unmatched } = matchIncome(rows, feed.contracts);
  return { status: feed.stale ? 'stale' : 'ok', reason: feed.reason, at: feed.fetched_at, sites: matched, unmatched };
}

module.exports = { siteIncome, matchIncome };
