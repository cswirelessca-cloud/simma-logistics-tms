/*
# Driver document uploads: private storage bucket + audit-safe RPCs

1. Storage
- New PRIVATE bucket `load-documents` (50 MB limit, images + PDFs).
- Objects must live in a folder named after the load id (load_id/ prefix).
- Drivers may upload only into folders of loads assigned to them; staff
  (admin/dispatcher) may read/write all load folders.

2. New Functions
- `set_load_stop_actual_time(p_load_id uuid, p_stop_type text)`: SECURITY
  DEFINER. Verifies the caller is the assigned driver (or staff), finds the
  stop of that type on the load, and stamps `actual_arrival_time` with now()
  if not already stamped. Drivers can't write stop times directly (no
  UPDATE grant for them), only through this audited function.
- `advance_load_status(p_load_id uuid, p_new_status text)`: SECURITY DEFINER.
  Verifies the caller is the assigned driver (or staff), validates the status
  is one of the driver-actionable transitions, and updates loads.status.
- `add_load_document(p_load_id uuid, p_doc_type text, p_file_path text)`:
  SECURITY DEFINER. Verifies the caller is the assigned driver (or staff),
  validates doc type, and inserts into documents with verified=false.
  Drivers have no direct INSERT grant on documents; they use this function.
- All three: EXECUTE revoked from PUBLIC/anon, granted to authenticated.

3. Storage policies (on storage.objects)
- Drivers can INSERT into `load-documents/<their assigned load id>/...`
- Staff can SELECT/INSERT/DELETE anywhere in the bucket.
- Drivers can SELECT objects inside their own assigned load folders only.

4. Notes
- No destructive operations. Existing tables unchanged (documents keeps its
  file_url; we store the storage path there).
- The `verified` column stays false until staff verify — drivers cannot
  self-verify.
*/

-- ===== Bucket =====
INSERT INTO storage.buckets (id, name, file_size_limit, allowed_mime_types)
VALUES (
  'load-documents',
  'load-documents',
  52428800,
  ARRAY[
    'image/jpeg','image/png','image/heic','image/webp',
    'application/pdf'
  ]
)
ON CONFLICT (id) DO NOTHING;

-- ===== Driver-facing RPCs =====
CREATE OR REPLACE FUNCTION set_load_stop_actual_time(
  p_load_id uuid,
  p_stop_type text
) RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_driver_id uuid;
BEGIN
  SELECT id INTO v_driver_id FROM drivers WHERE user_id = auth.uid();
  IF v_driver_id IS NULL THEN
    -- Staff path: admins/dispatchers may also stamp times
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

  IF p_stop_type NOT IN ('Pickup','Border Crossing','Delivery') THEN
    RAISE EXCEPTION 'Invalid stop type';
  END IF;

  UPDATE load_stops
  SET actual_arrival_time = now()
  WHERE load_id = p_load_id
    AND stop_type = p_stop_type
    AND actual_arrival_time IS NULL;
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

  UPDATE loads SET status = p_new_status WHERE id = p_load_id;
END;
$$;

CREATE OR REPLACE FUNCTION add_load_document(
  p_load_id uuid,
  p_doc_type text,
  p_file_path text
) RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_driver_id uuid;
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

  IF p_doc_type NOT IN ('BOL','Customs Clearance','Signed POD') THEN
    RAISE EXCEPTION 'Invalid document type';
  END IF;

  INSERT INTO documents (load_id, doc_type, file_url, verified, uploaded_at)
  VALUES (p_load_id, p_doc_type, p_file_path, false, now());
END;
$$;

REVOKE EXECUTE ON FUNCTION set_load_stop_actual_time(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION set_load_stop_actual_time(uuid, text) TO authenticated;

REVOKE EXECUTE ON FUNCTION advance_load_status(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION advance_load_status(uuid, text) TO authenticated;

REVOKE EXECUTE ON FUNCTION add_load_document(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION add_load_document(uuid, text, text) TO authenticated;

-- ===== Storage policies =====
-- Staff: full access to the bucket
DROP POLICY IF EXISTS "Staff can manage load documents" ON storage.objects;
CREATE POLICY "Staff can manage load documents" ON storage.objects
FOR ALL TO authenticated
USING (
  bucket_id = 'load-documents'
  AND (
    has_role('admin')
    OR has_role('dispatcher')
  )
)
WITH CHECK (
  bucket_id = 'load-documents'
  AND (
    has_role('admin')
    OR has_role('dispatcher')
  )
);

-- Drivers: upload into folders of loads assigned to them
DROP POLICY IF EXISTS "Drivers can upload own load docs" ON storage.objects;
CREATE POLICY "Drivers can upload own load docs" ON storage.objects
FOR INSERT TO authenticated
WITH CHECK (
  bucket_id = 'load-documents'
  AND EXISTS (
    SELECT 1 FROM loads
    JOIN drivers ON drivers.id = loads.driver_id
    WHERE drivers.user_id = auth.uid()
      AND loads.id::text = (storage.foldername(name))[1]
  )
);

-- Drivers: read files from their own load folders
DROP POLICY IF EXISTS "Drivers can read own load docs" ON storage.objects;
CREATE POLICY "Drivers can read own load docs" ON storage.objects
FOR SELECT TO authenticated
USING (
  bucket_id = 'load-documents'
  AND EXISTS (
    SELECT 1 FROM loads
    JOIN drivers ON drivers.id = loads.driver_id
    WHERE drivers.user_id = auth.uid()
      AND loads.id::text = (storage.foldername(name))[1]
  )
);
