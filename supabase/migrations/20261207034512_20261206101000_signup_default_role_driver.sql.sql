/*
# Least-privilege signup role

1. Changes
- `create_profile_on_signup()` now assigns new accounts the 'driver' role
  (previously 'dispatcher'). Outside carriers and drivers receive accounts
  directly, so the safest default is the lowest-privilege role; admins promote
  accounts to dispatcher via account management when appropriate.
- Existing accounts keep their current roles.

2. Security
- Reduces the blast radius of open sign-up: a stranger creating an account
  gets driver-scoped data only (their own loads), never staff views.
*/
CREATE OR REPLACE FUNCTION create_profile_on_signup()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO user_profiles (id, full_name, email, role)
  VALUES (
    NEW.id,
    COALESCE(NEW.raw_user_meta_data->>'full_name', ''),
    NEW.email,
    'driver'
  )
  ON CONFLICT (id) DO NOTHING;
  RETURN NEW;
END;
$$;
