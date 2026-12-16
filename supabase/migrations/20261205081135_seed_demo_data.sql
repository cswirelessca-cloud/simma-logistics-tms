/*
# Seed demo accounts, carriers, trucks and drivers (retry 2)

Fix vs previous attempt: the `auth.identities.provider_id` column in this
project stores the user id (NOT the email), so the previous constant value
caused a unique violation on (provider_id, provider). We now insert the
user's own id as provider_id.

1. Demo accounts (email / password / role):
- admin@demo.com / demo1234 / admin
- dispatcher@demo.com / demo1234 / dispatcher
- driver@demo.com / demo1234 / driver (linked to driver record "Marc Tremblay")

2. Seed data (idempotent — rows reference stable keys, re-running never duplicates):
- 2 internal fleet divisions (Canada & US), 3 third-party carriers (one with
  insurance expiring in ~14 days for the red warning test, one on compliance_hold),
  10 trucks across all types/statuses, 10 drivers including cross-border drivers
  without FAST cards.

3. Security
- Helper `create_demo_user` is SECURITY DEFINER; EXECUTE revoked from PUBLIC/anon
  and authenticated. Only used by this migration.
*/

CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE OR REPLACE FUNCTION create_demo_user(
  p_email text,
  p_password text,
  p_full_name text
) RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_id uuid;
BEGIN
  SELECT id INTO v_id FROM auth.users WHERE email = p_email;
  IF v_id IS NOT NULL THEN
    RETURN v_id;
  END IF;

  INSERT INTO auth.users (
    instance_id, id, aud, role, email, encrypted_password,
    email_confirmed_at, raw_app_meta_data, raw_user_meta_data,
    created_at, updated_at, confirmation_token, recovery_token,
    email_change, email_change_token_new
  )
  VALUES (
    '00000000-0000-0000-0000-000000000000', gen_random_uuid(), 'authenticated', 'authenticated',
    p_email, crypt(p_password, gen_salt('bf')),
    now(), '{"provider":"email","providers":["email"]}',
    jsonb_build_object('full_name', p_full_name),
    now(), now(), '', '', '', ''
  )
  RETURNING id INTO v_id;

  INSERT INTO auth.identities (
    id, user_id, provider_id, provider, identity_data,
    last_sign_in_at, created_at, updated_at
  )
  VALUES (
    gen_random_uuid(), v_id, v_id::text, 'email',
    jsonb_build_object('sub', v_id::text, 'email', p_email,
                       'email_verified', true),
    now(), now(), now()
  );

  RETURN v_id;
END;
$$;

REVOKE EXECUTE ON FUNCTION create_demo_user(text, text, text) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION create_demo_user(text, text, text) FROM authenticated;

-- ===== Demo accounts =====
DO $$
DECLARE
  v_admin uuid;
  v_dispatcher uuid;
  v_driver uuid;
BEGIN
  v_admin := create_demo_user('admin@demo.com', 'demo1234', 'Alex Morgan');
  v_dispatcher := create_demo_user('dispatcher@demo.com', 'demo1234', 'Sam Rivera');
  v_driver := create_demo_user('driver@demo.com', 'demo1234', 'Marc Tremblay');

  INSERT INTO user_profiles (id, full_name, role) VALUES
    (v_admin, 'Alex Morgan', 'admin'),
    (v_dispatcher, 'Sam Rivera', 'dispatcher'),
    (v_driver, 'Marc Tremblay', 'driver')
  ON CONFLICT (id) DO UPDATE SET role = EXCLUDED.role, full_name = EXCLUDED.full_name;
END;
$$;

-- ===== Carriers =====
INSERT INTO carriers (id, name, ownership_type, mc_number, dot_number, cvor_number, dispatch_fee_percent, insurance_expiry_date, status) VALUES
  ('11111111-1111-1111-1111-111111111111', 'Maple North Logistics – Canada Division', 'internal_fleet', 'MC-880111', 'DOT-880111', 'CVOR-ON-4471', 0, (CURRENT_DATE + INTERVAL '210 days')::date, 'active'),
  ('22222222-2222-2222-2222-222222222222', 'Maple North Logistics – US Division', 'internal_fleet', 'MC-880222', 'DOT-880222', NULL, 0, (CURRENT_DATE + INTERVAL '120 days')::date, 'active'),
  ('33333333-3333-3333-3333-333333333333', 'Great Lakes Carriers Inc.', 'third_party_carrier', 'MC-774410', 'DOT-774410', 'CVOR-ON-3392', 8, (CURRENT_DATE + INTERVAL '400 days')::date, 'active'),
  ('44444444-4444-4444-4444-444444444444', 'Borderline Freight Solutions', 'third_party_carrier', 'MC-552230', 'DOT-552230', NULL, 10, (CURRENT_DATE + INTERVAL '14 days')::date, 'active'),
  ('55555555-5555-5555-5555-555555555555', 'Northern Cross Transport', 'third_party_carrier', 'MC-331190', 'DOT-331190', 'CVOR-QC-1180', 8, (CURRENT_DATE + INTERVAL '45 days')::date, 'compliance_hold')
ON CONFLICT (id) DO NOTHING;

