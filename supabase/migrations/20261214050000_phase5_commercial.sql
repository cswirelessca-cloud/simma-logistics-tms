CREATE TABLE IF NOT EXISTS broker_portal_accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid REFERENCES auth.users(id) ON DELETE CASCADE,
  broker_name text NOT NULL,
  broker_mc text,
  contact_email text NOT NULL,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE broker_portal_accounts ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Staff can manage broker portal accounts" ON broker_portal_accounts;
CREATE POLICY "Staff can manage broker portal accounts" ON broker_portal_accounts
  FOR ALL TO authenticated
  USING (has_role('admin') OR has_role('dispatcher'))
  WITH CHECK (has_role('admin') OR has_role('dispatcher'));

CREATE TABLE IF NOT EXISTS quotes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  quote_number text NOT NULL UNIQUE,
  broker_portal_account_id uuid REFERENCES broker_portal_accounts(id) ON DELETE SET NULL,
  broker_name text,
  corridor text,
  pickup_city text,
  delivery_city text,
  requested_pickup_at timestamptz,
  equipment_type text,
  quoted_amount numeric NOT NULL DEFAULT 0,
  currency text NOT NULL DEFAULT 'USD' CHECK (currency IN ('USD','CAD')),
  status text NOT NULL DEFAULT 'Draft'
    CHECK (status IN ('Draft','Sent','Accepted','Declined','Expired','Converted')),
  load_id uuid REFERENCES loads(id) ON DELETE SET NULL,
  expires_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE quotes ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Staff can manage quotes" ON quotes;
CREATE POLICY "Staff can manage quotes" ON quotes
  FOR ALL TO authenticated
  USING (has_role('admin') OR has_role('dispatcher'))
  WITH CHECK (has_role('admin') OR has_role('dispatcher'));

CREATE TABLE IF NOT EXISTS warehouse_locations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  location_code text NOT NULL UNIQUE,
  address text,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS inventory_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sku text NOT NULL UNIQUE,
  name text NOT NULL,
  description text,
  unit text NOT NULL DEFAULT 'each',
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS inventory_transactions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  warehouse_location_id uuid NOT NULL REFERENCES warehouse_locations(id) ON DELETE CASCADE,
  inventory_item_id uuid NOT NULL REFERENCES inventory_items(id) ON DELETE CASCADE,
  transaction_type text NOT NULL CHECK (transaction_type IN ('receipt','pick','adjustment','transfer')),
  quantity numeric NOT NULL,
  reference text,
  recorded_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE warehouse_locations ENABLE ROW LEVEL SECURITY;
ALTER TABLE inventory_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE inventory_transactions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Staff can manage warehouse" ON warehouse_locations;
CREATE POLICY "Staff can manage warehouse" ON warehouse_locations
  FOR ALL TO authenticated
  USING (has_role('admin') OR has_role('dispatcher'))
  WITH CHECK (has_role('admin') OR has_role('dispatcher'));

DROP POLICY IF EXISTS "Staff can manage inventory" ON inventory_items;
CREATE POLICY "Staff can manage inventory" ON inventory_items
  FOR ALL TO authenticated
  USING (has_role('admin') OR has_role('dispatcher'))
  WITH CHECK (has_role('admin') OR has_role('dispatcher'));

DROP POLICY IF EXISTS "Staff can manage inventory transactions" ON inventory_transactions;
CREATE POLICY "Staff can manage inventory transactions" ON inventory_transactions
  FOR ALL TO authenticated
  USING (has_role('admin') OR has_role('dispatcher'))
  WITH CHECK (has_role('admin') OR has_role('dispatcher'));

CREATE OR REPLACE VIEW load_bi_summary AS
SELECT
  count(*)::bigint AS total_loads,
  count(*) FILTER (WHERE status NOT IN ('Delivered','POD Uploaded','Invoiced'))::bigint AS active_loads,
  coalesce(sum(gross_rate) FILTER (WHERE currency = 'USD'), 0)::numeric AS gross_usd,
  coalesce(sum(gross_rate) FILTER (WHERE currency = 'CAD'), 0)::numeric AS gross_cad,
  coalesce(avg(NULLIF(loaded_miles,0)), 0)::numeric AS average_loaded_miles
FROM loads;

GRANT SELECT ON load_bi_summary TO authenticated;
