/*
# Dispatch Board: loads, load_stops, documents + seed data

1. New Tables
- `loads`: one row per freight load. `load_number` (unique business key),
  `carrier_id` / `truck_id` / `driver_id` FKs to the fleet tables, broker info
  (`broker_name`, `broker_mc`), `corridor` ('Domestic US' | 'Domestic CA' |
  'CA -> US' | 'US -> CA'), `currency` ('USD' | 'CAD'), `gross_rate`,
  `loaded_miles` (rate-per-mile = gross_rate / loaded_miles, calculated in the
  app), `pars_paps_number` (customs release number), `customs_cleared` flag,
  and `status` ('Quoted' | 'Booked' | 'At Pickup' | 'In Transit' | 'At Border'
  | 'Delivered' | 'POD Uploaded' | 'Invoiced').
- `load_stops`: ordered stops per load (`stop_sequence`), `stop_type`
  ('Pickup' | 'Border Crossing' | 'Delivery'), `facility_name`, `city`,
  `state_province`, `appointment_time`, `actual_arrival_time`.
- `documents`: per-load paperwork. `doc_type` ('Rate Confirmation' | 'BOL' |
  'Commercial Invoice' | 'Customs Clearance' | 'Signed POD'), `file_url`,
  `verified`, `uploaded_at`.

2. Seed data (idempotent — fixed UUIDs, ON CONFLICT DO NOTHING):
- 8 loads across all statuses and corridors, using the carriers/trucks/drivers
  seeded earlier. Two cross-border loads deliberately lack PARS/PAPS numbers
  and/or a Commercial Invoice so the "Missing Customs Docs" warning is
  testable. Stops and documents are seeded for each load.

3. Security
- RLS enabled on all three tables.
- Admins and dispatchers: full CRUD.
- Drivers: read-only, and only loads assigned to their own driver record
  (plus that load's stops and documents).
- Grants to `authenticated` only.

4. Notes
- No destructive operations; safe to re-run.
*/

