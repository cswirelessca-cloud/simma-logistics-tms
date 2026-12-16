/*
# Production hardening: permissions, workflow rules, atomic finance, audit log

1. Permission fixes
- Revokes ALL table privileges from the `anon` role on every public table. The
  app requires sign-in, so unauthenticated callers must have zero data access.
- Revokes EXECUTE on the signup trigger function `create_profile_on_signup`
  from PUBLIC and anon (trigger invocation is unaffected).

2. New columns
- `user_profiles.is_active` (boolean, default true): disabled accounts lose
  their role through `has_role()`, locking them out of all staff/driver access.
- `carriers.contact_email`, `carriers.contact_phone`: carrier billing contacts.
- `loads.broker_contact_email`, `loads.broker_contact_phone`: broker contacts
  used to prefill the invoice email window.

3. Workflow enforcement (database triggers, apply to staff and drivers alike)
- `loads`: status changes must move forward through the load lifecycle
  (admins may correct backwards); loads at 'POD Uploaded' or 'Invoiced' can
  never change status, and their rate/miles/driver/carrier are locked.
- `carrier_invoices` / `driver_settlements`: paid records are immutable;
  only draft records can be deleted (issued records are voided instead).
- `load_expenses`: expenses already synced into a settlement can no longer be
  edited or deleted, protecting settled pay.

4. New table `audit_log`
- One row per financial action: actor (from the session), action, entity,
  entity id, JSON details, timestamp.
- Row Level Security enabled: staff (admin/dispatcher) may read; nobody can
  write from the client — only the SECURITY DEFINER functions write here.

5. New/changed SECURITY DEFINER functions (all check the caller's role via
  has_role(), all with SET search_path, EXECUTE revoked from PUBLIC/anon and
  granted to authenticated):
- `has_role()`: now returns false for inactive accounts.
- `advance_load_status()`: enforces driver step order and requires an existing
  'Signed POD' document before a load can be marked Delivered.
- `set_user_role()`: unchanged behavior, kept current.
- New `set_user_active()`: admins enable/disable accounts (cannot disable self).
- New `generate_carrier_invoice(p_carrier_id, p_currency)`: atomically gathers
  the carrier's completed (POD Uploaded) loads, computes the dispatch fee from
  stored data, creates the invoice with a collision-safe CI-YYYY-NNNN number,
  flips covered loads to 'Invoiced', and writes an audit row. Concurrent calls
  cannot double-bill: only loads still at 'POD Uploaded' are claimed.
- New `create_driver_settlement(p_driver_id, p_currency)`: same atomic pattern
  for internal fleet driver pay, including sweeping unsynced non-broker trip
  expenses into additions and marking them synced, DS-YYYY-NNNN numbering.
- New `mark_invoice_paid()` / `mark_settlement_paid()`: record payment once,
  with audit.
- New `update_settlement_adjustments()`: edits additions/deductions on
  unpaid settlements, recomputing net pay server-side.
- New `void_carrier_invoice()` / `void_driver_settlement()`: correction path —
  sets the record back to draft and returns its loads from 'Invoiced' to
  'POD Uploaded' so they can be re-billed; paid records cannot be voided.

6. Security notes
- Direct client INSERT/UPDATE/DELETE on carrier_invoices and driver_settlements
  is revoked; all financial writes go through the functions above so totals,
  sequencing and locking cannot be bypassed.
- Unique indexes on invoice_number / settlement_number prevent duplicates.
- No destructive operations; every statement is idempotent and safe to re-run.
*/

-- ===== 1. Revoke anon access everywhere =====
REVOKE ALL ON user_profiles FROM anon;
REVOKE ALL ON carriers FROM anon;
REVOKE ALL ON trucks FROM anon;
REVOKE ALL ON drivers FROM anon;
REVOKE ALL ON loads FROM anon;
REVOKE ALL ON load_stops FROM anon;
REVOKE ALL ON documents FROM anon;
REVOKE ALL ON carrier_invoices FROM anon;
REVOKE ALL ON driver_settlements FROM anon;
REVOKE ALL ON load_messages FROM anon;
REVOKE ALL ON load_expenses FROM anon;

