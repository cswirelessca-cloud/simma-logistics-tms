CREATE TABLE IF NOT EXISTS vehicle_inspections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  truck_id uuid NOT NULL REFERENCES trucks(id) ON DELETE CASCADE,
  driver_id uuid REFERENCES drivers(id) ON DELETE SET NULL,
  odometer integer CHECK (odometer IS NULL OR odometer >= 0),
  passed boolean NOT NULL DEFAULT true,
  defects jsonb NOT NULL DEFAULT '[]'::jsonb,
  notes text,
  inspected_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS vehicle_inspections_truck_idx
  ON vehicle_inspections(truck_id, inspected_at DESC);

ALTER TABLE vehicle_inspections ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Staff can manage vehicle inspections" ON vehicle_inspections;
CREATE POLICY "Staff can manage vehicle inspections" ON vehicle_inspections
  FOR ALL TO authenticated
  USING (has_role('admin') OR has_role('dispatcher'))
  WITH CHECK (has_role('admin') OR has_role('dispatcher'));

DROP POLICY IF EXISTS "Drivers can view own vehicle inspections" ON vehicle_inspections;
CREATE POLICY "Drivers can view own vehicle inspections" ON vehicle_inspections
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM drivers d
      WHERE d.id = vehicle_inspections.driver_id AND d.user_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS "Drivers can add own vehicle inspections" ON vehicle_inspections;
CREATE POLICY "Drivers can add own vehicle inspections" ON vehicle_inspections
  FOR INSERT TO authenticated
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM drivers d
      WHERE d.id = vehicle_inspections.driver_id AND d.user_id = auth.uid()
    )
  );

CREATE TABLE IF NOT EXISTS fuel_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  truck_id uuid NOT NULL REFERENCES trucks(id) ON DELETE CASCADE,
  driver_id uuid REFERENCES drivers(id) ON DELETE SET NULL,
  load_id uuid REFERENCES loads(id) ON DELETE SET NULL,
  gallons numeric CHECK (gallons IS NULL OR gallons >= 0),
  liters numeric CHECK (liters IS NULL OR liters >= 0),
  amount numeric NOT NULL CHECK (amount >= 0),
  currency text NOT NULL DEFAULT 'USD' CHECK (currency IN ('USD','CAD')),
  odometer integer CHECK (odometer IS NULL OR odometer >= 0),
  station text,
  logged_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE fuel_logs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Staff can manage fuel logs" ON fuel_logs;
CREATE POLICY "Staff can manage fuel logs" ON fuel_logs
  FOR ALL TO authenticated
  USING (has_role('admin') OR has_role('dispatcher'))
  WITH CHECK (has_role('admin') OR has_role('dispatcher'));

DROP POLICY IF EXISTS "Drivers can manage own fuel logs" ON fuel_logs;
CREATE POLICY "Drivers can manage own fuel logs" ON fuel_logs
  FOR ALL TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM drivers d
      WHERE d.id = fuel_logs.driver_id AND d.user_id = auth.uid()
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM drivers d
      WHERE d.id = fuel_logs.driver_id AND d.user_id = auth.uid()
    )
  );

CREATE TABLE IF NOT EXISTS odometer_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  truck_id uuid NOT NULL REFERENCES trucks(id) ON DELETE CASCADE,
  driver_id uuid REFERENCES drivers(id) ON DELETE SET NULL,
  odometer integer NOT NULL CHECK (odometer >= 0),
  source text NOT NULL DEFAULT 'manual',
  recorded_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE odometer_logs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Staff can view odometer logs" ON odometer_logs;
CREATE POLICY "Staff can view odometer logs" ON odometer_logs
  FOR SELECT TO authenticated
  USING (has_role('admin') OR has_role('dispatcher'));

DROP POLICY IF EXISTS "Drivers can add own odometer logs" ON odometer_logs;
CREATE POLICY "Drivers can add own odometer logs" ON odometer_logs
  FOR INSERT TO authenticated
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM drivers d
      WHERE d.id = odometer_logs.driver_id AND d.user_id = auth.uid()
    )
  );

CREATE TABLE IF NOT EXISTS vehicle_papers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  truck_id uuid NOT NULL REFERENCES trucks(id) ON DELETE CASCADE,
  document_type text NOT NULL,
  file_url text,
  expiry_date date,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE vehicle_papers ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Staff can manage vehicle papers" ON vehicle_papers;
CREATE POLICY "Staff can manage vehicle papers" ON vehicle_papers
  FOR ALL TO authenticated
  USING (has_role('admin') OR has_role('dispatcher'))
  WITH CHECK (has_role('admin') OR has_role('dispatcher'));
