CREATE OR REPLACE FUNCTION advance_load_status(
  p_load_id uuid,
  p_new_status text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_driver_id uuid;
  v_corridor text;
  v_current_status text;
BEGIN
  SELECT driver_id, corridor, status
  INTO v_driver_id, v_corridor, v_current_status
  FROM loads
  WHERE id = p_load_id
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Load not found'; END IF;

  IF NOT (has_role('admin') OR has_role('dispatcher')) THEN
    IF NOT EXISTS (
      SELECT 1 FROM drivers
      WHERE id = v_driver_id AND user_id = auth.uid()
    ) THEN
      RAISE EXCEPTION 'Not authorized';
    END IF;
  END IF;

  IF p_new_status = 'At Pickup' THEN
    IF v_current_status NOT IN ('Quoted', 'Booked') THEN
      RAISE EXCEPTION 'Load must be booked before pickup';
    END IF;
  ELSIF p_new_status = 'In Transit' THEN
    IF v_current_status <> 'At Pickup' THEN
      RAISE EXCEPTION 'Load must be at pickup before departure';
    END IF;
    IF v_corridor IN ('CA -> US', 'US -> CA') AND (
      NOT EXISTS (
        SELECT 1 FROM documents
        WHERE load_id = p_load_id AND doc_type = 'BOL' AND verified
      )
      OR NOT EXISTS (
        SELECT 1 FROM documents
        WHERE load_id = p_load_id AND doc_type = 'Commercial Invoice' AND verified
      )
      OR NOT EXISTS (
        SELECT 1 FROM documents
        WHERE load_id = p_load_id AND doc_type = 'PARS/PAPS Barcode Photo' AND verified
      )
    ) THEN
      RAISE EXCEPTION 'Dispatch must verify the BOL, commercial invoice and barcode photo before departure';
    END IF;
  ELSIF p_new_status = 'At Pre-Border Stop' THEN
    IF v_corridor NOT IN ('CA -> US', 'US -> CA')
       OR v_current_status <> 'In Transit'
       OR NOT EXISTS (
         SELECT 1 FROM load_stops
         WHERE load_id = p_load_id AND stop_type = 'Pre-Border Staging'
       ) THEN
      RAISE EXCEPTION 'A pre-border staging stop must be recorded before staging';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM documents
      WHERE load_id = p_load_id AND doc_type = 'Rate Confirmation' AND verified
    )
      OR NOT EXISTS (
        SELECT 1 FROM documents
        WHERE load_id = p_load_id AND doc_type = 'BOL' AND verified
      )
      OR NOT EXISTS (
        SELECT 1 FROM documents
        WHERE load_id = p_load_id AND doc_type = 'Commercial Invoice' AND verified
      )
      OR NOT EXISTS (
        SELECT 1 FROM documents
        WHERE load_id = p_load_id AND doc_type = 'PARS/PAPS Barcode Photo' AND verified
      ) THEN
      RAISE EXCEPTION 'Required border documents must be verified before staging';
    END IF;
  ELSIF p_new_status = 'At Border' THEN
    IF v_corridor NOT IN ('CA -> US', 'US -> CA')
       OR v_current_status <> 'At Pre-Border Stop' THEN
      RAISE EXCEPTION 'The driver must stage before approaching the border';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM load_clearances
      WHERE load_id = p_load_id
        AND clearance_type = 'customs_entry'
        AND status = 'accepted'
    ) OR NOT EXISTS (
      SELECT 1 FROM load_clearances
      WHERE load_id = p_load_id
        AND clearance_type = 'emanifest'
        AND status = 'accepted'
    ) THEN
      RAISE EXCEPTION 'Customs entry and eManifest must both be accepted before leaving staging';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM documents
      WHERE load_id = p_load_id AND doc_type = 'Rate Confirmation' AND verified
    )
      OR NOT EXISTS (
        SELECT 1 FROM documents
        WHERE load_id = p_load_id AND doc_type = 'BOL' AND verified
      )
      OR NOT EXISTS (
        SELECT 1 FROM documents
        WHERE load_id = p_load_id AND doc_type = 'Commercial Invoice' AND verified
      )
      OR NOT EXISTS (
        SELECT 1 FROM documents
        WHERE load_id = p_load_id AND doc_type = 'PARS/PAPS Barcode Photo' AND verified
      ) THEN
      RAISE EXCEPTION 'Required border documents must be verified before approaching the border';
    END IF;
  ELSIF p_new_status = 'Crossed Border' THEN
    IF v_corridor NOT IN ('CA -> US', 'US -> CA')
       OR v_current_status <> 'At Border' THEN
      RAISE EXCEPTION 'Load must be at the border before crossing';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM load_clearances
      WHERE load_id = p_load_id
        AND clearance_type = 'customs_entry'
        AND status = 'accepted'
    ) OR NOT EXISTS (
      SELECT 1 FROM load_clearances
      WHERE load_id = p_load_id
        AND clearance_type = 'emanifest'
        AND status = 'accepted'
    ) THEN
      RAISE EXCEPTION 'Customs entry and eManifest must both be accepted before crossing';
    END IF;
    IF NULLIF((SELECT pars_paps_number FROM loads WHERE id = p_load_id), '') IS NULL
      OR NOT EXISTS (
        SELECT 1 FROM documents
        WHERE load_id = p_load_id AND doc_type = 'Rate Confirmation' AND verified
      )
      OR NOT EXISTS (
        SELECT 1 FROM documents
        WHERE load_id = p_load_id AND doc_type = 'BOL' AND verified
      )
      OR NOT EXISTS (
        SELECT 1 FROM documents
        WHERE load_id = p_load_id AND doc_type = 'Commercial Invoice' AND verified
      )
      OR NOT EXISTS (
        SELECT 1 FROM documents
        WHERE load_id = p_load_id AND doc_type = 'PARS/PAPS Barcode Photo' AND verified
      ) THEN
      RAISE EXCEPTION 'Verified rate confirmation, BOL, commercial invoice, barcode photo and PARS/PAPS number are required';
    END IF;
  ELSIF p_new_status = 'Delivered' THEN
    IF (v_corridor IN ('CA -> US', 'US -> CA') AND v_current_status <> 'Crossed Border')
      OR (v_corridor NOT IN ('CA -> US', 'US -> CA') AND v_current_status <> 'In Transit') THEN
      RAISE EXCEPTION 'Load is not ready for delivery';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM documents
      WHERE load_id = p_load_id AND doc_type = 'Signed POD'
    ) THEN
      RAISE EXCEPTION 'A signed POD is required before delivery can be recorded';
    END IF;
  ELSE
    RAISE EXCEPTION 'Invalid status transition';
  END IF;

  PERFORM set_config('app.allow_load_status_advance', 'true', true);
  UPDATE loads
  SET status = p_new_status,
      border_crossed_at = CASE
        WHEN p_new_status = 'Crossed Border' THEN now()
        ELSE border_crossed_at
      END,
      delivered_at = CASE
        WHEN p_new_status = 'Delivered' THEN now()
        ELSE delivered_at
      END
  WHERE id = p_load_id;
END;
$$;

REVOKE EXECUTE ON FUNCTION advance_load_status(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION advance_load_status(uuid, text) TO authenticated;
