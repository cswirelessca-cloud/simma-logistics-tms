/*
# Core schema: user profiles, carriers, trucks, drivers

1. New Tables
- `user_profiles`: one row per signed-in user. `id` matches the auth user id, `full_name` is a display name, `role` is one of 'admin' | 'dispatcher' | 'driver' and defaults to 'dispatcher'.
- `carriers`: trucking companies. `ownership_type` is 'internal_fleet' or 'third_party_carrier'; `mc_number`, `dot_number`, `cvor_number` are compliance registrations; `dispatch_fee_percent` defaults to 8; `insurance_expiry_date` drives compliance warnings; `status` is 'active' | 'inactive' | 'compliance_hold'.
- `trucks`: units belonging to a carrier. `unit_number`, `truck_type` ('Dry Van' | 'Reefer' | 'Flatbed'), `plate_number`, `home_country` ('CA' | 'US'), `current_status` ('Available' | 'Dispatched' | 'Maintenance' | 'Home Time'). Unit numbers are unique per carrier.
- `drivers`: driver records linked to a login account (`user_id`, nullable), a `carrier_id`, and optionally an `assigned_truck_id`. Includes `full_name`, `phone`, `home_country` ('CA' | 'US'), `fast_card_approved`, `pay_type` ('per_mile' | 'percent_gross') and `pay_rate`.

2. Security
- Row Level Security enabled on all four tables.
- Signed-in users (all roles) can view carriers; admins, dispatchers and drivers can view trucks and drivers they are permitted to see; drivers can only see their own driver row and its assigned truck.
- Only admins can change carriers; admins and dispatchers can change trucks and drivers.
- `user_profiles`: users read/update their own row; admins can also read all profiles. The `role` column is not writable by clients (column-level grants) — role changes go through the `set_user_role` SECURITY DEFINER function that verifies the caller is an admin.
- `has_role(role)` helper: SECURITY DEFINER so role checks in policies avoid recursive policy lookups.
- A trigger on `auth.users` creates a `user_profiles` row automatically when someone signs up (role defaults to 'dispatcher').

3. Grants
- Tables granted to `authenticated` only (this app requires sign-in); no anon access.
- Helper functions: EXECUTE revoked from PUBLIC/anon and granted to `authenticated`.

4. Notes
- No destructive operations; all statements are idempotent and safe to re-run.
- The `role` column on `user_profiles` and `user_id` linkage are enforced server-side, not just in the UI.
*/

