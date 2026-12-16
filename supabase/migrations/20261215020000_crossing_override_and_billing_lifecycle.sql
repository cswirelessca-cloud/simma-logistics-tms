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
      IF OLD.status <> 'POD Uploaded'
         OR NEW.status <> 'Invoiced'
         OR NOT (has_role('admin') OR has_role('dispatcher')) THEN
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

CREATE OR REPLACE FUNCTION approve_load_expense_for_billing(
  p_expense_id uuid,
  p_approved boolean
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_load_id uuid;
  v_expense_type text;
  v_receipt_path text;
BEGIN
  IF NOT (has_role('admin') OR has_role('dispatcher')) THEN
    RAISE EXCEPTION 'Not authorized';
  END IF;
  SELECT load_id, expense_type, receipt_path
  INTO v_load_id, v_expense_type, v_receipt_path
  FROM load_expenses
  WHERE id = p_expense_id AND expense_type IN ('Detention','Lumper');
  IF NOT FOUND THEN RAISE EXCEPTION 'Detention/lumper expense not found'; END IF;
  IF p_approved AND NULLIF(btrim(v_receipt_path), '') IS NULL THEN
    RAISE EXCEPTION 'A receipt is required before approving this expense for billing';
  END IF;

  UPDATE load_expenses
  SET approved_for_billing = p_approved,
      approved_by = CASE WHEN p_approved THEN auth.uid() ELSE NULL END,
      approved_at = CASE WHEN p_approved THEN now() ELSE NULL END
  WHERE id = p_expense_id;
  INSERT INTO audit_log(action, entity, entity_id, details)
  VALUES (
    CASE WHEN p_approved THEN 'load_expense_approved_for_billing' ELSE 'load_expense_billing_approval_revoked' END,
    'load_expense',
    p_expense_id::text,
    jsonb_build_object('load_id', v_load_id, 'expense_type', v_expense_type)
  );
END;
$$;

CREATE OR REPLACE FUNCTION admin_override_load_crossing(
  p_load_id uuid,
  p_new_status text,
  p_reason text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_current_status text;
  v_corridor text;
  v_barcode_number text;
  v_clearances text[];
BEGIN
  IF NOT has_role('admin') THEN RAISE EXCEPTION 'Only an admin can override the clearance gate'; END IF;
  IF NULLIF(btrim(p_reason), '') IS NULL OR length(btrim(p_reason)) < 10 THEN
    RAISE EXCEPTION 'An override reason of at least 10 characters is required';
  END IF;

  SELECT status, corridor, pars_paps_number
  INTO v_current_status, v_corridor, v_barcode_number
  FROM loads
  WHERE id = p_load_id
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Load not found'; END IF;
  IF v_corridor NOT IN ('CA -> US','US -> CA') THEN RAISE EXCEPTION 'Clearance override applies only to cross-border loads'; END IF;

  SELECT array_agg(status ORDER BY clearance_type)
  INTO v_clearances
  FROM load_clearances
  WHERE load_id = p_load_id AND clearance_type IN ('customs_entry','emanifest');
  IF cardinality(v_clearances) = 2 AND v_clearances <@ ARRAY['accepted']::text[] THEN
    RAISE EXCEPTION 'Both clearances are accepted; use normal status progression';
  END IF;

  IF p_new_status = 'At Border' THEN
    IF v_current_status <> 'At Pre-Border Stop' THEN
      RAISE EXCEPTION 'Load must be at the pre-border stop before this override';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM load_stops WHERE load_id = p_load_id AND stop_type = 'Pre-Border Staging')
      OR NOT EXISTS (SELECT 1 FROM documents WHERE load_id = p_load_id AND doc_type = 'Rate Confirmation' AND verified)
      OR NOT EXISTS (SELECT 1 FROM documents WHERE load_id = p_load_id AND doc_type = 'BOL' AND verified)
      OR NOT EXISTS (SELECT 1 FROM documents WHERE load_id = p_load_id AND doc_type = 'Commercial Invoice' AND verified)
      OR NOT EXISTS (SELECT 1 FROM documents WHERE load_id = p_load_id AND doc_type = 'PARS/PAPS Barcode Photo' AND verified)
      OR NULLIF(btrim(v_barcode_number), '') IS NULL
    THEN
      RAISE EXCEPTION 'Required border documents and PARS/PAPS number must be verified before an override';
    END IF;
  ELSIF p_new_status = 'Crossed Border' THEN
    IF v_current_status <> 'At Border' THEN
      RAISE EXCEPTION 'Load must be at the border before recording an override crossing';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM load_stops WHERE load_id = p_load_id AND stop_type = 'Border Crossing')
      OR NOT EXISTS (SELECT 1 FROM documents WHERE load_id = p_load_id AND doc_type = 'Rate Confirmation' AND verified)
      OR NOT EXISTS (SELECT 1 FROM documents WHERE load_id = p_load_id AND doc_type = 'BOL' AND verified)
      OR NOT EXISTS (SELECT 1 FROM documents WHERE load_id = p_load_id AND doc_type = 'Commercial Invoice' AND verified)
      OR NOT EXISTS (SELECT 1 FROM documents WHERE load_id = p_load_id AND doc_type = 'PARS/PAPS Barcode Photo' AND verified)
      OR NULLIF(btrim(v_barcode_number), '') IS NULL
    THEN
      RAISE EXCEPTION 'Required border documents and PARS/PAPS number must be verified before an override';
    END IF;
  ELSE
    RAISE EXCEPTION 'Override target must be At Border or Crossed Border';
  END IF;

  PERFORM set_config('app.allow_load_status_advance', 'true', true);
  UPDATE loads
  SET status = p_new_status,
      border_crossed_at = CASE WHEN p_new_status = 'Crossed Border' THEN now() ELSE border_crossed_at END
  WHERE id = p_load_id;

  INSERT INTO audit_log(action, entity, entity_id, details)
  VALUES (
    'cross_border_clearance_gate_overridden',
    'load',
    p_load_id::text,
    jsonb_build_object(
      'from_status', v_current_status,
      'to_status', p_new_status,
      'reason', btrim(p_reason),
      'clearances', COALESCE(v_clearances, ARRAY[]::text[])
    )
  );
END;
$$;
REVOKE EXECUTE ON FUNCTION admin_override_load_crossing(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION admin_override_load_crossing(uuid, text, text) TO authenticated;
