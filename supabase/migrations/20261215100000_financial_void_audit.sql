ALTER TABLE carrier_invoices
  DROP CONSTRAINT IF EXISTS carrier_invoices_status_check,
  ADD CONSTRAINT carrier_invoices_status_check
    CHECK (status IN ('draft', 'issued', 'paid', 'void')),
  ADD COLUMN IF NOT EXISTS voided_at timestamptz,
  ADD COLUMN IF NOT EXISTS voided_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS void_reason text;

ALTER TABLE driver_settlements
  DROP CONSTRAINT IF EXISTS driver_settlements_status_check,
  ADD CONSTRAINT driver_settlements_status_check
    CHECK (status IN ('draft', 'issued', 'paid', 'void')),
  ADD COLUMN IF NOT EXISTS voided_at timestamptz,
  ADD COLUMN IF NOT EXISTS voided_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS void_reason text;

ALTER TABLE notification_jobs
  DROP CONSTRAINT IF EXISTS notification_jobs_status_check,
  ADD CONSTRAINT notification_jobs_status_check
    CHECK (status IN ('pending', 'sending', 'sent', 'failed', 'cancelled')),
  ADD COLUMN IF NOT EXISTS claim_started_at timestamptz;

DROP FUNCTION IF EXISTS void_carrier_invoice(uuid);
DROP FUNCTION IF EXISTS void_driver_settlement(uuid);

CREATE OR REPLACE FUNCTION void_carrier_invoice(
  p_invoice_id uuid,
  p_reason text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_invoice carrier_invoices%ROWTYPE;
  v_updated integer;
  v_reason text := btrim(coalesce(p_reason, ''));
BEGIN
  IF NOT (has_role('admin') OR has_role('dispatcher')) THEN
    RAISE EXCEPTION 'Not authorized';
  END IF;
  IF length(v_reason) < 10 OR length(v_reason) > 500 THEN
    RAISE EXCEPTION 'A void reason between 10 and 500 characters is required';
  END IF;

  SELECT * INTO v_invoice
  FROM carrier_invoices
  WHERE id = p_invoice_id
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Invoice not found'; END IF;
  IF v_invoice.status = 'paid' THEN RAISE EXCEPTION 'Paid invoices cannot be voided'; END IF;
  IF v_invoice.status = 'void' THEN RAISE EXCEPTION 'Invoice is already void'; END IF;

  IF EXISTS (
    SELECT 1
    FROM loads l
    WHERE l.status = 'Invoiced'
      AND l.load_number = ANY(regexp_split_to_array(v_invoice.load_numbers, ',[[:space:]]*'))
      AND (
        EXISTS (
          SELECT 1
          FROM carrier_invoices other_invoice
          WHERE other_invoice.id <> v_invoice.id
            AND other_invoice.status IN ('issued', 'paid')
            AND l.load_number = ANY(regexp_split_to_array(other_invoice.load_numbers, ',[[:space:]]*'))
        )
        OR EXISTS (
          SELECT 1
          FROM driver_settlements other_settlement
          WHERE other_settlement.status IN ('issued', 'paid')
            AND l.load_number = ANY(regexp_split_to_array(other_settlement.load_numbers, ',[[:space:]]*'))
        )
      )
  ) THEN
    RAISE EXCEPTION 'One or more loads are attached to another active financial record';
  END IF;

  UPDATE carrier_invoices
  SET status = 'void',
      voided_at = now(),
      voided_by = auth.uid(),
      void_reason = v_reason
  WHERE id = p_invoice_id;

  PERFORM set_config('app.allow_load_status_advance', 'true', true);
  UPDATE loads
  SET status = 'POD Uploaded'
  WHERE status = 'Invoiced'
    AND load_number = ANY(regexp_split_to_array(v_invoice.load_numbers, ',[[:space:]]*'));
  GET DIAGNOSTICS v_updated = ROW_COUNT;

  INSERT INTO audit_log (action, entity, entity_id, details)
  VALUES (
    'void_carrier_invoice', 'carrier_invoices', p_invoice_id::text,
    jsonb_build_object(
      'invoice_number', v_invoice.invoice_number,
      'loads_reverted', v_updated,
      'reason', v_reason,
      'voided_by', auth.uid()
    )
  );
END;
$$;

CREATE OR REPLACE FUNCTION void_driver_settlement(
  p_settlement_id uuid,
  p_reason text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_settlement driver_settlements%ROWTYPE;
  v_updated integer;
  v_reason text := btrim(coalesce(p_reason, ''));
BEGIN
  IF NOT (has_role('admin') OR has_role('dispatcher')) THEN
    RAISE EXCEPTION 'Not authorized';
  END IF;
  IF length(v_reason) < 10 OR length(v_reason) > 500 THEN
    RAISE EXCEPTION 'A void reason between 10 and 500 characters is required';
  END IF;

  SELECT * INTO v_settlement
  FROM driver_settlements
  WHERE id = p_settlement_id
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Settlement not found'; END IF;
  IF v_settlement.status = 'paid' THEN RAISE EXCEPTION 'Paid settlements cannot be voided'; END IF;
  IF v_settlement.status = 'void' THEN RAISE EXCEPTION 'Settlement is already void'; END IF;

  IF EXISTS (
    SELECT 1
    FROM loads l
    WHERE l.status = 'Invoiced'
      AND l.load_number = ANY(regexp_split_to_array(v_settlement.load_numbers, ',[[:space:]]*'))
      AND (
        EXISTS (
          SELECT 1
          FROM driver_settlements other_settlement
          WHERE other_settlement.id <> v_settlement.id
            AND other_settlement.status IN ('issued', 'paid')
            AND l.load_number = ANY(regexp_split_to_array(other_settlement.load_numbers, ',[[:space:]]*'))
        )
        OR EXISTS (
          SELECT 1
          FROM carrier_invoices other_invoice
          WHERE other_invoice.status IN ('issued', 'paid')
            AND l.load_number = ANY(regexp_split_to_array(other_invoice.load_numbers, ',[[:space:]]*'))
        )
      )
  ) THEN
    RAISE EXCEPTION 'One or more loads are attached to another active financial record';
  END IF;

  UPDATE driver_settlements
  SET status = 'void',
      voided_at = now(),
      voided_by = auth.uid(),
      void_reason = v_reason
  WHERE id = p_settlement_id;

  PERFORM set_config('app.allow_load_status_advance', 'true', true);
  UPDATE loads
  SET status = 'POD Uploaded'
  WHERE status = 'Invoiced'
    AND load_number = ANY(regexp_split_to_array(v_settlement.load_numbers, ',[[:space:]]*'));
  GET DIAGNOSTICS v_updated = ROW_COUNT;

  INSERT INTO audit_log (action, entity, entity_id, details)
  VALUES (
    'void_driver_settlement', 'driver_settlements', p_settlement_id::text,
    jsonb_build_object(
      'settlement_number', v_settlement.settlement_number,
      'loads_reverted', v_updated,
      'reason', v_reason,
      'voided_by', auth.uid()
    )
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION void_carrier_invoice(uuid, text) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION void_driver_settlement(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION void_carrier_invoice(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION void_driver_settlement(uuid, text) TO authenticated;