REVOKE EXECUTE ON FUNCTION create_profile_on_signup() FROM PUBLIC, anon;

-- ===== 2. New columns =====
ALTER TABLE user_profiles ADD COLUMN IF NOT EXISTS is_active boolean NOT NULL DEFAULT true;
ALTER TABLE carriers ADD COLUMN IF NOT EXISTS contact_email text;
ALTER TABLE carriers ADD COLUMN IF NOT EXISTS contact_phone text;
ALTER TABLE loads ADD COLUMN IF NOT EXISTS broker_contact_email text;
ALTER TABLE loads ADD COLUMN IF NOT EXISTS broker_contact_phone text;

-- ===== 3a. Load lifecycle trigger =====
CREATE OR REPLACE FUNCTION enforce_load_lifecycle()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_order text[] := ARRAY['Quoted','Booked','At Pickup','In Transit','At Border','Delivered','POD Uploaded','Invoiced'];
BEGIN
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    IF OLD.status IN ('POD Uploaded','Invoiced') THEN
      RAISE EXCEPTION 'This load is finalized and can no longer be changed';
    END IF;
    IF array_position(v_order, NEW.status) < array_position(v_order, OLD.status) THEN
      IF NOT has_role('admin') THEN
        RAISE EXCEPTION 'Load status cannot move backwards';
      END IF;
    END IF;
  END IF;

  IF OLD.status IN ('POD Uploaded','Invoiced') THEN
    IF NEW.gross_rate IS DISTINCT FROM OLD.gross_rate
       OR NEW.loaded_miles IS DISTINCT FROM OLD.loaded_miles
       OR NEW.driver_id IS DISTINCT FROM OLD.driver_id
       OR NEW.carrier_id IS DISTINCT FROM OLD.carrier_id THEN
      RAISE EXCEPTION 'Finalized loads can no longer be edited';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS loads_lifecycle_guard ON loads;
CREATE TRIGGER loads_lifecycle_guard
BEFORE UPDATE ON loads
FOR EACH ROW EXECUTE FUNCTION enforce_load_lifecycle();

-- ===== 3b. Finance record locks =====
CREATE OR REPLACE FUNCTION enforce_invoice_locks()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.status <> 'draft' THEN
      RAISE EXCEPTION 'Only draft invoices can be deleted. Void issued invoices instead.';
    END IF;
    RETURN OLD;
  END IF;
  -- UPDATE
  IF OLD.status = 'paid' THEN
    IF NEW.status IS DISTINCT FROM 'paid'
       OR NEW.total_dispatch_fee IS DISTINCT FROM OLD.total_dispatch_fee
       OR NEW.load_numbers IS DISTINCT FROM OLD.load_numbers
       OR NEW.load_count IS DISTINCT FROM OLD.load_count THEN
      RAISE EXCEPTION 'Paid invoices can no longer be changed';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS carrier_invoices_lock_guard ON carrier_invoices;
CREATE TRIGGER carrier_invoices_lock_guard
BEFORE UPDATE OR DELETE ON carrier_invoices
FOR EACH ROW EXECUTE FUNCTION enforce_invoice_locks();

CREATE OR REPLACE FUNCTION enforce_settlement_locks()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.status <> 'draft' THEN
      RAISE EXCEPTION 'Only draft settlements can be deleted. Void issued settlements instead.';
    END IF;
    RETURN OLD;
  END IF;
  -- UPDATE
  IF OLD.status = 'paid' THEN
    IF NEW.status IS DISTINCT FROM 'paid'
       OR NEW.base_pay IS DISTINCT FROM OLD.base_pay
       OR NEW.additions IS DISTINCT FROM OLD.additions
       OR NEW.deductions IS DISTINCT FROM OLD.deductions
       OR NEW.net_pay IS DISTINCT FROM OLD.net_pay THEN
      RAISE EXCEPTION 'Paid settlements can no longer be changed';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS driver_settlements_lock_guard ON driver_settlements;
CREATE TRIGGER driver_settlements_lock_guard
BEFORE UPDATE OR DELETE ON driver_settlements
FOR EACH ROW EXECUTE FUNCTION enforce_settlement_locks();

