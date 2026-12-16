ALTER TABLE load_stops
  ADD COLUMN IF NOT EXISTS latitude double precision,
  ADD COLUMN IF NOT EXISTS longitude double precision,
  ADD COLUMN IF NOT EXISTS projected_arrival_at timestamptz,
  ADD COLUMN IF NOT EXISTS delay_minutes integer;

ALTER TABLE loads
  ADD COLUMN IF NOT EXISTS route_provider text,
  ADD COLUMN IF NOT EXISTS route_version integer NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS delay_reason text;

CREATE TABLE IF NOT EXISTS route_suggestions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  load_id uuid NOT NULL REFERENCES loads(id) ON DELETE CASCADE,
  truck_id uuid REFERENCES trucks(id) ON DELETE SET NULL,
  driver_id uuid REFERENCES drivers(id) ON DELETE SET NULL,
  score integer NOT NULL CHECK (score >= 0),
  reason text NOT NULL,
  status text NOT NULL DEFAULT 'suggested'
    CHECK (status IN ('suggested','accepted','dismissed')),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS route_suggestions_load_idx
  ON route_suggestions(load_id, score DESC, created_at DESC);

ALTER TABLE route_suggestions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Staff can manage route suggestions" ON route_suggestions;
CREATE POLICY "Staff can manage route suggestions" ON route_suggestions
  FOR ALL TO authenticated
  USING (has_role('admin') OR has_role('dispatcher'))
  WITH CHECK (has_role('admin') OR has_role('dispatcher'));

CREATE OR REPLACE FUNCTION generate_route_suggestions()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_load record;
  v_truck record;
  v_driver record;
  v_count integer := 0;
BEGIN
  IF NOT (has_role('admin') OR has_role('dispatcher')) THEN
    RAISE EXCEPTION 'Not authorized';
  END IF;

  DELETE FROM route_suggestions
  WHERE status = 'suggested';

  FOR v_load IN
    SELECT *
    FROM loads
    WHERE truck_id IS NULL OR driver_id IS NULL
  LOOP
    FOR v_truck IN
      SELECT t.*
      FROM trucks t
      WHERE t.current_status = 'Available'
        AND (v_load.carrier_id IS NULL OR t.carrier_id = v_load.carrier_id)
      LIMIT 10
    LOOP
      FOR v_driver IN
        SELECT d.*
        FROM drivers d
        WHERE d.assigned_truck_id = v_truck.id
          OR d.assigned_truck_id IS NULL
        LIMIT 10
      LOOP
        INSERT INTO route_suggestions (
          load_id,
          truck_id,
          driver_id,
          score,
          reason
        )
        VALUES (
          v_load.id,
          v_truck.id,
          v_driver.id,
          CASE
            WHEN v_driver.assigned_truck_id = v_truck.id THEN 100
            ELSE 75
          END,
          CASE
            WHEN v_driver.assigned_truck_id = v_truck.id
              THEN 'Available truck and currently assigned driver'
            ELSE 'Available truck; driver assignment can be confirmed'
          END
        );
        v_count := v_count + 1;
      END LOOP;
    END LOOP;
  END LOOP;

  RETURN v_count;
END;
$$;

REVOKE EXECUTE ON FUNCTION generate_route_suggestions() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION generate_route_suggestions() TO authenticated;
