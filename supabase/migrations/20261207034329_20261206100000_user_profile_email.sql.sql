/*
# Add email to user profiles for account management

1. Modified tables
- `user_profiles`: new `email` column (nullable text) so admins can identify
  accounts in the account management screen. Backfilled from `auth.users`.

2. Functions
- `create_profile_on_signup()` now also stores the signup email.

3. Security
- Same policy model as before: users read/update their own row (email not
  client-writable), admins read all. No new grants beyond what exists.
*/
ALTER TABLE user_profiles ADD COLUMN IF NOT EXISTS email text;

CREATE OR REPLACE FUNCTION create_profile_on_signup()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO user_profiles (id, full_name, email)
  VALUES (NEW.id, COALESCE(NEW.raw_user_meta_data->>'full_name', ''), NEW.email)
  ON CONFLICT (id) DO NOTHING;
  RETURN NEW;
END;
$$;

UPDATE user_profiles p
SET email = u.email
FROM auth.users u
WHERE p.id = u.id AND p.email IS NULL;
