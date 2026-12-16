-- Secure admin-managed links between login accounts and driver records.

CREATE UNIQUE INDEX IF NOT EXISTS drivers_user_id_unique
ON drivers(user_id)
WHERE user_id IS NOT NULL;

CREATE OR REPLACE FUNCTION link_driver_account(p_user uuid, p_driver uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_role text;
BEGIN
  IF NOT has_role('admin') THEN
    RAISE EXCEPTION 'Not authorized';
  END IF;

  SELECT role INTO v_role
  FROM user_profiles
  WHERE id = p_user;

  IF v_role IS NULL THEN
    RAISE EXCEPTION 'Account not found';
  END IF;
  IF v_role <> 'driver' THEN
    RAISE EXCEPTION 'Only driver accounts can be linked to driver records';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM drivers WHERE id = p_driver) THEN
    RAISE EXCEPTION 'Driver record not found';
  END IF;
  IF EXISTS (
    SELECT 1 FROM drivers
    WHERE user_id = p_user AND id <> p_driver
  ) THEN
    RAISE EXCEPTION 'This account is already linked to another driver record';
  END IF;

  UPDATE drivers
  SET user_id = NULL
  WHERE user_id = p_user;

  UPDATE drivers
  SET user_id = p_user
  WHERE id = p_driver;

  INSERT INTO audit_log (action, entity, entity_id, details)
  VALUES (
    'driver_account_link',
    'driver',
    p_driver::text,
    jsonb_build_object('user_id', p_user)
  );
END;
$$;

CREATE OR REPLACE FUNCTION unlink_driver_account(p_user uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_driver_id uuid;
BEGIN
  IF NOT has_role('admin') THEN
    RAISE EXCEPTION 'Not authorized';
  END IF;

  SELECT id INTO v_driver_id
  FROM drivers
  WHERE user_id = p_user
  LIMIT 1;

  IF v_driver_id IS NULL THEN
    RAISE EXCEPTION 'No driver record is linked to this account';
  END IF;

  UPDATE drivers
  SET user_id = NULL
  WHERE id = v_driver_id;

  INSERT INTO audit_log (action, entity, entity_id, details)
  VALUES (
    'driver_account_unlink',
    'driver',
    v_driver_id::text,
    jsonb_build_object('user_id', p_user)
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION link_driver_account(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION link_driver_account(uuid, uuid) TO authenticated;

REVOKE EXECUTE ON FUNCTION unlink_driver_account(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION unlink_driver_account(uuid) TO authenticated;
