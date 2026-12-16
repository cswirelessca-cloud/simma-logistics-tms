/*
# Load trip expenses (lumper, scale, tolls, fuel, repair)

1. Plain-English summary
- Adds a `load_expenses` table so drivers can log out-of-pocket trip costs on a load
  with a receipt photo, and so Finance can reimburse them inside driver settlements.
- Expenses flagged as broker-reimbursable can be excluded from driver reimbursement
  (the broker pays them back instead).

2. New Tables
- `load_expenses`
  - `id` (uuid, primary key)
  - `load_id` (uuid, not null, FK to loads, cascade delete)
  - `expense_type` (text, not null) - 'Lumper' | 'Scale' | 'Tolls' | 'Fuel' | 'Repair'
  - `amount` (numeric, not null, > 0)
  - `receipt_path` (text, nullable) - storage path of the receipt photo in the
    private `load-documents` bucket (folder = load id)
  - `reimbursable_by_broker` (boolean, not null, default false)
  - `synced_to_settlement` (boolean, not null, default false) - set true when the
    expense has been rolled into a driver settlement
  - `created_by` (uuid, not null, default auth.uid())
  - `created_at` (timestamptz, default now())

3. Security
- RLS enabled; sign-in app, policies scoped TO authenticated.
- Staff (admin/dispatcher) full management (they audit and reimburse).
- Drivers: can read and add expenses on their OWN loads; cannot edit or delete
  (immutability for the money trail); admin can delete erroneous entries.
- Grants to authenticated only.

4. Notes
- Amounts are stored as plain numerics; settlement sync is performed by the app
  (marks rows synced=true when rolled into a settlement).
- Idempotent statements only; no destructive operations.
*/

CREATE TABLE IF NOT EXISTS load_expenses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  load_id uuid NOT NULL REFERENCES loads(id) ON DELETE CASCADE,
  expense_type text NOT NULL CHECK (expense_type IN ('Lumper','Scale','Tolls','Fuel','Repair')),
  amount numeric NOT NULL CHECK (amount > 0),
  receipt_path text,
  reimbursable_by_broker boolean NOT NULL DEFAULT false,
  synced_to_settlement boolean NOT NULL DEFAULT false,
  created_by uuid NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_load_expenses_load ON load_expenses(load_id);
CREATE INDEX IF NOT EXISTS idx_load_expenses_sync ON load_expenses(synced_to_settlement);

ALTER TABLE load_expenses ENABLE ROW LEVEL SECURITY;

GRANT SELECT, INSERT, UPDATE, DELETE ON load_expenses TO authenticated;

DROP POLICY IF EXISTS "Staff can view load expenses" ON load_expenses;
CREATE POLICY "Staff can view load expenses"
ON load_expenses FOR SELECT
TO authenticated
USING (has_role('admin') OR has_role('dispatcher'));

DROP POLICY IF EXISTS "Drivers can view own load expenses" ON load_expenses;
CREATE POLICY "Drivers can view own load expenses"
ON load_expenses FOR SELECT
TO authenticated
USING (
  EXISTS (
    SELECT 1 FROM loads
    JOIN drivers ON drivers.id = loads.driver_id
    WHERE loads.id = load_expenses.load_id
      AND drivers.user_id = auth.uid()
  )
);

DROP POLICY IF EXISTS "Staff can add load expenses" ON load_expenses;
CREATE POLICY "Staff can add load expenses"
ON load_expenses FOR INSERT
TO authenticated
WITH CHECK ((has_role('admin') OR has_role('dispatcher')) AND created_by = auth.uid());

DROP POLICY IF EXISTS "Drivers can add own load expenses" ON load_expenses;
CREATE POLICY "Drivers can add own load expenses"
ON load_expenses FOR INSERT
TO authenticated
WITH CHECK (
  created_by = auth.uid()
  AND EXISTS (
    SELECT 1 FROM loads
    JOIN drivers ON drivers.id = loads.driver_id
    WHERE loads.id = load_expenses.load_id
      AND drivers.user_id = auth.uid()
  )
);

DROP POLICY IF EXISTS "Staff can update load expenses" ON load_expenses;
CREATE POLICY "Staff can update load expenses"
ON load_expenses FOR UPDATE
TO authenticated
USING (has_role('admin') OR has_role('dispatcher'))
WITH CHECK (has_role('admin') OR has_role('dispatcher'));

DROP POLICY IF EXISTS "Admins can delete load expenses" ON load_expenses;
CREATE POLICY "Admins can delete load expenses"
ON load_expenses FOR DELETE
TO authenticated
USING (has_role('admin'));