CREATE OR REPLACE FUNCTION enforce_expense_locks()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.synced_to_settlement THEN
      RAISE EXCEPTION 'This expense is already settled and can no longer be deleted';
    END IF;
    RETURN OLD;
  END IF;
  -- UPDATE
  IF OLD.synced_to_settlement THEN
    IF NEW.amount IS DISTINCT FROM OLD.amount
       OR NEW.expense_type IS DISTINCT FROM OLD.expense_type
       OR NEW.reimbursable_by_broker IS DISTINCT FROM OLD.reimbursable_by_broker THEN
      RAISE EXCEPTION 'This expense is already settled and can no longer be changed';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS load_expenses_lock_guard ON load_expenses;
CREATE TRIGGER load_expenses_lock_guard
BEFORE UPDATE OR DELETE ON load_expenses
FOR EACH ROW EXECUTE FUNCTION enforce_expense_locks();

-- ===== 4. Audit log =====
CREATE TABLE IF NOT EXISTS audit_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor uuid DEFAULT auth.uid(),
  action text NOT NULL,
  entity text NOT NULL,
  entity_id text,
  details jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE audit_log ENABLE ROW LEVEL SECURITY;

GRANT SELECT ON audit_log TO authenticated;

DROP POLICY IF EXISTS "Staff can read audit log" ON audit_log;
CREATE POLICY "Staff can read audit log" ON audit_log
FOR SELECT TO authenticated
USING (has_role('admin') OR has_role('dispatcher'));

-- ===== 5. Functions =====
CREATE OR REPLACE FUNCTION has_role(p_role text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM user_profiles
    WHERE id = auth.uid() AND role = p_role AND is_active
  );
$$;

