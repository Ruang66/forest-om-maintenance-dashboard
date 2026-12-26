-- On-site equipment (scaffolding, lifts) and the monthly data cost shared by all sites.
-- Migrations run on every boot, so every statement here must be idempotent.

-- component 'equip' -> cost_zar: equipment hired for the site in that month, excl. VAT.
ALTER TABLE activity_costs DROP CONSTRAINT IF EXISTS activity_costs_component_check;
ALTER TABLE activity_costs ADD CONSTRAINT activity_costs_component_check CHECK (component IN ('cln','insp','equip'));

-- What data costs per month for all sites together, excl. VAT. Kept per year; a year
-- without a figure uses the last earlier one.
CREATE TABLE IF NOT EXISTS data_cost (
  year int PRIMARY KEY CHECK (year BETWEEN 2020 AND 2100),
  monthly_zar numeric(12,2) CHECK (monthly_zar >= 0),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES users(id) ON DELETE SET NULL
);
