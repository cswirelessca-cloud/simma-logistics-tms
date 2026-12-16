-- Atomic load + stop persistence for dispatch operations.
-- This migration replaces separate load/stop writes in LoadForm with one transaction.

CREATE OR REPLACE FUNCTION save_load_with_stops(
  p_load_id uuid,
  p_load jsonb,
  p_stops jsonb
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_load_id uuid;
  v_stop jsonb;
  v_stop_id_text text;
  v_stop_id uuid;
  v_keep_ids uuid[] := ARRAY[]::uuid[];
  v_pickups integer;
  v_deliveries integer;
  v_gross numeric;
  v_miles numeric;
BEGIN
  IF NOT (has_role('admin') OR has_role('dispatcher')) THEN
    RAISE EXCEPTION 'Not authorized';
  END IF;

  IF p_load IS NULL
     OR NULLIF(btrim(p_load->>'load_number'), '') IS NULL
     OR NULLIF(p_load->>'carrier_id', '') IS NULL
     OR p_stops IS NULL
     OR jsonb_typeof(p_stops) <> 'array' THEN
    RAISE EXCEPTION 'Load number, carrier, and stops are required';
  END IF;

  BEGIN
    v_gross := (p_load->>'gross_rate')::numeric;
    v_miles := (p_load->>'loaded_miles')::numeric;
  EXCEPTION WHEN others THEN
    RAISE EXCEPTION 'Gross rate and loaded miles must be valid numbers';
  END;

  IF v_gross < 0 OR v_miles < 0 THEN
    RAISE EXCEPTION 'Gross rate and loaded miles cannot be negative';
  END IF;

  SELECT count(*)
  INTO v_pickups
  FROM jsonb_array_elements(p_stops) stop
  WHERE stop->>'stop_type' = 'Pickup';

  SELECT count(*)
  INTO v_deliveries
  FROM jsonb_array_elements(p_stops) stop
  WHERE stop->>'stop_type' = 'Delivery';

  IF v_pickups < 1 OR v_deliveries < 1 THEN
    RAISE EXCEPTION 'At least one pickup and one delivery stop are required';
  END IF;

  IF p_load_id IS NULL THEN
    INSERT INTO loads (
      load_number,
      carrier_id,
      truck_id,
      driver_id,
      broker_name,
      broker_mc,
      broker_contact_email,
      broker_contact_phone,
      corridor,
      currency,
      gross_rate,
      loaded_miles,
      estimated_distance_miles,
      estimated_duration_minutes,
      eta_at,
      pars_paps_number,
      customs_cleared,
      status
    ) VALUES (
      btrim(p_load->>'load_number'),
      (p_load->>'carrier_id')::uuid,
      NULLIF(p_load->>'truck_id', '')::uuid,
      NULLIF(p_load->>'driver_id', '')::uuid,
      NULLIF(btrim(p_load->>'broker_name'), ''),
      NULLIF(btrim(p_load->>'broker_mc'), ''),
      NULLIF(btrim(p_load->>'broker_contact_email'), ''),
      NULLIF(btrim(p_load->>'broker_contact_phone'), ''),
      p_load->>'corridor',
      COALESCE(p_load->>'currency', 'USD'),
      v_gross,
      v_miles,
      NULLIF(p_load->>'estimated_distance_miles', '')::numeric,
      NULLIF(p_load->>'estimated_duration_minutes', '')::integer,
      NULLIF(p_load->>'eta_at', '')::timestamptz,
      NULLIF(btrim(p_load->>'pars_paps_number'), ''),
      COALESCE((p_load->>'customs_cleared')::boolean, false),
      'Quoted'
    )
    RETURNING id INTO v_load_id;
  ELSE
    IF NOT EXISTS (SELECT 1 FROM loads WHERE id = p_load_id) THEN
      RAISE EXCEPTION 'Load not found';
    END IF;

    UPDATE loads
    SET
      load_number = btrim(p_load->>'load_number'),
      carrier_id = (p_load->>'carrier_id')::uuid,
      truck_id = NULLIF(p_load->>'truck_id', '')::uuid,
      driver_id = NULLIF(p_load->>'driver_id', '')::uuid,
      broker_name = NULLIF(btrim(p_load->>'broker_name'), ''),
      broker_mc = NULLIF(btrim(p_load->>'broker_mc'), ''),
      broker_contact_email = NULLIF(btrim(p_load->>'broker_contact_email'), ''),
      broker_contact_phone = NULLIF(btrim(p_load->>'broker_contact_phone'), ''),
      corridor = p_load->>'corridor',
      currency = COALESCE(p_load->>'currency', 'USD'),
      gross_rate = v_gross,
      loaded_miles = v_miles,
      estimated_distance_miles = NULLIF(p_load->>'estimated_distance_miles', '')::numeric,
      estimated_duration_minutes = NULLIF(p_load->>'estimated_duration_minutes', '')::integer,
      eta_at = NULLIF(p_load->>'eta_at', '')::timestamptz,
      pars_paps_number = NULLIF(btrim(p_load->>'pars_paps_number'), ''),
      customs_cleared = COALESCE((p_load->>'customs_cleared')::boolean, false)
    WHERE id = p_load_id;

    v_load_id := p_load_id;
  END IF;

  FOR v_stop IN SELECT * FROM jsonb_array_elements(p_stops)
  LOOP
    v_stop_id_text := NULLIF(btrim(COALESCE(v_stop->>'id', '')), '');

    IF v_stop_id_text IS NOT NULL THEN
      v_stop_id := v_stop_id_text::uuid;

      IF NOT EXISTS (
        SELECT 1 FROM load_stops
        WHERE id = v_stop_id AND load_id = v_load_id
      ) THEN
        v_stop_id := NULL;
      ELSE
        v_keep_ids := array_append(v_keep_ids, v_stop_id);
        UPDATE load_stops
        SET
          stop_sequence = (v_stop->>'stop_sequence')::integer,
          stop_type = v_stop->>'stop_type',
          facility_name = NULLIF(btrim(COALESCE(v_stop->>'facility_name', '')), ''),
          city = NULLIF(btrim(COALESCE(v_stop->>'city', '')), ''),
          state_province = NULLIF(btrim(COALESCE(v_stop->>'state_province', '')), ''),
          latitude = NULLIF(v_stop->>'latitude', '')::double precision,
          longitude = NULLIF(v_stop->>'longitude', '')::double precision
        WHERE id = v_stop_id AND load_id = v_load_id;

        IF NULLIF(v_stop->>'appointment_time', '') IS NOT NULL THEN
          UPDATE load_stops
          SET appointment_time = (v_stop->>'appointment_time')::timestamptz
          WHERE id = v_stop_id AND load_id = v_load_id;
        ELSE
          UPDATE load_stops
          SET appointment_time = NULL
          WHERE id = v_stop_id AND load_id = v_load_id;
        END IF;
      END IF;
    END IF;

    IF v_stop_id_text IS NULL OR v_stop_id IS NULL THEN
      INSERT INTO load_stops (
        load_id,
        stop_sequence,
        stop_type,
        facility_name,
        city,
        state_province,
        latitude,
        longitude,
        appointment_time
      ) VALUES (
        v_load_id,
        (v_stop->>'stop_sequence')::integer,
        v_stop->>'stop_type',
        NULLIF(btrim(COALESCE(v_stop->>'facility_name', '')), ''),
        NULLIF(btrim(COALESCE(v_stop->>'city', '')), ''),
        NULLIF(btrim(COALESCE(v_stop->>'state_province', '')), ''),
        NULLIF(v_stop->>'latitude', '')::double precision,
        NULLIF(v_stop->>'longitude', '')::double precision,
        NULLIF(v_stop->>'appointment_time', '')::timestamptz
      )
      RETURNING id INTO v_stop_id;

      v_keep_ids := array_append(v_keep_ids, v_stop_id);
    END IF;
  END LOOP;

  DELETE FROM load_stops
  WHERE load_id = v_load_id
    AND NOT (id = ANY(v_keep_ids));

  RETURN v_load_id;
END;
$$;

REVOKE EXECUTE ON FUNCTION save_load_with_stops(uuid, jsonb, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION save_load_with_stops(uuid, jsonb, jsonb) TO authenticated;
