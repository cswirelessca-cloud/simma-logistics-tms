CREATE OR REPLACE FUNCTION verify_load_document(
  p_document_id uuid,
  p_verified boolean
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_load_id uuid;
  v_file_url text;
BEGIN
  IF NOT (has_role('admin') OR has_role('dispatcher')) THEN
    RAISE EXCEPTION 'Not authorized';
  END IF;

  SELECT load_id, file_url
  INTO v_load_id, v_file_url
  FROM documents
  WHERE id = p_document_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Document not found'; END IF;

  IF p_verified AND (
    NULLIF(btrim(v_file_url), '') IS NULL
    OR v_file_url ~* '^[a-z][a-z0-9+.-]*:'
    OR left(v_file_url, 2) = '//'
  ) THEN
    RAISE EXCEPTION 'Upload the document to private load storage before verifying it';
  END IF;

  UPDATE documents
  SET verified = p_verified,
      verified_by = CASE WHEN p_verified THEN auth.uid() ELSE NULL END,
      verified_at = CASE WHEN p_verified THEN now() ELSE NULL END
  WHERE id = p_document_id;

  INSERT INTO audit_log(action, entity, entity_id, details)
  VALUES (
    CASE WHEN p_verified THEN 'load_document_verified' ELSE 'load_document_unverified' END,
    'document',
    p_document_id::text,
    jsonb_build_object('load_id', v_load_id)
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION verify_load_document(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION verify_load_document(uuid, boolean) TO authenticated;