-- ===== Trucks =====
INSERT INTO trucks (id, carrier_id, unit_number, truck_type, plate_number, home_country, current_status) VALUES
  ('a1000000-0000-0000-0000-000000000001', '11111111-1111-1111-1111-111111111111', 'CA-101', 'Dry Van', 'ONT-4821', 'CA', 'Available'),
  ('a1000000-0000-0000-0000-000000000002', '11111111-1111-1111-1111-111111111111', 'CA-102', 'Reefer', 'ONT-4822', 'CA', 'Dispatched'),
  ('a1000000-0000-0000-0000-000000000003', '11111111-1111-1111-1111-111111111111', 'CA-103', 'Flatbed', 'ONT-4823', 'CA', 'Maintenance'),
  ('a1000000-0000-0000-0000-000000000004', '22222222-2222-2222-2222-222222222222', 'US-201', 'Dry Van', 'MIF-8812', 'US', 'Available'),
  ('a1000000-0000-0000-0000-000000000005', '22222222-2222-2222-2222-222222222222', 'US-202', 'Reefer', 'MIF-8813', 'US', 'Dispatched'),
  ('a1000000-0000-0000-0000-000000000006', '22222222-2222-2222-2222-222222222222', 'US-203', 'Dry Van', 'MIF-8814', 'US', 'Home Time'),
  ('a1000000-0000-0000-0000-000000000007', '33333333-3333-3333-3333-333333333333', 'GL-301', 'Dry Van', 'ONT-9921', 'CA', 'Available'),
  ('a1000000-0000-0000-0000-000000000008', '33333333-3333-3333-3333-333333333333', 'GL-302', 'Reefer', 'MIF-5540', 'US', 'Dispatched'),
  ('a1000000-0000-0000-0000-000000000009', '44444444-4444-4444-4444-444444444444', 'BF-401', 'Flatbed', 'PEN-1177', 'US', 'Available'),
  ('a1000000-0000-0000-0000-000000000010', '55555555-5555-5555-5555-555555555555', 'NC-501', 'Dry Van', 'QCO-3320', 'CA', 'Maintenance')
ON CONFLICT (id) DO NOTHING;

-- ===== Drivers =====
INSERT INTO drivers (id, user_id, carrier_id, assigned_truck_id, full_name, phone, home_country, fast_card_approved, pay_type, pay_rate) VALUES
  ('b1000000-0000-0000-0000-000000000001', NULL, '11111111-1111-1111-1111-111111111111', 'a1000000-0000-0000-0000-000000000001', 'Marc Tremblay', '+1-514-555-0142', 'CA', false, 'per_mile', 0.62),
  ('b1000000-0000-0000-0000-000000000002', NULL, '11111111-1111-1111-1111-111111111111', 'a1000000-0000-0000-0000-000000000002', 'Jean-Luc Beaulieu', '+1-450-555-0187', 'CA', true, 'per_mile', 0.65),
  ('b1000000-0000-0000-0000-000000000003', NULL, '11111111-1111-1111-1111-111111111111', 'a1000000-0000-0000-0000-000000000003', 'Priya Sharma', '+1-416-555-0119', 'CA', true, 'percent_gross', 22),
  ('b1000000-0000-0000-0000-000000000004', NULL, '22222222-2222-2222-2222-222222222222', 'a1000000-0000-0000-0000-000000000004', 'Tyler Brooks', '+1-313-555-0164', 'US', true, 'per_mile', 0.58),
  ('b1000000-0000-0000-0000-000000000005', NULL, '22222222-2222-2222-2222-222222222222', 'a1000000-0000-0000-0000-000000000005', 'Amanda Cole', '+1-614-555-0155', 'US', false, 'percent_gross', 20),
  ('b1000000-0000-0000-0000-000000000006', NULL, '22222222-2222-2222-2222-222222222222', 'a1000000-0000-0000-0000-000000000006', 'Derek Nguyen', '+1-248-555-0133', 'US', true, 'per_mile', 0.60),
  ('b1000000-0000-0000-0000-000000000007', NULL, '33333333-3333-3333-3333-333333333333', 'a1000000-0000-0000-0000-000000000007', 'Liam O’Connor', '+1-905-555-0177', 'CA', true, 'per_mile', 0.55),
  ('b1000000-0000-0000-0000-000000000008', NULL, '33333333-3333-3333-3333-333333333333', 'a1000000-0000-0000-0000-000000000008', 'Sofia Rossi', '+1-773-555-0121', 'US', true, 'percent_gross', 21),
  ('b1000000-0000-0000-0000-000000000009', NULL, '44444444-4444-4444-4444-444444444444', 'a1000000-0000-0000-0000-000000000009', 'Brandon White', '+1-716-555-0148', 'US', false, 'per_mile', 0.57),
  ('b1000000-0000-0000-0000-000000000010', NULL, '55555555-5555-5555-5555-555555555555', 'a1000000-0000-0000-0000-000000000010', 'Étienne Gagnon', '+1-819-555-0193', 'CA', true, 'percent_gross', 23)
ON CONFLICT (id) DO NOTHING;

-- Link the driver demo login to Marc Tremblay's driver record
UPDATE drivers
SET user_id = (SELECT id FROM auth.users WHERE email = 'driver@demo.com')
WHERE id = 'b1000000-0000-0000-0000-000000000001'
  AND user_id IS NULL;
