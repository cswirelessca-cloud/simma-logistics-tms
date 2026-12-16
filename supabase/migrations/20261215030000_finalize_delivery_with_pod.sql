CREATE OR REPLACE FUNCTION map_delivery_to_pod_uploaded()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF NEW.status = 'Delivered' AND OLD.status IS DISTINCT FROM NEW.status THEN
    NEW.status := 'POD Uploaded';
    NEW.delivered_at := COALESCE(NEW.delivered_at, now());
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS loads_map_delivery_to_pod_uploaded ON loads;
CREATE TRIGGER loads_map_delivery_to_pod_uploaded
BEFORE UPDATE OF status ON loads
FOR EACH ROW EXECUTE FUNCTION map_delivery_to_pod_uploaded();

-- Existing completed loads with an attached POD are ready for billing.
SELECT set_config('app.allow_load_status_advance', 'true', true);
UPDATE loads
SET status = 'POD Uploaded'
WHERE status = 'Delivered'
  AND EXISTS (
    SELECT 1 FROM documents
    WHERE documents.load_id = loads.id AND documents.doc_type = 'Signed POD'
  );
