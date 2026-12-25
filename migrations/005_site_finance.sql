-- Yearly money figures per site: SLA income, budget and rate per clean, excl. VAT.
-- Kept per year so a new rate never changes a past year.
-- Migrations run on every boot, so every statement here must be idempotent.

CREATE TABLE IF NOT EXISTS site_finance (
  site_id text REFERENCES sites(id) ON DELETE CASCADE,
  year int NOT NULL CHECK (year BETWEEN 2020 AND 2100),
  income_zar numeric(12,2) CHECK (income_zar >= 0),
  budget_zar numeric(12,2) CHECK (budget_zar >= 0),
  clean_rate_zar numeric(12,2) CHECK (clean_rate_zar >= 0),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES users(id) ON DELETE SET NULL,
  PRIMARY KEY (site_id, year)
);

-- Inspections are normally done by Forest staff (days on site). external = done by a contractor (rand cost).
ALTER TABLE activity_costs ADD COLUMN IF NOT EXISTS external boolean NOT NULL DEFAULT false;

-- Last good answer from the O&M Financial dashboard (src/income.js), one row per year.
CREATE TABLE IF NOT EXISTS income_feed (
  year int PRIMARY KEY,
  contracts jsonb NOT NULL,
  fetched_at timestamptz NOT NULL
);

-- Start 2026 from the cost figure in the 2026 Excel import (annual_cost) and the rates typed since.
-- Income is not copied: the O&M Financial dashboard is the master for it.
-- Zero in the import means unknown. A row is never deleted by the app, so cleared figures stay cleared.
INSERT INTO site_finance (site_id, year, budget_zar, clean_rate_zar)
SELECT id, 2026, budget, rate FROM (
  SELECT id,
    CASE WHEN jsonb_typeof(data->'annual_cost') = 'number' THEN NULLIF(round((data->>'annual_cost')::numeric, 2), 0) END AS budget,
    CASE WHEN jsonb_typeof(data->'clean_cost_zar') = 'number' THEN round((data->>'clean_cost_zar')::numeric, 2) END AS rate
  FROM sites
) s
WHERE budget IS NOT NULL OR rate IS NOT NULL
ON CONFLICT (site_id, year) DO NOTHING;
