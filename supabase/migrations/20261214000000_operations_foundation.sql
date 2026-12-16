-- Fleetbase-inspired operations foundation.

ALTER TABLE loads
  ADD COLUMN IF NOT EXISTS estimated_distance_miles numeric,
  ADD COLUMN IF NOT EXISTS estimated_duration_minutes integer,
  ADD COLUMN IF NOT EXISTS eta_at timestamptz,
  ADD COLUMN IF NOT EXISTS route_geometry jsonb;

CREATE TABLE IF NOT EXISTS operation_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  load_id uuid REFERENCES loads(id) ON DELETE CASCADE,
  driver_id uuid REFERENCES drivers(id) ON DELETE SET NULL,
  event_type text NOT NULL,
  message text NOT NULL,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  actor_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS operation_events_load_idx ON operation_events(load_id, created_at DESC);
CREATE INDEX IF NOT EXISTS operation_events_type_idx ON operation_events(event_type, created_at DESC);

ALTER TABLE operation_events ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Staff can view operation events" ON operation_events;
CREATE POLICY "Staff can view operation events" ON operation_events
  FOR SELECT TO authenticated
  USING (has_role('admin') OR has_role('dispatcher'));

DROP POLICY IF EXISTS "Drivers can view own operation events" ON operation_events;
CREATE POLICY "Drivers can view own operation events" ON operation_events
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM drivers d
      WHERE d.id = operation_events.driver_id AND d.user_id = auth.uid()
    )
  );

CREATE TABLE IF NOT EXISTS notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  recipient_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  title text NOT NULL,
  body text NOT NULL,
  link text,
  is_read boolean NOT NULL DEFAULT false,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS notifications_recipient_idx
  ON notifications(recipient_id, created_at DESC);

ALTER TABLE notifications ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can view own notifications" ON notifications;
CREATE POLICY "Users can view own notifications" ON notifications
  FOR SELECT TO authenticated
  USING (recipient_id = auth.uid());

DROP POLICY IF EXISTS "Users can update own notifications" ON notifications;
CREATE POLICY "Users can update own notifications" ON notifications
  FOR UPDATE TO authenticated
  USING (recipient_id = auth.uid())
  WITH CHECK (recipient_id = auth.uid());

CREATE TABLE IF NOT EXISTS gps_positions (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  driver_id uuid NOT NULL REFERENCES drivers(id) ON DELETE CASCADE,
  load_id uuid REFERENCES loads(id) ON DELETE SET NULL,
  latitude double precision NOT NULL CHECK (latitude >= -90 AND latitude <= 90),
  longitude double precision NOT NULL CHECK (longitude >= -180 AND longitude <= 180),
  accuracy_meters double precision,
  heading double precision,
  speed_meters_per_second double precision,
  recorded_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS gps_positions_driver_idx
  ON gps_positions(driver_id, recorded_at DESC);
CREATE INDEX IF NOT EXISTS gps_positions_load_idx
  ON gps_positions(load_id, recorded_at DESC);

ALTER TABLE gps_positions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Staff can view gps positions" ON gps_positions;
CREATE POLICY "Staff can view gps positions" ON gps_positions
  FOR SELECT TO authenticated
  USING (has_role('admin') OR has_role('dispatcher'));

DROP POLICY IF EXISTS "Drivers can view own gps positions" ON gps_positions;
CREATE POLICY "Drivers can view own gps positions" ON gps_positions
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM drivers d
      WHERE d.id = gps_positions.driver_id AND d.user_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS "Drivers can submit own gps positions" ON gps_positions;
CREATE POLICY "Drivers can submit own gps positions" ON gps_positions
  FOR INSERT TO authenticated
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM drivers d
      WHERE d.id = gps_positions.driver_id AND d.user_id = auth.uid()
    )
  );

CREATE TABLE IF NOT EXISTS geofence_zones (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  latitude double precision NOT NULL,
  longitude double precision NOT NULL,
  radius_meters double precision NOT NULL CHECK (radius_meters > 0),
  zone_type text NOT NULL DEFAULT 'service_area',
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE geofence_zones ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Staff can manage geofence zones" ON geofence_zones;
CREATE POLICY "Staff can manage geofence zones" ON geofence_zones
  FOR ALL TO authenticated
  USING (has_role('admin') OR has_role('dispatcher'))
  WITH CHECK (has_role('admin') OR has_role('dispatcher'));

DROP POLICY IF EXISTS "Drivers can view active geofence zones" ON geofence_zones;
CREATE POLICY "Drivers can view active geofence zones" ON geofence_zones
  FOR SELECT TO authenticated
  USING (active = true);

CREATE TABLE IF NOT EXISTS geofence_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  zone_id uuid NOT NULL REFERENCES geofence_zones(id) ON DELETE CASCADE,
  driver_id uuid NOT NULL REFERENCES drivers(id) ON DELETE CASCADE,
  load_id uuid REFERENCES loads(id) ON DELETE SET NULL,
  event_type text NOT NULL CHECK (event_type IN ('entered','exited')),
  recorded_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE geofence_events ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Staff can view geofence events" ON geofence_events;
CREATE POLICY "Staff can view geofence events" ON geofence_events
  FOR SELECT TO authenticated
  USING (has_role('admin') OR has_role('dispatcher'));

DROP POLICY IF EXISTS "Drivers can submit own geofence events" ON geofence_events;
CREATE POLICY "Drivers can submit own geofence events" ON geofence_events
  FOR INSERT TO authenticated
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM drivers d
      WHERE d.id = geofence_events.driver_id AND d.user_id = auth.uid()
    )
  );