CREATE TABLE IF NOT EXISTS loads (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  load_number text NOT NULL UNIQUE,
  carrier_id uuid NOT NULL REFERENCES carriers(id),
  truck_id uuid REFERENCES trucks(id),
  driver_id uuid REFERENCES drivers(id),
  broker_name text,
  broker_mc text,
  corridor text NOT NULL CHECK (corridor IN ('Domestic US','Domestic CA','CA -> US','US -> CA')),
  currency text NOT NULL DEFAULT 'USD' CHECK (currency IN ('USD','CAD')),
  gross_rate numeric NOT NULL DEFAULT 0 CHECK (gross_rate >= 0),
  loaded_miles numeric NOT NULL DEFAULT 0 CHECK (loaded_miles >= 0),
  pars_paps_number text,
  customs_cleared boolean NOT NULL DEFAULT false,
  status text NOT NULL DEFAULT 'Quoted' CHECK (status IN ('Quoted','Booked','At Pickup','In Transit','At Border','Delivered','POD Uploaded','Invoiced')),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS load_stops (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  load_id uuid NOT NULL REFERENCES loads(id) ON DELETE CASCADE,
  stop_sequence integer NOT NULL CHECK (stop_sequence >= 1),
  stop_type text NOT NULL CHECK (stop_type IN ('Pickup','Border Crossing','Delivery')),
  facility_name text,
  city text,
  state_province text,
  appointment_time timestamptz,
  actual_arrival_time timestamptz
);

CREATE TABLE IF NOT EXISTS documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  load_id uuid NOT NULL REFERENCES loads(id) ON DELETE CASCADE,
  doc_type text NOT NULL CHECK (doc_type IN ('Rate Confirmation','BOL','Commercial Invoice','Customs Clearance','Signed POD')),
  file_url text,
  verified boolean NOT NULL DEFAULT false,
  uploaded_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS loads_carrier_idx ON loads(carrier_id);
CREATE INDEX IF NOT EXISTS loads_truck_idx ON loads(truck_id);
CREATE INDEX IF NOT EXISTS loads_driver_idx ON loads(driver_id);
CREATE INDEX IF NOT EXISTS loads_status_idx ON loads(status);
CREATE INDEX IF NOT EXISTS load_stops_load_idx ON load_stops(load_id);
CREATE INDEX IF NOT EXISTS documents_load_idx ON documents(load_id);

ALTER TABLE loads ENABLE ROW LEVEL SECURITY;
ALTER TABLE load_stops ENABLE ROW LEVEL SECURITY;
ALTER TABLE documents ENABLE ROW LEVEL SECURITY;

-- Policies: loads
DROP POLICY IF EXISTS "Staff can view loads" ON loads;
CREATE POLICY "Staff can view loads" ON loads
FOR SELECT TO authenticated
USING (
  has_role('admin')
  OR has_role('dispatcher')
  OR EXISTS (
    SELECT 1 FROM drivers
    WHERE drivers.user_id = auth.uid()
      AND drivers.id = loads.driver_id
  )
);

DROP POLICY IF EXISTS "Dispatchers and admins can insert loads" ON loads;
CREATE POLICY "Dispatchers and admins can insert loads" ON loads
FOR INSERT TO authenticated
WITH CHECK (has_role('admin') OR has_role('dispatcher'));

DROP POLICY IF EXISTS "Dispatchers and admins can update loads" ON loads;
CREATE POLICY "Dispatchers and admins can update loads" ON loads
FOR UPDATE TO authenticated
USING (has_role('admin') OR has_role('dispatcher'))
WITH CHECK (has_role('admin') OR has_role('dispatcher'));

DROP POLICY IF EXISTS "Dispatchers and admins can delete loads" ON loads;
CREATE POLICY "Dispatchers and admins can delete loads" ON loads
FOR DELETE TO authenticated
USING (has_role('admin') OR has_role('dispatcher'));

-- Policies: load_stops (drivers can read stops of their own loads)
DROP POLICY IF EXISTS "Staff can view load stops" ON load_stops;
CREATE POLICY "Staff can view load stops" ON load_stops
FOR SELECT TO authenticated
USING (
  has_role('admin')
  OR has_role('dispatcher')
  OR EXISTS (
    SELECT 1 FROM loads
    JOIN drivers ON drivers.id = loads.driver_id
    WHERE loads.id = load_stops.load_id
      AND drivers.user_id = auth.uid()
  )
);

DROP POLICY IF EXISTS "Dispatchers and admins can insert load stops" ON load_stops;
CREATE POLICY "Dispatchers and admins can insert load stops" ON load_stops
FOR INSERT TO authenticated
WITH CHECK (has_role('admin') OR has_role('dispatcher'));

DROP POLICY IF EXISTS "Dispatchers and admins can update load stops" ON load_stops;
CREATE POLICY "Dispatchers and admins can update load stops" ON load_stops
FOR UPDATE TO authenticated
USING (has_role('admin') OR has_role('dispatcher'))
WITH CHECK (has_role('admin') OR has_role('dispatcher'));

DROP POLICY IF EXISTS "Dispatchers and admins can delete load stops" ON load_stops;
CREATE POLICY "Dispatchers and admins can delete load stops" ON load_stops
FOR DELETE TO authenticated
USING (has_role('admin') OR has_role('dispatcher'));

-- Policies: documents
DROP POLICY IF EXISTS "Staff can view documents" ON documents;
CREATE POLICY "Staff can view documents" ON documents
FOR SELECT TO authenticated
USING (
  has_role('admin')
  OR has_role('dispatcher')
  OR EXISTS (
    SELECT 1 FROM loads
    JOIN drivers ON drivers.id = loads.driver_id
    WHERE loads.id = documents.load_id
      AND drivers.user_id = auth.uid()
  )
);

DROP POLICY IF EXISTS "Dispatchers and admins can insert documents" ON documents;
CREATE POLICY "Dispatchers and admins can insert documents" ON documents
FOR INSERT TO authenticated
WITH CHECK (has_role('admin') OR has_role('dispatcher'));

DROP POLICY IF EXISTS "Dispatchers and admins can update documents" ON documents;
CREATE POLICY "Dispatchers and admins can update documents" ON documents
FOR UPDATE TO authenticated
USING (has_role('admin') OR has_role('dispatcher'))
WITH CHECK (has_role('admin') OR has_role('dispatcher'));

DROP POLICY IF EXISTS "Dispatchers and admins can delete documents" ON documents;
CREATE POLICY "Dispatchers and admins can delete documents" ON documents
FOR DELETE TO authenticated
USING (has_role('admin') OR has_role('dispatcher'));

GRANT SELECT, INSERT, UPDATE, DELETE ON loads TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON load_stops TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON documents TO authenticated;

-- ===== Seed: 8 loads =====
INSERT INTO loads (id, load_number, carrier_id, truck_id, driver_id, broker_name, broker_mc, corridor, currency, gross_rate, loaded_miles, pars_paps_number, customs_cleared, status) VALUES
  ('c1000000-0000-0000-0000-000000000001', 'L-24001', '11111111-1111-1111-1111-111111111111', 'a1000000-0000-0000-0000-000000000001', 'b1000000-0000-0000-0000-000000000001', 'Great North Brokers', 'MC-991200', 'CA -> US', 'USD', 2850, 620, 'PAPS-4471902', false, 'At Border'),
  ('c1000000-0000-0000-0000-000000000002', 'L-24002', '22222222-2222-2222-2222-222222222222', 'a1000000-0000-0000-0000-000000000004', 'b1000000-0000-0000-0000-000000000004', 'Midwest Freight Group', 'MC-882140', 'Domestic US', 'USD', 1950, 480, NULL, false, 'In Transit'),
  ('c1000000-0000-0000-0000-000000000003', 'L-24003', '11111111-1111-1111-1111-111111111111', 'a1000000-0000-0000-0000-000000000002', 'b1000000-0000-0000-0000-000000000002', 'Maple Load Services', 'MC-770310', 'Domestic CA', 'CAD', 2200, 510, NULL, false, 'Delivered'),
  ('c1000000-0000-0000-0000-000000000004', 'L-24004', '33333333-3333-3333-3333-333333333333', 'a1000000-0000-0000-0000-000000000008', 'b1000000-0000-0000-0000-000000000008', 'Lakeshore Logistics', 'MC-660990', 'US -> CA', 'USD', 3400, 705, NULL, false, 'Booked'),
  ('c1000000-0000-0000-0000-000000000005', 'L-24005', '22222222-2222-2222-2222-222222222222', 'a1000000-0000-0000-0000-000000000005', 'b1000000-0000-0000-0000-000000000005', 'Great North Brokers', 'MC-991200', 'Domestic US', 'USD', 1720, 430, NULL, false, 'At Pickup'),
  ('c1000000-0000-0000-0000-000000000006', 'L-24006', '11111111-1111-1111-1111-111111111111', 'a1000000-0000-0000-0000-000000000001', 'b1000000-0000-0000-0000-000000000001', 'Border Trade Lines', 'MC-554800', 'CA -> US', 'CAD', 3900, 690, 'PARS-8830117', true, 'Quoted'),
  ('c1000000-0000-0000-0000-000000000007', 'L-24007', '33333333-3333-3333-3333-333333333333', 'a1000000-0000-0000-0000-000000000007', 'b1000000-0000-0000-0000-000000000007', 'Midwest Freight Group', 'MC-882140', 'Domestic CA', 'CAD', 1450, 350, NULL, false, 'POD Uploaded'),
  ('c1000000-0000-0000-0000-000000000008', 'L-24008', '55555555-5555-5555-5555-555555555555', 'a1000000-0000-0000-0000-000000000010', 'b1000000-0000-0000-0000-000000000010', 'St. Lawrence Freight', 'MC-443210', 'US -> CA', 'CAD', 4100, 820, 'PAPS-2298455', true, 'Invoiced')
ON CONFLICT (id) DO NOTHING;

-- ===== Seed: stops =====
INSERT INTO load_stops (id, load_id, stop_sequence, stop_type, facility_name, city, state_province, appointment_time, actual_arrival_time) VALUES
  ('d1000000-0000-0000-0000-000000000101', 'c1000000-0000-0000-0000-000000000001', 1, 'Pickup', 'Toronto Distribution Centre', 'Toronto', 'ON', '2026-12-01T08:00:00Z', '2026-12-01T08:12:00Z'),
  ('d1000000-0000-0000-0000-000000000102', 'c1000000-0000-0000-0000-000000000001', 2, 'Border Crossing', 'Peace Bridge', 'Fort Erie', 'ON', '2026-12-02T14:00:00Z', '2026-12-02T14:35:00Z'),
  ('d1000000-0000-0000-0000-000000000103', 'c1000000-0000-0000-0000-000000000001', 3, 'Delivery', 'Buffalo Warehouse Complex', 'Buffalo', 'NY', '2026-12-02T18:00:00Z', NULL),
  ('d1000000-0000-0000-0000-000000000201', 'c1000000-0000-0000-0000-000000000002', 1, 'Pickup', 'Chicago South Warehouse', 'Chicago', 'IL', '2026-12-03T07:00:00Z', '2026-12-03T07:05:00Z'),
  ('d1000000-0000-0000-0000-000000000202', 'c1000000-0000-0000-0000-000000000002', 2, 'Delivery', 'Columbus DC', 'Columbus', 'OH', '2026-12-03T17:00:00Z', NULL),
  ('d1000000-0000-0000-0000-000000000301', 'c1000000-0000-0000-0000-000000000003', 1, 'Pickup', 'Montreal Produce Terminal', 'Montreal', 'QC', '2026-11-28T06:00:00Z', '2026-11-28T06:20:00Z'),
  ('d1000000-0000-0000-0000-000000000302', 'c1000000-0000-0000-0000-000000000003', 2, 'Delivery', 'Ottawa Cold Storage', 'Ottawa', 'ON', '2026-11-28T15:00:00Z', '2026-11-28T15:10:00Z'),
  ('d1000000-0000-0000-0000-000000000401', 'c1000000-0000-0000-0000-000000000004', 1, 'Pickup', 'Detroit Auto Parts Hub', 'Detroit', 'MI', '2026-12-08T09:00:00Z', NULL),
  ('d1000000-0000-0000-0000-000000000402', 'c1000000-0000-0000-0000-000000000004', 2, 'Border Crossing', 'Ambassador Bridge', 'Windsor', 'ON', '2026-12-08T16:00:00Z', NULL),
  ('d1000000-0000-0000-0000-000000000403', 'c1000000-0000-0000-0000-000000000004', 3, 'Delivery', 'Windsor Assembly Supply', 'Windsor', 'ON', '2026-12-08T18:00:00Z', NULL),
  ('d1000000-0000-0000-0000-000000000501', 'c1000000-0000-0000-0000-000000000005', 1, 'Pickup', 'Dallas Market Center', 'Dallas', 'TX', '2026-12-06T10:00:00Z', NULL),
  ('d1000000-0000-0000-0000-000000000502', 'c1000000-0000-0000-0000-000000000005', 2, 'Delivery', 'Memphis Retail DC', 'Memphis', 'TN', '2026-12-07T09:00:00Z', NULL),
  ('d1000000-0000-0000-0000-000000000601', 'c1000000-0000-0000-0000-000000000006', 1, 'Pickup', 'Calgary Freight Terminal', 'Calgary', 'AB', '2026-12-12T08:00:00Z', NULL),
  ('d1000000-0000-0000-0000-000000000602', 'c1000000-0000-0000-0000-000000000006', 2, 'Border Crossing', 'Sweetgrass–Coutts', 'Coutts', 'AB', '2026-12-13T13:00:00Z', NULL),
  ('d1000000-0000-0000-0000-000000000603', 'c1000000-0000-0000-0000-000000000006', 3, 'Delivery', 'Great Falls Distribution', 'Great Falls', 'MT', '2026-12-13T17:00:00Z', NULL),
  ('d1000000-0000-0000-0000-000000000701', 'c1000000-0000-0000-0000-000000000007', 1, 'Pickup', 'Hamilton Steel Yard', 'Hamilton', 'ON', '2026-11-30T07:00:00Z', '2026-11-30T07:15:00Z'),
  ('d1000000-0000-0000-0000-000000000702', 'c1000000-0000-0000-0000-000000000007', 2, 'Delivery', 'London ON Warehouse', 'London', 'ON', '2026-11-30T13:00:00Z', '2026-11-30T13:05:00Z'),
  ('d1000000-0000-0000-0000-000000000801', 'c1000000-0000-0000-0000-000000000008', 1, 'Pickup', 'Seattle Port Terminal', 'Seattle', 'WA', '2026-11-20T08:00:00Z', '2026-11-20T08:10:00Z'),
  ('d1000000-0000-0000-0000-000000000802', 'c1000000-0000-0000-0000-000000000008', 2, 'Border Crossing', 'Pacific Highway Crossing', 'Surrey', 'BC', '2026-11-20T16:00:00Z', '2026-11-20T16:25:00Z'),
  ('d1000000-0000-0000-0000-000000000803', 'c1000000-0000-0000-0000-000000000008', 3, 'Delivery', 'Vancouver Import Centre', 'Vancouver', 'BC', '2026-11-20T19:00:00Z', '2026-11-20T19:20:00Z')
ON CONFLICT (id) DO NOTHING;

-- ===== Seed: documents =====
-- L-24001 (cross-border): has Commercial Invoice but NO customs clearance doc -> missing customs docs
-- L-24004 (cross-border): no docs at all -> missing customs docs
-- L-24006 (cross-border): fully ready
-- L-24008 (cross-border, invoiced): fully ready
INSERT INTO documents (id, load_id, doc_type, file_url, verified, uploaded_at) VALUES
  ('e1000000-0000-0000-0000-000000000101', 'c1000000-0000-0000-0000-000000000001', 'Rate Confirmation', 'https://docs.example.com/L-24001/rc.pdf', true, '2026-11-28T10:00:00Z'),
  ('e1000000-0000-0000-0000-000000000102', 'c1000000-0000-0000-0000-000000000001', 'Commercial Invoice', 'https://docs.example.com/L-24001/ci.pdf', true, '2026-11-28T10:05:00Z'),
  ('e1000000-0000-0000-0000-000000000201', 'c1000000-0000-0000-0000-000000000002', 'Rate Confirmation', 'https://docs.example.com/L-24002/rc.pdf', true, '2026-11-29T09:00:00Z'),
  ('e1000000-0000-0000-0000-000000000202', 'c1000000-0000-0000-0000-000000000002', 'BOL', 'https://docs.example.com/L-24002/bol.pdf', true, '2026-12-03T07:30:00Z'),
  ('e1000000-0000-0000-0000-000000000301', 'c1000000-0000-0000-0000-000000000003', 'Rate Confirmation', 'https://docs.example.com/L-24003/rc.pdf', true, '2026-11-27T08:00:00Z'),
  ('e1000000-0000-0000-0000-000000000302', 'c1000000-0000-0000-0000-000000000003', 'BOL', 'https://docs.example.com/L-24003/bol.pdf', true, '2026-11-28T06:30:00Z'),
  ('e1000000-0000-0000-0000-000000000303', 'c1000000-0000-0000-0000-000000000003', 'Signed POD', 'https://docs.example.com/L-24003/pod.pdf', true, '2026-11-28T15:30:00Z'),
  ('e1000000-0000-0000-0000-000000000401', 'c1000000-0000-0000-0000-000000000004', 'Rate Confirmation', 'https://docs.example.com/L-24004/rc.pdf', true, '2026-12-02T11:00:00Z'),
  ('e1000000-0000-0000-0000-000000000601', 'c1000000-0000-0000-0000-000000000006', 'Rate Confirmation', 'https://docs.example.com/L-24006/rc.pdf', true, '2026-12-03T12:00:00Z'),
  ('e1000000-0000-0000-0000-000000000602', 'c1000000-0000-0000-0000-000000000006', 'Commercial Invoice', 'https://docs.example.com/L-24006/ci.pdf', true, '2026-12-03T12:05:00Z'),
  ('e1000000-0000-0000-0000-000000000603', 'c1000000-0000-0000-0000-000000000006', 'Customs Clearance', 'https://docs.example.com/L-24006/cc.pdf', true, '2026-12-03T12:10:00Z'),
  ('e1000000-0000-0000-0000-000000000701', 'c1000000-0000-0000-0000-000000000007', 'Rate Confirmation', 'https://docs.example.com/L-24007/rc.pdf', true, '2026-11-29T14:00:00Z'),
  ('e1000000-0000-0000-0000-000000000702', 'c1000000-0000-0000-0000-000000000007', 'BOL', 'https://docs.example.com/L-24007/bol.pdf', true, '2026-11-30T07:30:00Z'),
  ('e1000000-0000-0000-0000-000000000703', 'c1000000-0000-0000-0000-000000000007', 'Signed POD', 'https://docs.example.com/L-24007/pod.pdf', true, '2026-11-30T13:20:00Z'),
  ('e1000000-0000-0000-0000-000000000801', 'c1000000-0000-0000-0000-000000000008', 'Rate Confirmation', 'https://docs.example.com/L-24008/rc.pdf', true, '2026-11-18T09:00:00Z'),
  ('e1000000-0000-0000-0000-000000000802', 'c1000000-0000-0000-0000-000000000008', 'Commercial Invoice', 'https://docs.example.com/L-24008/ci.pdf', true, '2026-11-18T09:05:00Z'),
  ('e1000000-0000-0000-0000-000000000803', 'c1000000-0000-0000-0000-000000000008', 'Customs Clearance', 'https://docs.example.com/L-24008/cc.pdf', true, '2026-11-20T16:40:00Z'),
  ('e1000000-0000-0000-0000-000000000804', 'c1000000-0000-0000-0000-000000000008', 'Signed POD', 'https://docs.example.com/L-24008/pod.pdf', true, '2026-11-20T19:30:00Z')
ON CONFLICT (id) DO NOTHING;
