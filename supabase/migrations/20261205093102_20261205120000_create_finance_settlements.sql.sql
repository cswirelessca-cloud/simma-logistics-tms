/*
# Finance & Settlements: carrier invoices and driver settlements

1. Plain-English summary
- Adds two new tables so the new "Finance & Settlements" page can bill third-party
  carriers a dispatch fee and settle pay for internal fleet drivers.
- `carrier_invoices`: one row per carrier per billing run. Groups completed loads
  belonging to a third-party carrier and stores the dispatch fee owed.
- `driver_settlements`: one row per driver per settlement run. Stores base pay,
  manual additions (layover/detention), deductions (fuel/advances), and net pay.

2. New Tables
- `carrier_invoices`
  - `id` (uuid, primary key)
  - `carrier_id` (uuid, not null, FK to carriers)
  - `invoice_number` (text, not null, unique) - human readable, e.g. CI-2026-0001
  - `currency` (text, not null) - 'USD' or 'CAD', native to the billed loads
  - `total_dispatch_fee` (numeric, not null) - sum of per-load dispatch fees
  - `load_count` (integer, not null)
  - `load_numbers` (text, not null) - comma-separated list for reference
  - `status` (text, not null, default 'draft') - 'draft' | 'issued' | 'paid'
  - `period_start`, `period_end` (date, nullable) - billing period covered
  - `paid_at` (timestamptz, nullable)
  - `created_by` (uuid, not null, default auth.uid()) - staff who generated it
  - `created_at` (timestamptz, default now())
- `driver_settlements`
  - `id` (uuid, primary key)
  - `driver_id` (uuid, not null, FK to drivers)
  - `settlement_number` (text, not null, unique) - e.g. DS-2026-0001
  - `currency` (text, not null) - 'USD' or 'CAD'
  - `load_count` (integer, not null)
  - `load_numbers` (text, not null)
  - `base_pay` (numeric, not null) - calculated from pay_type
  - `additions` (numeric, not null, default 0) - layover / detention
  - `additions_note` (text, nullable)
  - `deductions` (numeric, not null, default 0) - fuel / advances
  - `deductions_note` (text, nullable)
  - `net_pay` (numeric, not null) - base + additions - deductions
  - `status` (text, not null, default 'draft') - 'draft' | 'issued' | 'paid'
  - `paid_at` (timestamptz, nullable)
  - `created_by` (uuid, not null, default auth.uid())
  - `created_at` (timestamptz, default now())

3. Indexes
- Indexes on carrier_id / driver_id and status for fast filtered queries.

4. Security
- RLS enabled on both tables. Sign-in app: policies scoped TO authenticated.
- Staff (admin or dispatcher) manage settlements and invoices via has_role().
- Drivers get read-only SELECT on their OWN settlement rows, so Driver View can
  later show "your settlement has been paid".
- Grants: SELECT/INSERT/UPDATE/DELETE to authenticated only (service_role bypasses RLS
  and inherits privileges via public schema defaults not needed here).

5. Notes
- Money is never computed in the database; the frontend calculates fees from the
  same public formulas (gross_rate * dispatch_fee_percent / 100, and pay_type math)
  and writes the resulting snapshot. Snapshots preserve history even if rates change later.
*/

CREATE TABLE IF NOT EXISTS carrier_invoices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  carrier_id uuid NOT NULL REFERENCES carriers(id),
  invoice_number text NOT NULL UNIQUE,
  currency text NOT NULL CHECK (currency IN ('USD','CAD')),
  total_dispatch_fee numeric NOT NULL CHECK (total_dispatch_fee >= 0),
  load_count integer NOT NULL CHECK (load_count > 0),
  load_numbers text NOT NULL,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','issued','paid')),
  period_start date,
  period_end date,
  paid_at timestamptz,
  created_by uuid NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS driver_settlements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  driver_id uuid NOT NULL REFERENCES drivers(id),
  settlement_number text NOT NULL UNIQUE,
  currency text NOT NULL CHECK (currency IN ('USD','CAD')),
  load_count integer NOT NULL CHECK (load_count > 0),
  load_numbers text NOT NULL,
  base_pay numeric NOT NULL CHECK (base_pay >= 0),
  additions numeric NOT NULL DEFAULT 0 CHECK (additions >= 0),
  additions_note text,
  deductions numeric NOT NULL DEFAULT 0 CHECK (deductions >= 0),
  deductions_note text,
  net_pay numeric NOT NULL CHECK (net_pay >= 0),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','issued','paid')),
  paid_at timestamptz,
  created_by uuid NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_carrier_invoices_carrier ON carrier_invoices(carrier_id);
