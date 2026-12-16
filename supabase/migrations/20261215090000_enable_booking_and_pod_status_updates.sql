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
