ALTER TABLE loads
  ADD COLUMN IF NOT EXISTS booked_at timestamptz,
  ADD COLUMN IF NOT EXISTS booked_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS broker_accepted_at timestamptz;

DROP TRIGGER IF EXISTS loads_map_delivery_to_pod_uploaded ON loads;

CREATE OR REPLACE FUNCTION enforce_load_lifecycle()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_status_advance_allowed boolean :=
    COALESCE(current_setting('app.allow_load_status_advance', true), 'false') = 'true';
  v_booking_allowed boolean :=
    COALESCE(current_setting('app.allow_load_booking', true), 'false') = 'true';
  v_pod_upload_allowed boolean :=
    COALESCE(current_setting('app.allow_pod_upload_status', true), 'false') = 'true';
BEGIN
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    IF OLD.status = 'Quoted' AND NEW.status = 'Booked' THEN
      IF NOT v_booking_allowed OR NOT (has_role('admin') OR has_role('dispatcher')) THEN
        RAISE EXCEPTION 'Use the authorized booking workflow to book this load';
      END IF;
      IF NOT EXISTS (
        SELECT 1
        FROM documents d
        WHERE d.load_id = OLD.id
          AND d.doc_type = 'Rate Confirmation'
          AND d.verified
          AND NULLIF(btrim(d.file_url), '') IS NOT NULL
          AND d.file_url NOT ILIKE 'http://%'
          AND d.file_url NOT ILIKE 'https://%'
          AND split_part(d.file_url, '/', 1) = OLD.id::text
      ) THEN
        RAISE EXCEPTION 'A verified rate confirmation in private load storage is required before booking';
      END IF;
    ELSIF OLD.status = 'Delivered' AND NEW.status = 'POD Uploaded' THEN
      IF NOT v_pod_upload_allowed OR NOT EXISTS (
        SELECT 1 FROM documents d
        WHERE d.load_id = OLD.id
          AND d.doc_type = 'Signed POD'
          AND d.verified
      ) THEN
        RAISE EXCEPTION 'A verified signed POD is required before POD closeout';
      END IF;
    ELSIF OLD.status = 'POD Uploaded' AND NEW.status = 'Invoiced' THEN
      IF NOT (has_role('admin') OR has_role('dispatcher')) THEN
        RAISE EXCEPTION 'Not authorized to invoice this load';
      END IF;
    ELSIF OLD.status = 'Invoiced' AND NEW.status = 'POD Uploaded' THEN
      IF NOT v_status_advance_allowed OR NOT (has_role('admin') OR has_role('dispatcher')) THEN
        RAISE EXCEPTION 'Use the authorized invoice-void workflow to reopen this load';
      END IF;
    ELSE
      IF NOT v_status_advance_allowed THEN
        RAISE EXCEPTION 'Use the authorized load status workflow';
      END IF;
      IF NOT (
        (OLD.status = 'Booked' AND NEW.status = 'At Pickup')
        OR (OLD.status = 'At Pickup' AND NEW.status = 'In Transit')
        OR (OLD.status = 'In Transit' AND NEW.status IN ('At Pre-Border Stop', 'Delivered'))
        OR (OLD.status = 'At Pre-Border Stop' AND NEW.status = 'At Border')
        OR (OLD.status = 'At Border' AND NEW.status = 'Crossed Border')
        OR (OLD.status = 'Crossed Border' AND NEW.status = 'Delivered')
      ) THEN
        RAISE EXCEPTION 'Invalid load status transition from % to %', OLD.status, NEW.status;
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

