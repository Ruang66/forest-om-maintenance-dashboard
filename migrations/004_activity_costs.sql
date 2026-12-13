-- Cost tracking per scheduled activity.
-- Migrations run on every boot, so every statement here must be idempotent.
--
-- One row per activity that has something recorded against it:
--   component 'cln'  -> cost_zar: what that clean cost, excl. VAT, travel included.
--                       Empty means "use the site's rate per clean" (sites.data.clean_cost_zar).
--   component 'insp' -> days_on_site: internal staff time. Inspections carry no rand value.

CREATE TABLE IF NOT EXISTS activity_costs (
  site_id text REFERENCES sites(id) ON DELETE CASCADE,
  year int NOT NULL CHECK (year BETWEEN 2020 AND 2100),
  month_idx int NOT NULL CHECK (month_idx BETWEEN 0 AND 11),
  component text NOT NULL CHECK (component IN ('cln','insp')),
  cost_zar numeric(12,2) CHECK (cost_zar IS NULL OR cost_zar >= 0),
  days_on_site numeric(5,2) CHECK (days_on_site IS NULL OR days_on_site >= 0),
  note text,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES users(id) ON DELETE SET NULL,
  PRIMARY KEY (site_id, year, month_idx, component)
);