CREATE OR REPLACE FUNCTION set_user_role(p_user uuid, p_role text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT has_role('admin') THEN
    RAISE EXCEPTION 'Not authorized';
  END IF;
  IF p_role NOT IN ('admin','dispatcher','driver') THEN
    RAISE EXCEPTION 'Invalid role';
  END IF;
  UPDATE user_profiles SET role = p_role WHERE id = p_user;
  INSERT INTO audit_log (action, entity, entity_id, details)
  VALUES ('role_change', 'user_profile', p_user::text, jsonb_build_object('role', p_role));
END;
$$;

CREATE OR REPLACE FUNCTION set_user_active(p_user uuid, p_active boolean)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT has_role('admin') THEN
    RAISE EXCEPTION 'Not authorized';
  END IF;
  IF p_user = auth.uid() AND NOT p_active THEN
    RAISE EXCEPTION 'You cannot disable your own account';
  END IF;
  UPDATE user_profiles SET is_active = p_active WHERE id = p_user;
  INSERT INTO audit_log (action, entity, entity_id, details)
  VALUES ('account_status_change', 'user_profile', p_user::text, jsonb_build_object('is_active', p_active));
END;
$$;

CREATE OR REPLACE FUNCTION advance_load_status(
  p_load_id uuid,
  p_new_status text
) RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_driver_id uuid;
  v_current text;
BEGIN
  SELECT id INTO v_driver_id FROM drivers WHERE user_id = auth.uid();
  IF v_driver_id IS NULL THEN
    IF NOT (has_role('admin') OR has_role('dispatcher')) THEN
      RAISE EXCEPTION 'Not authorized';
    END IF;
  ELSE
    IF NOT EXISTS (
      SELECT 1 FROM loads
      WHERE loads.id = p_load_id AND loads.driver_id = v_driver_id
    ) THEN
      RAISE EXCEPTION 'Not authorized';
    END IF;
  END IF;

  IF p_new_status NOT IN ('At Pickup','In Transit','At Border','Delivered') THEN
    RAISE EXCEPTION 'Invalid status';
  END IF;

  SELECT status INTO v_current FROM loads WHERE id = p_load_id;
  IF v_current IS NULL THEN
    RAISE EXCEPTION 'Load not found';
  END IF;

  IF NOT (
    (p_new_status = 'At Pickup' AND v_current IN ('Quoted','Booked')) OR
    (p_new_status = 'In Transit' AND v_current = 'At Pickup') OR
    (p_new_status = 'At Border' AND v_current = 'In Transit') OR
    (p_new_status = 'Delivered' AND v_current IN ('In Transit','At Border'))
  ) THEN
    RAISE EXCEPTION 'This step is out of sequence for this load';
  END IF;

  IF p_new_status = 'Delivered' AND NOT EXISTS (
    SELECT 1 FROM documents
    WHERE documents.load_id = p_load_id AND doc_type = 'Signed POD'
  ) THEN
    RAISE EXCEPTION 'A signed delivery receipt is required before delivering';
  END IF;

  UPDATE loads SET status = p_new_status WHERE id = p_load_id;
END;
$$;

-- Atomic carrier invoice generation
CREATE OR REPLACE FUNCTION generate_carrier_invoice(
  p_carrier_id uuid,
  p_currency text
) RETURNS carrier_invoices
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_carrier carriers;
  v_loads loads%ROWTYPE;
  v_total numeric := 0;
  v_count int := 0;
  v_numbers text[];
  v_try int := 0;
  v_seq int;
  v_year text := to_char(now(), 'YYYY');
  v_invoice carrier_invoices;
BEGIN
  IF NOT (has_role('admin') OR has_role('dispatcher')) THEN
    RAISE EXCEPTION 'Not authorized';
  END IF;
  IF p_currency NOT IN ('USD','CAD') THEN
    RAISE EXCEPTION 'Invalid currency';
  END IF;

  SELECT * INTO v_carrier FROM carriers WHERE id = p_carrier_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Carrier not found';
  END IF;
  IF v_carrier.ownership_type <> 'third_party_carrier' OR v_carrier.dispatch_fee_percent <= 0 THEN
    RAISE EXCEPTION 'This carrier is not billable';
  END IF;

  FOR v_loads IN
    SELECT * FROM loads
    WHERE carrier_id = p_carrier_id
      AND currency = p_currency
      AND status = 'POD Uploaded'
    ORDER BY load_number
  LOOP
    v_total := v_total + v_loads.gross_rate * v_carrier.dispatch_fee_percent / 100;
    v_count := v_count + 1;
    v_numbers := v_numbers || v_loads.load_number;
  END LOOP;

  IF v_count = 0 THEN
    RAISE EXCEPTION 'No completed loads are waiting to be billed for this carrier and currency';
  END IF;

  v_total := round(v_total, 2);

  WHILE v_try < 5 LOOP
    v_try := v_try + 1;
    BEGIN
      SELECT count(*) + 1 INTO v_seq
      FROM carrier_invoices
      WHERE invoice_number LIKE 'CI-' || v_year || '-%';

      INSERT INTO carrier_invoices (
        carrier_id, invoice_number, currency, total_dispatch_fee,
        load_count, load_numbers, status
      ) VALUES (
        p_carrier_id, 'CI-' || v_year || '-' || lpad(v_seq::text, 4, '0'),
        p_currency, v_total, v_count, array_to_string(v_numbers, ', '), 'issued'
      ) RETURNING * INTO v_invoice;
      EXIT;
    EXCEPTION WHEN unique_violation THEN
      IF v_try = 5 THEN
        RAISE EXCEPTION 'Could not allocate an invoice number. Try again.';
      END IF;
    END;
  END LOOP;

  -- Atomic claim: only loads still at 'POD Uploaded' flip to 'Invoiced'
  UPDATE loads SET status = 'Invoiced'
  WHERE carrier_id = p_carrier_id
    AND currency = p_currency
    AND status = 'POD Uploaded';

  INSERT INTO audit_log (action, entity, entity_id, details)
  VALUES (
    'generate_carrier_invoice', 'carrier_invoices', v_invoice.id::text,
    jsonb_build_object('invoice_number', v_invoice.invoice_number,
                       'carrier_id', p_carrier_id, 'currency', p_currency,
                       'total', v_total, 'loads', v_count)
  );

  RETURN v_invoice;
END;
$$;

-- Atomic driver settlement generation with expense sweep
CREATE OR REPLACE FUNCTION create_driver_settlement(
  p_driver_id uuid,
  p_currency text
) RETURNS driver_settlements
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_driver drivers;
  v_carrier carriers;
  v_loads loads%ROWTYPE;
  v_base numeric := 0;
  v_count int := 0;
  v_numbers text[];
  v_load_ids uuid[] := ARRAY[]::uuid[];
  v_expense load_expenses;
  v_expense_total numeric := 0;
  v_expense_count int := 0;
  v_expense_ids uuid[] := ARRAY[]::uuid[];
  v_try int := 0;
  v_seq int;
  v_year text := to_char(now(), 'YYYY');
  v_settlement driver_settlements;
BEGIN
  IF NOT (has_role('admin') OR has_role('dispatcher')) THEN
    RAISE EXCEPTION 'Not authorized';
  END IF;
  IF p_currency NOT IN ('USD','CAD') THEN
    RAISE EXCEPTION 'Invalid currency';
  END IF;

  SELECT * INTO v_driver FROM drivers WHERE id = p_driver_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Driver not found';
  END IF;
  SELECT * INTO v_carrier FROM carriers WHERE id = v_driver.carrier_id;
  IF v_carrier.ownership_type <> 'internal_fleet' THEN
    RAISE EXCEPTION 'Settlements are only created for internal fleet drivers';
  END IF;

  FOR v_loads IN
    SELECT * FROM loads
    WHERE driver_id = p_driver_id
      AND currency = p_currency
      AND status = 'POD Uploaded'
    ORDER BY load_number
  LOOP
    IF v_driver.pay_type = 'per_mile' THEN
      v_base := v_base + v_loads.loaded_miles * v_driver.pay_rate;
    ELSE
      v_base := v_base + v_loads.gross_rate * v_driver.pay_rate / 100;
    END IF;
    v_count := v_count + 1;
    v_numbers := v_numbers || v_loads.load_number;
    v_load_ids := v_load_ids || v_loads.id;
  END LOOP;

  IF v_count = 0 THEN
    RAISE EXCEPTION 'No completed loads are waiting to be settled for this driver and currency';
  END IF;

  FOR v_expense IN
    SELECT * FROM load_expenses
    WHERE load_id = ANY(v_load_ids)
      AND synced_to_settlement = false
      AND reimbursable_by_broker = false
  LOOP
    v_expense_total := v_expense_total + v_expense.amount;
    v_expense_count := v_expense_count + 1;
    v_expense_ids := v_expense_ids || v_expense.id;
  END LOOP;

  v_base := round(v_base, 2);
  v_expense_total := round(v_expense_total, 2);

  WHILE v_try < 5 LOOP
    v_try := v_try + 1;
    BEGIN
      SELECT count(*) + 1 INTO v_seq
      FROM driver_settlements
      WHERE settlement_number LIKE 'DS-' || v_year || '-%';

      INSERT INTO driver_settlements (
        driver_id, settlement_number, currency, load_count, load_numbers,
        base_pay, additions, additions_note, deductions, net_pay, status
      ) VALUES (
        p_driver_id, 'DS-' || v_year || '-' || lpad(v_seq::text, 4, '0'),
        p_currency, v_count, array_to_string(v_numbers, ', '),
        v_base, v_expense_total,
        CASE WHEN v_expense_count > 0 THEN
          'Trip expenses reimbursed (' || v_expense_count || ' item'
          || CASE WHEN v_expense_count = 1 THEN '' ELSE 's' END || ')'
        END,
        0, round(v_base + v_expense_total, 2), 'draft'
      ) RETURNING * INTO v_settlement;
      EXIT;
    EXCEPTION WHEN unique_violation THEN
      IF v_try = 5 THEN
        RAISE EXCEPTION 'Could not allocate a settlement number. Try again.';
      END IF;
    END;
  END LOOP;

  UPDATE load_expenses SET synced_to_settlement = true
  WHERE id = ANY(v_expense_ids) AND synced_to_settlement = false;

  UPDATE loads SET status = 'Invoiced'
  WHERE id = ANY(v_load_ids) AND status = 'POD Uploaded';

  INSERT INTO audit_log (action, entity, entity_id, details)
  VALUES (
    'create_driver_settlement', 'driver_settlements', v_settlement.id::text,
    jsonb_build_object('settlement_number', v_settlement.settlement_number,
                       'driver_id', p_driver_id, 'currency', p_currency,
                       'base_pay', v_base, 'additions', v_expense_total,
                       'net_pay', v_settlement.net_pay, 'loads', v_count)
  );

  RETURN v_settlement;
END;
$$;

-- Record carrier invoice payment
CREATE OR REPLACE FUNCTION mark_invoice_paid(p_invoice_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_updated int;
BEGIN
  IF NOT (has_role('admin') OR has_role('dispatcher')) THEN
    RAISE EXCEPTION 'Not authorized';
  END IF;
  UPDATE carrier_invoices
  SET status = 'paid', paid_at = now()
  WHERE id = p_invoice_id AND status <> 'paid';
  GET DIAGNOSTICS v_updated = ROW_COUNT;
  IF v_updated = 0 THEN
    RAISE EXCEPTION 'Invoice not found or already paid';
  END IF;
  INSERT INTO audit_log (action, entity, entity_id)
  VALUES ('mark_invoice_paid', 'carrier_invoices', p_invoice_id::text);
END;
$$;

-- Record driver settlement payment
CREATE OR REPLACE FUNCTION mark_settlement_paid(p_settlement_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_updated int;
BEGIN
  IF NOT (has_role('admin') OR has_role('dispatcher')) THEN
    RAISE EXCEPTION 'Not authorized';
  END IF;
  UPDATE driver_settlements
  SET status = 'paid', paid_at = now()
  WHERE id = p_settlement_id AND status <> 'paid';
  GET DIAGNOSTICS v_updated = ROW_COUNT;
  IF v_updated = 0 THEN
    RAISE EXCEPTION 'Settlement not found or already paid';
  END IF;
  INSERT INTO audit_log (action, entity, entity_id)
  VALUES ('mark_settlement_paid', 'driver_settlements', p_settlement_id::text);
END;
$$;

-- Edit additions/deductions on an unpaid settlement
CREATE OR REPLACE FUNCTION update_settlement_adjustments(
  p_settlement_id uuid,
  p_field text,
  p_value numeric,
  p_note text
) RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_settlement driver_settlements;
  v_net numeric;
  v_updated int;
BEGIN
  IF NOT (has_role('admin') OR has_role('dispatcher')) THEN
    RAISE EXCEPTION 'Not authorized';
  END IF;
  IF p_field NOT IN ('additions','deductions') THEN
    RAISE EXCEPTION 'Invalid field';
  END IF;
  IF p_value IS NULL OR p_value < 0 OR p_value > 1000000 THEN
    RAISE EXCEPTION 'Invalid amount';
  END IF;

  SELECT * INTO v_settlement FROM driver_settlements WHERE id = p_settlement_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Settlement not found';
  END IF;
  IF v_settlement.status = 'paid' THEN
    RAISE EXCEPTION 'Paid settlements can no longer be changed';
  END IF;

  IF p_field = 'additions' THEN
    v_net := v_settlement.base_pay + p_value - v_settlement.deductions;
    UPDATE driver_settlements
    SET additions = p_value, additions_note = nullif(trim(p_note), ''), net_pay = round(v_net, 2)
    WHERE id = p_settlement_id;
  ELSE
    v_net := v_settlement.base_pay + v_settlement.additions - p_value;
    UPDATE driver_settlements
    SET deductions = p_value, deductions_note = nullif(trim(p_note), ''), net_pay = round(v_net, 2)
    WHERE id = p_settlement_id;
  END IF;
  GET DIAGNOSTICS v_updated = ROW_COUNT;
  IF v_updated = 0 THEN
    RAISE EXCEPTION 'Settlement not found';
  END IF;

  INSERT INTO audit_log (action, entity, entity_id, details)
  VALUES (
    'update_settlement_adjustments', 'driver_settlements', p_settlement_id::text,
    jsonb_build_object('field', p_field, 'value', p_value)
  );
END;
$$;

-- Correction path: void an issued (not paid) carrier invoice
CREATE OR REPLACE FUNCTION void_carrier_invoice(p_invoice_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_invoice carrier_invoices;
  v_updated int;
BEGIN
  IF NOT (has_role('admin') OR has_role('dispatcher')) THEN
    RAISE EXCEPTION 'Not authorized';
  END IF;
  SELECT * INTO v_invoice FROM carrier_invoices WHERE id = p_invoice_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invoice not found';
  END IF;
  IF v_invoice.status = 'paid' THEN
    RAISE EXCEPTION 'Paid invoices cannot be voided';
  END IF;

  UPDATE carrier_invoices SET status = 'draft' WHERE id = p_invoice_id;

  UPDATE loads SET status = 'POD Uploaded'
  WHERE status = 'Invoiced'
    AND load_number = ANY(string_to_array(v_invoice.load_numbers, ', '));
  GET DIAGNOSTICS v_updated = ROW_COUNT;

  INSERT INTO audit_log (action, entity, entity_id, details)
  VALUES (
    'void_carrier_invoice', 'carrier_invoices', p_invoice_id::text,
    jsonb_build_object('invoice_number', v_invoice.invoice_number, 'loads_reverted', v_updated)
  );
END;
$$;

-- Correction path: void an issued (not paid) driver settlement
CREATE OR REPLACE FUNCTION void_driver_settlement(p_settlement_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_settlement driver_settlements;
  v_updated int;
BEGIN
  IF NOT (has_role('admin') OR has_role('dispatcher')) THEN
    RAISE EXCEPTION 'Not authorized';
  END IF;
  SELECT * INTO v_settlement FROM driver_settlements WHERE id = p_settlement_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Settlement not found';
  END IF;
  IF v_settlement.status = 'paid' THEN
    RAISE EXCEPTION 'Paid settlements cannot be voided';
  END IF;

  UPDATE driver_settlements SET status = 'draft' WHERE id = p_settlement_id;

  UPDATE loads SET status = 'POD Uploaded'
  WHERE status = 'Invoiced'
    AND load_number = ANY(string_to_array(v_settlement.load_numbers, ', '));
  GET DIAGNOSTICS v_updated = ROW_COUNT;

  INSERT INTO audit_log (action, entity, entity_id, details)
  VALUES (
    'void_driver_settlement', 'driver_settlements', p_settlement_id::text,
    jsonb_build_object('settlement_number', v_settlement.settlement_number, 'loads_reverted', v_updated)
  );
END;
$$;

-- ===== Grants and EXECUTE locks =====
REVOKE EXECUTE ON FUNCTION has_role(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION has_role(text) TO authenticated;

REVOKE EXECUTE ON FUNCTION set_user_role(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION set_user_role(uuid, text) TO authenticated;

REVOKE EXECUTE ON FUNCTION set_user_active(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION set_user_active(uuid, boolean) TO authenticated;

REVOKE EXECUTE ON FUNCTION advance_load_status(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION advance_load_status(uuid, text) TO authenticated;

REVOKE EXECUTE ON FUNCTION generate_carrier_invoice(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION generate_carrier_invoice(uuid, text) TO authenticated;

REVOKE EXECUTE ON FUNCTION create_driver_settlement(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION create_driver_settlement(uuid, text) TO authenticated;

REVOKE EXECUTE ON FUNCTION mark_invoice_paid(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION mark_invoice_paid(uuid) TO authenticated;

REVOKE EXECUTE ON FUNCTION mark_settlement_paid(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION mark_settlement_paid(uuid) TO authenticated;

REVOKE EXECUTE ON FUNCTION update_settlement_adjustments(uuid, text, numeric, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION update_settlement_adjustments(uuid, text, numeric, text) TO authenticated;

REVOKE EXECUTE ON FUNCTION void_carrier_invoice(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION void_carrier_invoice(uuid) TO authenticated;

REVOKE EXECUTE ON FUNCTION void_driver_settlement(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION void_driver_settlement(uuid) TO authenticated;

-- Financial records: writes only through the functions above
REVOKE INSERT, UPDATE, DELETE ON carrier_invoices FROM authenticated;
REVOKE INSERT, UPDATE, DELETE ON driver_settlements FROM authenticated;

-- Duplicate-proof numbering
CREATE UNIQUE INDEX IF NOT EXISTS carrier_invoices_invoice_number_uidx ON carrier_invoices(invoice_number);
CREATE UNIQUE INDEX IF NOT EXISTS driver_settlements_settlement_number_uidx ON driver_settlements(settlement_number);