CREATE INDEX IF NOT EXISTS idx_carrier_invoices_status ON carrier_invoices(status);
CREATE INDEX IF NOT EXISTS idx_driver_settlements_driver ON driver_settlements(driver_id);
CREATE INDEX IF NOT EXISTS idx_driver_settlements_status ON driver_settlements(status);

ALTER TABLE carrier_invoices ENABLE ROW LEVEL SECURITY;
ALTER TABLE driver_settlements ENABLE ROW LEVEL SECURITY;

GRANT SELECT, INSERT, UPDATE, DELETE ON carrier_invoices TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON driver_settlements TO authenticated;

-- Staff manage carrier invoices
DROP POLICY IF EXISTS "Staff can view carrier invoices" ON carrier_invoices;
CREATE POLICY "Staff can view carrier invoices"
ON carrier_invoices FOR SELECT
TO authenticated
USING (has_role('admin') OR has_role('dispatcher'));

DROP POLICY IF EXISTS "Staff can create carrier invoices" ON carrier_invoices;
CREATE POLICY "Staff can create carrier invoices"
ON carrier_invoices FOR INSERT
TO authenticated
WITH CHECK (has_role('admin') OR has_role('dispatcher'));

DROP POLICY IF EXISTS "Staff can update carrier invoices" ON carrier_invoices;
CREATE POLICY "Staff can update carrier invoices"
ON carrier_invoices FOR UPDATE
TO authenticated
USING (has_role('admin') OR has_role('dispatcher'))
WITH CHECK (has_role('admin') OR has_role('dispatcher'));

DROP POLICY IF EXISTS "Staff can delete carrier invoices" ON carrier_invoices;
CREATE POLICY "Staff can delete carrier invoices"
ON carrier_invoices FOR DELETE
TO authenticated
USING (has_role('admin'));

-- Staff manage driver settlements
DROP POLICY IF EXISTS "Staff can view driver settlements" ON driver_settlements;
CREATE POLICY "Staff can view driver settlements"
ON driver_settlements FOR SELECT
TO authenticated
USING (has_role('admin') OR has_role('dispatcher'));

DROP POLICY IF EXISTS "Staff can create driver settlements" ON driver_settlements;
CREATE POLICY "Staff can create driver settlements"
ON driver_settlements FOR INSERT
TO authenticated
WITH CHECK (has_role('admin') OR has_role('dispatcher'));

DROP POLICY IF EXISTS "Staff can update driver settlements" ON driver_settlements;
CREATE POLICY "Staff can update driver settlements"
ON driver_settlements FOR UPDATE
TO authenticated
USING (has_role('admin') OR has_role('dispatcher'))
WITH CHECK (has_role('admin') OR has_role('dispatcher'));

DROP POLICY IF EXISTS "Staff can delete driver settlements" ON driver_settlements;
CREATE POLICY "Staff can delete driver settlements"
ON driver_settlements FOR DELETE
TO authenticated
USING (has_role('admin'));

-- Drivers can see their own settlements (read-only), matched via drivers.user_id
DROP POLICY IF EXISTS "Drivers can view own settlements" ON driver_settlements;
CREATE POLICY "Drivers can view own settlements"
ON driver_settlements FOR SELECT
TO authenticated
USING (
  EXISTS (
    SELECT 1 FROM drivers
    WHERE drivers.id = driver_settlements.driver_id
      AND drivers.user_id = auth.uid()
  )
);