CREATE OR REPLACE FUNCTION record_operation_event(
  p_load_id uuid,
  p_event_type text,
  p_message text,
  p_metadata jsonb DEFAULT '{}'::jsonb
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_id uuid;
  v_driver_id uuid;
BEGIN
  IF NOT (has_role('admin') OR has_role('dispatcher') OR has_role('driver')) THEN
    RAISE EXCEPTION 'Not authorized';
  END IF;

  SELECT driver_id INTO v_driver_id
  FROM loads
  WHERE id = p_load_id;

  IF p_load_id IS NOT NULL AND v_driver_id IS NULL AND p_event_type LIKE 'driver.%' THEN
    RAISE EXCEPTION 'Load is not assigned to a driver';
  END IF;

  INSERT INTO operation_events (
    load_id,
    driver_id,
    event_type,
    message,
    metadata,
    actor_id
  )
  VALUES (
    p_load_id,
    v_driver_id,
    p_event_type,
    p_message,
    COALESCE(p_metadata, '{}'::jsonb),
    auth.uid()
  )
  RETURNING id INTO v_id;

  RETURN v_id;
END;
$$;

REVOKE EXECUTE ON FUNCTION record_operation_event(uuid, text, text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION record_operation_event(uuid, text, text, jsonb) TO authenticated;

CREATE OR REPLACE FUNCTION create_load_notification(
  p_recipient_id uuid,
  p_title text,
  p_body text,
  p_link text DEFAULT NULL,
  p_metadata jsonb DEFAULT '{}'::jsonb
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_id uuid;
BEGIN
  IF NOT (has_role('admin') OR has_role('dispatcher')) THEN
    RAISE EXCEPTION 'Not authorized';
  END IF;

  INSERT INTO notifications (
    recipient_id,
    title,
    body,
    link,
    metadata
  )
  VALUES (
    p_recipient_id,
    p_title,
    p_body,
    p_link,
    COALESCE(p_metadata, '{}'::jsonb)
  )
  RETURNING id INTO v_id;

  RETURN v_id;
END;
$$;

REVOKE EXECUTE ON FUNCTION create_load_notification(uuid, text, text, text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION create_load_notification(uuid, text, text, text, jsonb) TO authenticated;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM pg_publication
    WHERE pubname = 'supabase_realtime'
  ) THEN
    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'loads'
    ) THEN
      ALTER PUBLICATION supabase_realtime ADD TABLE loads;
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'load_stops'
    ) THEN
      ALTER PUBLICATION supabase_realtime ADD TABLE load_stops;
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'documents'
    ) THEN
      ALTER PUBLICATION supabase_realtime ADD TABLE documents;
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'operation_events'
    ) THEN
      ALTER PUBLICATION supabase_realtime ADD TABLE operation_events;
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'notifications'
    ) THEN
      ALTER PUBLICATION supabase_realtime ADD TABLE notifications;
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'gps_positions'
    ) THEN
      ALTER PUBLICATION supabase_realtime ADD TABLE gps_positions;
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'geofence_events'
    ) THEN
      ALTER PUBLICATION supabase_realtime ADD TABLE geofence_events;
    END IF;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION notify_load_changes()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_recipient uuid;
  v_event_type text;
  v_message text;
BEGIN
  IF TG_OP = 'UPDATE'
     AND NEW.status IS NOT DISTINCT FROM OLD.status
     AND NEW.driver_id IS NOT DISTINCT FROM OLD.driver_id THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    v_event_type := 'load.created';
    v_message := 'Load ' || NEW.load_number || ' was created';
  ELSE
    IF NEW.status IS DISTINCT FROM OLD.status THEN
      v_event_type := 'load.status_changed';
      v_message := 'Load ' || NEW.load_number || ' changed to ' || NEW.status;
    ELSE
      v_event_type := 'load.assigned';
      v_message := 'Load ' || NEW.load_number || ' was assigned to you';
    END IF;
  END IF;

  INSERT INTO operation_events (
    load_id,
    driver_id,
    event_type,
    message,
    metadata,
    actor_id
  )
  VALUES (
    NEW.id,
    NEW.driver_id,
    v_event_type,
    v_message,
    jsonb_build_object(
      'load_number', NEW.load_number,
      'status', NEW.status,
      'old_status', CASE WHEN TG_OP = 'UPDATE' THEN OLD.status ELSE NULL END
    ),
    auth.uid()
  );

  IF NEW.driver_id IS NOT NULL THEN
    SELECT d.user_id INTO v_recipient
    FROM drivers d
    WHERE d.id = NEW.driver_id;

    IF v_recipient IS NOT NULL THEN
      INSERT INTO notifications (
        recipient_id,
        title,
        body,
        link,
        metadata
      )
      VALUES (
        v_recipient,
        CASE WHEN v_event_type = 'load.status_changed' THEN 'Load status updated' ELSE 'Load assigned' END,
        v_message,
        '/dispatch',
        jsonb_build_object('load_id', NEW.id, 'event_type', v_event_type)
      );
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS loads_notify_changes ON loads;
CREATE TRIGGER loads_notify_changes
AFTER INSERT OR UPDATE OF status, driver_id ON loads
FOR EACH ROW
EXECUTE FUNCTION notify_load_changes();
