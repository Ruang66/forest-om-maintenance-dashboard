require('dotenv').config();
const express = require('express');
const helmet = require('helmet');
const path = require('path');
const { runMigrations } = require('./db');
const { ensureAdminUser } = require('./auth');

// Express 4 does not catch rejected promises from async handlers. Forward them to the
// error handler so a failed query returns a 500 instead of hanging or crashing the process.
const Layer = require('express/lib/router/layer');
const origHandleRequest = Layer.prototype.handle_request;
Layer.prototype.handle_request = function (req, res, next) {
  if (this.handle.length > 3) return origHandleRequest.call(this, req, res, next);
  try {
    const r = this.handle(req, res, next);
    if (r && typeof r.catch === 'function') r.catch(next);
  } catch (e) {
    next(e);
  }
};

const app = express();
// Railway sits one proxy in front, so rate limits count the visitor and not the proxy
app.set('trust proxy', 1);

// OpenStreetMap blocks tile requests without a Referer, so send the origin cross-site
app.use(helmet({ contentSecurityPolicy: false, referrerPolicy: { policy: 'strict-origin-when-cross-origin' } }));
app.use(express.json());
app.use(express.static(path.join(__dirname, '..', 'public')));

app.use('/api/auth', require('./routes/auth'));
app.use('/api/users', require('./routes/users'));
app.use('/api/sites', require('./routes/sla'));
app.use('/api/sites', require('./routes/sites'));
app.use('/api/done', require('./routes/done'));
app.use('/api/audit', require('./routes/audit'));
app.use('/api/export', require('./routes/export'));
app.use('/api/costs', require('./routes/costs'));
app.use('/api/finance', require('./routes/finance'));

// Catch-all: serve index.html for client-side routing
app.get('*', (req, res) => {
  if (req.path.startsWith('/api/')) return res.status(404).json({ error: 'Not found' });
  res.sendFile(path.join(__dirname, '..', 'public', 'index.html'));
});

app.use((err, req, res, next) => {
  console.error(err);
  res.status(err.status || 500).json({ error: err.message || 'Internal server error' });
});

async function start() {
  await runMigrations();
  await ensureAdminUser();
  const port = process.env.PORT || 3000;
  app.listen(port, () => console.log('Forest Energy O&M server listening on port', port));
}

start().catch(err => { console.error('Startup failed:', err); process.exit(1); });
