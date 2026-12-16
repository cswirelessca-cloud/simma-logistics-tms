CREATE OR REPLACE FUNCTION enforce_load_lifecycle()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_order text[] := ARRAY[
    'Quoted','Booked','At Pickup','In Transit','At Pre-Border Stop','At Border',
    'Crossed Border','Delivered','POD Uploaded','Invoiced'
  ];
  v_old_order integer;
  v_new_order integer;
BEGIN
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    IF OLD.status IN ('POD Uploaded','Invoiced') THEN
      IF NOT (
        (OLD.status = 'POD Uploaded' AND NEW.status = 'Invoiced')
        OR (OLD.status = 'Invoiced' AND NEW.status = 'POD Uploaded')
      ) OR NOT (has_role('admin') OR has_role('dispatcher')) THEN
        RAISE EXCEPTION 'This load is finalized and can no longer be changed';
      END IF;
    ELSE
      v_old_order := array_position(v_order, OLD.status);
      v_new_order := array_position(v_order, NEW.status);
      IF v_old_order IS NULL OR v_new_order IS NULL THEN
        RAISE EXCEPTION 'Unknown load lifecycle status';
      END IF;
      IF v_new_order < v_old_order AND NOT has_role('admin') THEN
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

CREATE OR REPLACE FUNCTION void_carrier_invoice(p_invoice_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_invoice carrier_invoices;
  v_updated integer;
BEGIN
  IF NOT (has_role('admin') OR has_role('dispatcher')) THEN
    RAISE EXCEPTION 'Not authorized';
  END IF;
  SELECT * INTO v_invoice FROM carrier_invoices WHERE id = p_invoice_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Invoice not found'; END IF;
  IF v_invoice.status = 'paid' THEN RAISE EXCEPTION 'Paid invoices cannot be voided'; END IF;

  UPDATE carrier_invoices SET status = 'draft' WHERE id = p_invoice_id;
  PERFORM set_config('app.allow_load_status_advance', 'true', true);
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

CREATE OR REPLACE FUNCTION void_driver_settlement(p_settlement_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_settlement driver_settlements;
  v_updated integer;
BEGIN
  IF NOT (has_role('admin') OR has_role('dispatcher')) THEN
    RAISE EXCEPTION 'Not authorized';
  END IF;
  SELECT * INTO v_settlement FROM driver_settlements WHERE id = p_settlement_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Settlement not found'; END IF;
  IF v_settlement.status = 'paid' THEN RAISE EXCEPTION 'Paid settlements cannot be voided'; END IF;

  UPDATE driver_settlements SET status = 'draft' WHERE id = p_settlement_id;
  PERFORM set_config('app.allow_load_status_advance', 'true', true);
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