CREATE TABLE IF NOT EXISTS user_profiles (
  id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  full_name text NOT NULL DEFAULT '',
  role text NOT NULL DEFAULT 'dispatcher' CHECK (role IN ('admin','dispatcher','driver')),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS carriers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  ownership_type text NOT NULL DEFAULT 'third_party_carrier' CHECK (ownership_type IN ('internal_fleet','third_party_carrier')),
  mc_number text,
  dot_number text,
  cvor_number text,
  dispatch_fee_percent numeric NOT NULL DEFAULT 8 CHECK (dispatch_fee_percent >= 0 AND dispatch_fee_percent <= 100),
  insurance_expiry_date date,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','inactive','compliance_hold')),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS trucks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  carrier_id uuid NOT NULL REFERENCES carriers(id),
  unit_number text NOT NULL,
  truck_type text NOT NULL CHECK (truck_type IN ('Dry Van','Reefer','Flatbed')),
  plate_number text,
  home_country text NOT NULL CHECK (home_country IN ('CA','US')),
  current_status text NOT NULL DEFAULT 'Available' CHECK (current_status IN ('Available','Dispatched','Maintenance','Home Time')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (carrier_id, unit_number)
);

CREATE TABLE IF NOT EXISTS drivers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid REFERENCES auth.users(id),
  carrier_id uuid NOT NULL REFERENCES carriers(id),
  assigned_truck_id uuid REFERENCES trucks(id),
  full_name text NOT NULL,
  phone text,
  home_country text NOT NULL CHECK (home_country IN ('CA','US')),
  fast_card_approved boolean NOT NULL DEFAULT false,
  pay_type text NOT NULL DEFAULT 'per_mile' CHECK (pay_type IN ('per_mile','percent_gross')),
  pay_rate numeric NOT NULL DEFAULT 0 CHECK (pay_rate >= 0),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS trucks_carrier_idx ON trucks(carrier_id);
CREATE INDEX IF NOT EXISTS drivers_carrier_idx ON drivers(carrier_id);
CREATE INDEX IF NOT EXISTS drivers_truck_idx ON drivers(assigned_truck_id);
CREATE INDEX IF NOT EXISTS drivers_user_idx ON drivers(user_id);

ALTER TABLE user_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE carriers ENABLE ROW LEVEL SECURITY;
ALTER TABLE trucks ENABLE ROW LEVEL SECURITY;
ALTER TABLE drivers ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION has_role(p_role text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM user_profiles
    WHERE id = auth.uid() AND role = p_role
  );
$$;

CREATE OR REPLACE FUNCTION set_user_role(p_user uuid, p_role text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT has_role('admin') THEN
    RAISE EXCEPTION 'Not authorized';
  END IF;
  IF p_role NOT IN ('admin','dispatcher','driver') THEN
    RAISE EXCEPTION 'Invalid role';
  END IF;
  UPDATE user_profiles SET role = p_role WHERE id = p_user;
END;
$$;

REVOKE EXECUTE ON FUNCTION has_role(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION has_role(text) TO authenticated;

REVOKE EXECUTE ON FUNCTION set_user_role(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION set_user_role(uuid, text) TO authenticated;

-- Auto-create a profile when a user signs up (role defaults to 'dispatcher')
CREATE OR REPLACE FUNCTION create_profile_on_signup()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO user_profiles (id, full_name)
  VALUES (NEW.id, COALESCE(NEW.raw_user_meta_data->>'full_name', ''))
  ON CONFLICT (id) DO NOTHING;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
AFTER INSERT ON auth.users
FOR EACH ROW EXECUTE FUNCTION create_profile_on_signup();

-- Policies: user_profiles
DROP POLICY IF EXISTS "Users can view own profile" ON user_profiles;
CREATE POLICY "Users can view own profile" ON user_profiles
FOR SELECT TO authenticated
USING (auth.uid() = id);

DROP POLICY IF EXISTS "Admins can view all profiles" ON user_profiles;
CREATE POLICY "Admins can view all profiles" ON user_profiles
FOR SELECT TO authenticated
USING (has_role('admin'));

DROP POLICY IF EXISTS "Users can update own profile" ON user_profiles;
CREATE POLICY "Users can update own profile" ON user_profiles
FOR UPDATE TO authenticated
USING (auth.uid() = id)
WITH CHECK (auth.uid() = id);

-- Policies: carriers
DROP POLICY IF EXISTS "Signed-in staff can view carriers" ON carriers;
CREATE POLICY "Signed-in staff can view carriers" ON carriers
FOR SELECT TO authenticated
USING (true);

DROP POLICY IF EXISTS "Admins can insert carriers" ON carriers;
CREATE POLICY "Admins can insert carriers" ON carriers
FOR INSERT TO authenticated
WITH CHECK (has_role('admin'));

DROP POLICY IF EXISTS "Admins can update carriers" ON carriers;
CREATE POLICY "Admins can update carriers" ON carriers
FOR UPDATE TO authenticated
USING (has_role('admin'))
WITH CHECK (has_role('admin'));

DROP POLICY IF EXISTS "Admins can delete carriers" ON carriers;
CREATE POLICY "Admins can delete carriers" ON carriers
FOR DELETE TO authenticated
USING (has_role('admin'));

-- Policies: trucks
DROP POLICY IF EXISTS "Staff can view trucks" ON trucks;
CREATE POLICY "Staff can view trucks" ON trucks
FOR SELECT TO authenticated
USING (
  has_role('admin')
  OR has_role('dispatcher')
  OR EXISTS (
    SELECT 1 FROM drivers
    WHERE drivers.user_id = auth.uid()
      AND drivers.assigned_truck_id = trucks.id
  )
);

DROP POLICY IF EXISTS "Dispatchers and admins can insert trucks" ON trucks;
CREATE POLICY "Dispatchers and admins can insert trucks" ON trucks
FOR INSERT TO authenticated
WITH CHECK (has_role('admin') OR has_role('dispatcher'));

DROP POLICY IF EXISTS "Dispatchers and admins can update trucks" ON trucks;
CREATE POLICY "Dispatchers and admins can update trucks" ON trucks
FOR UPDATE TO authenticated
USING (has_role('admin') OR has_role('dispatcher'))
WITH CHECK (has_role('admin') OR has_role('dispatcher'));

DROP POLICY IF EXISTS "Dispatchers and admins can delete trucks" ON trucks;
CREATE POLICY "Dispatchers and admins can delete trucks" ON trucks
FOR DELETE TO authenticated
USING (has_role('admin') OR has_role('dispatcher'));

-- Policies: drivers
DROP POLICY IF EXISTS "Staff can view drivers" ON drivers;
CREATE POLICY "Staff can view drivers" ON drivers
FOR SELECT TO authenticated
USING (
  has_role('admin')
  OR has_role('dispatcher')
  OR user_id = auth.uid()
);

DROP POLICY IF EXISTS "Dispatchers and admins can insert drivers" ON drivers;
CREATE POLICY "Dispatchers and admins can insert drivers" ON drivers
FOR INSERT TO authenticated
WITH CHECK (has_role('admin') OR has_role('dispatcher'));

DROP POLICY IF EXISTS "Dispatchers and admins can update drivers" ON drivers;
CREATE POLICY "Dispatchers and admins can update drivers" ON drivers
FOR UPDATE TO authenticated
USING (has_role('admin') OR has_role('dispatcher'))
WITH CHECK (has_role('admin') OR has_role('dispatcher'));

DROP POLICY IF EXISTS "Dispatchers and admins can delete drivers" ON drivers;
CREATE POLICY "Dispatchers and admins can delete drivers" ON drivers
FOR DELETE TO authenticated
USING (has_role('admin') OR has_role('dispatcher'));

-- Grants: this app requires sign-in, so everything is scoped to authenticated
GRANT SELECT ON user_profiles TO authenticated;
REVOKE INSERT, UPDATE, DELETE ON user_profiles FROM authenticated;
GRANT UPDATE (full_name) ON user_profiles TO authenticated;

GRANT SELECT, INSERT, UPDATE, DELETE ON carriers TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON trucks TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON drivers TO authenticated;
