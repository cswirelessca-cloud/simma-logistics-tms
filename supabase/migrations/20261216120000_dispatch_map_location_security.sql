CREATE OR REPLACE FUNCTION get_latest_driver_positions(p_driver_ids uuid[])
RETURNS TABLE (
  id bigint,
  driver_id uuid,
  load_id uuid,
  latitude double precision,
  longitude double precision,
  recorded_at timestamptz,
  accuracy_meters double precision
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  SELECT DISTINCT ON (position.driver_id)
    position.id,
    position.driver_id,
    position.load_id,
    position.latitude,
    position.longitude,
    position.recorded_at,
    position.accuracy_meters
  FROM gps_positions AS position
  WHERE position.driver_id = ANY(COALESCE(p_driver_ids, ARRAY[]::uuid[]))
  ORDER BY position.driver_id, position.recorded_at DESC, position.id DESC;
$$;

REVOKE ALL ON FUNCTION get_latest_driver_positions(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION get_latest_driver_positions(uuid[]) TO authenticated;

DROP POLICY IF EXISTS "Drivers can submit own gps positions" ON gps_positions;
CREATE POLICY "Drivers can submit own gps positions" ON gps_positions
  FOR INSERT TO authenticated
  WITH CHECK (
    EXISTS (
      SELECT 1
      FROM drivers AS driver
      JOIN loads AS load ON load.driver_id = driver.id
      WHERE driver.id = gps_positions.driver_id
        AND driver.user_id = auth.uid()
        AND load.id = gps_positions.load_id
        AND load.status IN (
          'At Pickup',
          'In Transit',
          'At Pre-Border Stop',
          'At Border',
          'Crossed Border'
        )
    )
  );

CREATE OR REPLACE FUNCTION purge_old_gps_positions(p_retention_days integer DEFAULT 90)
RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  deleted_count bigint;
BEGIN
  IF p_retention_days IS NULL OR p_retention_days < 30 OR p_retention_days > 365 THEN
    RAISE EXCEPTION 'GPS retention must be between 30 and 365 days';
  END IF;

  DELETE FROM gps_positions
  WHERE recorded_at < now() - make_interval(days => p_retention_days);
  GET DIAGNOSTICS deleted_count = ROW_COUNT;
  RETURN deleted_count;
END;
$$;

REVOKE ALL ON FUNCTION purge_old_gps_positions(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION purge_old_gps_positions(integer) TO service_role;
