DO $$
DECLARE
  v_staff_id uuid;
  v_load loads%ROWTYPE;
  v_invoice_id uuid := gen_random_uuid();
  v_paid_invoice_id uuid := gen_random_uuid();
  v_draft_invoice_id uuid := gen_random_uuid();
  v_settlement_id uuid := gen_random_uuid();
  v_expense_id uuid := gen_random_uuid();
  v_old_gps_id bigint;
  v_latest_gps_id bigint;
  v_border_load_id uuid;
  v_quoted_load_id uuid;
  v_status text;
  v_reason text := 'Production smoke test correction';
  v_error text;
BEGIN
  BEGIN
  SELECT id INTO v_staff_id
  FROM user_profiles
  WHERE role IN ('admin', 'dispatcher')
    AND is_active
  ORDER BY CASE role WHEN 'admin' THEN 0 ELSE 1 END
  LIMIT 1;
  IF v_staff_id IS NULL THEN
    RAISE EXCEPTION 'This smoke test requires an active local admin or dispatcher';
  END IF;

  PERFORM set_config('request.jwt.claim.sub', v_staff_id::text, true);
  PERFORM set_config(
    'request.jwt.claims',
    jsonb_build_object('sub', v_staff_id::text, 'role', 'authenticated')::text,
    true
  );

  SELECT * INTO v_load
  FROM loads l
  WHERE l.status = 'POD Uploaded'
    AND l.carrier_id IS NOT NULL
    AND l.driver_id IS NOT NULL
    AND NOT EXISTS (
      SELECT 1
      FROM carrier_invoices i
      WHERE i.status IN ('issued', 'paid')
        AND l.load_number = ANY(regexp_split_to_array(i.load_numbers, ',[[:space:]]*'))
    )
    AND NOT EXISTS (
      SELECT 1
      FROM driver_settlements s
      WHERE s.status IN ('issued', 'paid')
        AND l.load_number = ANY(regexp_split_to_array(s.load_numbers, ',[[:space:]]*'))
    )
  LIMIT 1
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'This smoke test requires one unbilled POD Uploaded load with a driver and carrier';
  END IF;

  PERFORM set_config('app.allow_load_status_advance', 'true', true);
  UPDATE loads SET status = 'Invoiced' WHERE id = v_load.id;

  INSERT INTO carrier_invoices (
    id, carrier_id, invoice_number, currency, total_dispatch_fee,
    load_count, load_numbers, status, created_by
  ) VALUES (
    v_invoice_id, v_load.carrier_id,
    'TEST-CI-' || replace(v_invoice_id::text, '-', ''),
    v_load.currency, 1, 1, v_load.load_number, 'issued', v_staff_id
  );

  PERFORM void_carrier_invoice(v_invoice_id, v_reason);
  SELECT status INTO v_status FROM loads WHERE id = v_load.id;
  IF v_status <> 'POD Uploaded' THEN
    RAISE EXCEPTION 'Voiding a carrier invoice did not restore POD Uploaded status';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM carrier_invoices
    WHERE id = v_invoice_id
      AND status = 'void'
      AND voided_by = v_staff_id
      AND void_reason = v_reason
      AND voided_at IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'Carrier invoice void audit fields were not saved';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM audit_log
    WHERE action = 'void_carrier_invoice'
      AND entity_id = v_invoice_id::text
      AND details ->> 'reason' = v_reason
  ) THEN
    RAISE EXCEPTION 'Carrier invoice void audit event was not written';
  END IF;

  BEGIN
    PERFORM void_carrier_invoice(v_invoice_id, 'too short');
    RAISE EXCEPTION 'Expected invalid void reason to be rejected';
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_error = MESSAGE_TEXT;
    IF v_error = 'Expected invalid void reason to be rejected' THEN RAISE; END IF;
    IF v_error NOT LIKE '%void reason%' THEN RAISE; END IF;
  END;

  INSERT INTO carrier_invoices (
    id, carrier_id, invoice_number, currency, total_dispatch_fee,
    load_count, load_numbers, status, created_by
  ) VALUES (
    v_paid_invoice_id, v_load.carrier_id,
    'TEST-CI-PAID-' || replace(v_paid_invoice_id::text, '-', ''),
    v_load.currency, 1, 1, 'TEST-NON-LOAD', 'paid', v_staff_id
  );
  BEGIN
    PERFORM void_carrier_invoice(v_paid_invoice_id, v_reason);
    RAISE EXCEPTION 'Expected paid invoice void to be rejected';
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_error = MESSAGE_TEXT;
    IF v_error = 'Expected paid invoice void to be rejected' THEN RAISE; END IF;
    IF v_error NOT LIKE '%Paid invoices cannot be voided%' THEN RAISE; END IF;
  END;

  PERFORM set_config('app.allow_load_status_advance', 'true', true);
  UPDATE loads SET status = 'Invoiced' WHERE id = v_load.id;
  INSERT INTO load_expenses (
    id, load_id, expense_type, amount, reimbursable_by_broker,
    synced_to_settlement, created_by
  ) VALUES (
    v_expense_id, v_load.id, 'Fuel', 1, false, true, v_staff_id
  );
  INSERT INTO driver_settlements (
    id, driver_id, settlement_number, currency, load_count, load_numbers,
    base_pay, additions, deductions, net_pay, status, created_by
  ) VALUES (
    v_settlement_id, v_load.driver_id,
    'TEST-DS-' || replace(v_settlement_id::text, '-', ''),
    v_load.currency, 1, v_load.load_number, 1, 0, 0, 1, 'issued', v_staff_id
  );

  INSERT INTO carrier_invoices (
    id, carrier_id, invoice_number, currency, total_dispatch_fee,
    load_count, load_numbers, status, created_by
  ) VALUES (
    v_draft_invoice_id, v_load.carrier_id,
    'TEST-CI-DRAFT-' || replace(v_draft_invoice_id::text, '-', ''),
    v_load.currency, 1, 1, v_load.load_number, 'draft', v_staff_id
  );
  BEGIN
    PERFORM void_driver_settlement(v_settlement_id, v_reason);
    RAISE EXCEPTION 'Expected overlapping active financial record to block void';
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_error = MESSAGE_TEXT;
    IF v_error = 'Expected overlapping active financial record to block void' THEN RAISE; END IF;
    IF v_error NOT LIKE '%another active financial record%' THEN RAISE; END IF;
  END;
  IF NOT EXISTS (
    SELECT 1 FROM driver_settlements WHERE id = v_settlement_id AND status = 'issued'
  ) THEN
    RAISE EXCEPTION 'A blocked void changed the settlement status';
  END IF;
  DELETE FROM carrier_invoices WHERE id = v_draft_invoice_id;

  PERFORM void_driver_settlement(v_settlement_id, v_reason);
  SELECT status INTO v_status FROM loads WHERE id = v_load.id;
  IF v_status <> 'POD Uploaded' THEN
    RAISE EXCEPTION 'Voiding a driver settlement did not restore POD Uploaded status';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM driver_settlements
    WHERE id = v_settlement_id
      AND status = 'void'
      AND voided_by = v_staff_id
      AND void_reason = v_reason
      AND voided_at IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'Driver settlement void audit fields were not saved';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM load_expenses
    WHERE id = v_expense_id AND synced_to_settlement = false
  ) THEN
    RAISE EXCEPTION 'Voiding a driver settlement did not make its expenses eligible for re-settlement';
  END IF;

  INSERT INTO gps_positions (
    driver_id, load_id, latitude, longitude, recorded_at
  ) VALUES (
    v_load.driver_id, v_load.id, 43.7000, -79.4000, now() - interval '2 minutes'
  ) RETURNING id INTO v_old_gps_id;
  INSERT INTO gps_positions (
    driver_id, load_id, latitude, longitude, recorded_at
  ) VALUES (
    v_load.driver_id, v_load.id, 43.7100, -79.4100, now() - interval '1 minute'
  );
  SELECT id INTO v_latest_gps_id
  FROM get_latest_driver_positions(ARRAY[v_load.driver_id]);
  IF v_latest_gps_id IS NULL OR v_latest_gps_id = v_old_gps_id THEN
    RAISE EXCEPTION 'Latest driver position query did not select the newest GPS point';
  END IF;

  BEGIN
    PERFORM purge_old_gps_positions(29);
    RAISE EXCEPTION 'Expected an invalid GPS retention period to be rejected';
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_error = MESSAGE_TEXT;
    IF v_error = 'Expected an invalid GPS retention period to be rejected' THEN RAISE; END IF;
    IF v_error NOT LIKE '%between 30 and 365 days%' THEN RAISE; END IF;
  END;

  SELECT id INTO v_border_load_id
  FROM loads l
  WHERE l.status = 'At Border'
    AND l.corridor IN ('CA -> US', 'US -> CA')
    AND (
      NOT EXISTS (
        SELECT 1 FROM load_clearances c
        WHERE c.load_id = l.id AND c.clearance_type = 'customs_entry' AND c.status = 'accepted'
      )
      OR NOT EXISTS (
        SELECT 1 FROM load_clearances c
        WHERE c.load_id = l.id AND c.clearance_type = 'emanifest' AND c.status = 'accepted'
      )
    )
  LIMIT 1;
  IF v_border_load_id IS NOT NULL THEN
    BEGIN
      PERFORM advance_load_status(v_border_load_id, 'Crossed Border');
      RAISE EXCEPTION 'Expected crossing without both accepted clearances to be rejected';
    EXCEPTION WHEN OTHERS THEN
      GET STACKED DIAGNOSTICS v_error = MESSAGE_TEXT;
      IF v_error = 'Expected crossing without both accepted clearances to be rejected' THEN RAISE; END IF;
      IF v_error NOT LIKE '%Customs entry and eManifest must both be accepted%' THEN RAISE; END IF;
    END;
  END IF;

  SELECT id INTO v_quoted_load_id FROM loads WHERE status = 'Quoted' LIMIT 1;
  IF v_quoted_load_id IS NOT NULL THEN
    PERFORM set_config('app.allow_load_status_advance', 'false', true);
    BEGIN
      UPDATE loads SET status = 'At Pickup' WHERE id = v_quoted_load_id;
      RAISE EXCEPTION 'Expected a direct quoted-to-pickup update to be rejected';
    EXCEPTION WHEN OTHERS THEN
      GET STACKED DIAGNOSTICS v_error = MESSAGE_TEXT;
      IF v_error = 'Expected a direct quoted-to-pickup update to be rejected' THEN RAISE; END IF;
    END;
  END IF;
    RAISE EXCEPTION '__rollback_production_smoke__';
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_error = MESSAGE_TEXT;
    IF v_error <> '__rollback_production_smoke__' THEN RAISE; END IF;
  END;
  RAISE NOTICE 'Production readiness smoke checks passed; all fixture changes were rolled back';
END;
$$;