CREATE OR REPLACE FUNCTION book_load(
  p_load_id uuid,
  p_broker_accepted boolean
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_load loads%ROWTYPE;
BEGIN
  IF NOT (has_role('admin') OR has_role('dispatcher')) THEN
    RAISE EXCEPTION 'Not authorized';
  END IF;
  IF p_broker_accepted IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Broker acceptance must be confirmed before booking';
  END IF;

  SELECT * INTO v_load
  FROM loads
  WHERE id = p_load_id
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Load not found'; END IF;
  IF v_load.status <> 'Quoted' THEN
    RAISE EXCEPTION 'Only quoted loads can be booked';
  END IF;
  IF NOT EXISTS (
    SELECT 1
    FROM documents d
    WHERE d.load_id = p_load_id
      AND d.doc_type = 'Rate Confirmation'
      AND d.verified
      AND NULLIF(btrim(d.file_url), '') IS NOT NULL
      AND d.file_url NOT ILIKE 'http://%'
      AND d.file_url NOT ILIKE 'https://%'
      AND split_part(d.file_url, '/', 1) = p_load_id::text
  ) THEN
    RAISE EXCEPTION 'Upload and verify the agreed rate confirmation before booking';
  END IF;

  PERFORM set_config('app.allow_load_booking', 'true', true);
  PERFORM set_config('app.allow_load_status_advance', 'true', true);
  UPDATE loads
  SET status = 'Booked',
      booked_at = now(),
      booked_by = auth.uid(),
      broker_accepted_at = now()
  WHERE id = p_load_id;

  INSERT INTO audit_log(action, entity, entity_id, details)
  VALUES (
    'load_booked',
    'load',
    p_load_id::text,
    jsonb_build_object(
      'load_number', v_load.load_number,
      'broker_accepted', true,
      'booked_by', auth.uid()
    )
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION book_load(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION book_load(uuid, boolean) TO authenticated;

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
    IF v_current_status <> 'Booked' THEN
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
      RAISE EXCEPTION 'A signed POD must be uploaded before delivery can be recorded';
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

CREATE OR REPLACE FUNCTION sync_verified_pod_status()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_load_id uuid;
BEGIN
  IF TG_TABLE_NAME = 'documents' THEN
    v_load_id := NEW.load_id;
  ELSE
    v_load_id := NEW.id;
  END IF;

  IF EXISTS (
    SELECT 1 FROM loads l
    JOIN documents d ON d.load_id = l.id
    WHERE l.id = v_load_id
      AND l.status = 'Delivered'
      AND d.doc_type = 'Signed POD'
      AND d.verified
  ) THEN
    PERFORM set_config('app.allow_pod_upload_status', 'true', true);
    PERFORM set_config('app.allow_load_status_advance', 'true', true);
    UPDATE loads
    SET status = 'POD Uploaded'
    WHERE id = v_load_id AND status = 'Delivered';
  END IF;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS documents_sync_verified_pod_status ON documents;
CREATE TRIGGER documents_sync_verified_pod_status
AFTER INSERT OR UPDATE OF verified ON documents
FOR EACH ROW
WHEN (NEW.doc_type = 'Signed POD' AND NEW.verified)
EXECUTE FUNCTION sync_verified_pod_status();

DROP TRIGGER IF EXISTS loads_sync_verified_pod_status ON loads;
CREATE TRIGGER loads_sync_verified_pod_status
AFTER UPDATE OF status ON loads
FOR EACH ROW
WHEN (NEW.status = 'Delivered' AND OLD.status IS DISTINCT FROM NEW.status)
EXECUTE FUNCTION sync_verified_pod_status();

SELECT set_config('app.allow_pod_upload_status', 'true', true);
SELECT set_config('app.allow_load_status_advance', 'true', true);
UPDATE loads l
SET status = 'POD Uploaded'
WHERE l.status = 'Delivered'
  AND EXISTS (
    SELECT 1 FROM documents d
    WHERE d.load_id = l.id
      AND d.doc_type = 'Signed POD'
      AND d.verified
  );

INSERT INTO load_workflow_statuses (code, label, sort_order, active, terminal)
VALUES
  ('At Pre-Border Stop', 'At Pre-Border Stop', 5, true, false),
  ('Crossed Border', 'Crossed Border', 7, true, false)
ON CONFLICT (code) DO UPDATE
SET label = EXCLUDED.label, sort_order = EXCLUDED.sort_order, active = true;

INSERT INTO load_workflow_transitions (from_status, to_status, requires_signature, requires_document)
VALUES
  ('Quoted', 'Booked', false, true),
  ('Booked', 'At Pickup', false, false),
  ('At Pickup', 'In Transit', false, true),
  ('In Transit', 'At Pre-Border Stop', false, true),
  ('At Pre-Border Stop', 'At Border', false, true),
  ('At Border', 'Crossed Border', false, true),
  ('Crossed Border', 'Delivered', true, true),
  ('In Transit', 'Delivered', true, true),
  ('Delivered', 'POD Uploaded', false, true),
  ('POD Uploaded', 'Invoiced', false, false)
ON CONFLICT (from_status, to_status) DO UPDATE
SET requires_signature = EXCLUDED.requires_signature,
    requires_document = EXCLUDED.requires_document,
    active = true;
