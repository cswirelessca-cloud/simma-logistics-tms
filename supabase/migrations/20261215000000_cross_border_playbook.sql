-- Cross-border carrier readiness, booking guardrails, clearances and closeout.

ALTER TABLE carriers
  ADD COLUMN IF NOT EXISTS home_country text,
  ADD COLUMN IF NOT EXISTS province_code text,
  ADD COLUMN IF NOT EXISTS nir_number text,
  ADD COLUMN IF NOT EXISTS nir_expiry_date date,
  ADD COLUMN IF NOT EXISTS provincial_authority_number text,
  ADD COLUMN IF NOT EXISTS scac_code text,
  ADD COLUMN IF NOT EXISTS canadian_carrier_code text,
  ADD COLUMN IF NOT EXISTS manifest_filing_party text,
  ADD COLUMN IF NOT EXISTS manifest_contact_name text,
  ADD COLUMN IF NOT EXISTS manifest_contact_email text,
  ADD COLUMN IF NOT EXISTS manifest_contact_phone text,
  ADD COLUMN IF NOT EXISTS manifest_authorized boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS barcode_process text,
  ADD COLUMN IF NOT EXISTS allows_hazmat boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS allows_agricultural boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS allows_bonded boolean NOT NULL DEFAULT false;

ALTER TABLE loads
  ADD COLUMN IF NOT EXISTS commodity_description text,
  ADD COLUMN IF NOT EXISTS commodity_category text NOT NULL DEFAULT 'general',
  ADD COLUMN IF NOT EXISTS customs_broker_name text,
  ADD COLUMN IF NOT EXISTS customs_broker_email text,
  ADD COLUMN IF NOT EXISTS customs_broker_phone text,
  ADD COLUMN IF NOT EXISTS port_of_entry text,
  ADD COLUMN IF NOT EXISTS border_delay_type text NOT NULL DEFAULT 'hourly',
  ADD COLUMN IF NOT EXISTS border_delay_rate numeric NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS border_delay_after_minutes integer NOT NULL DEFAULT 120,
  ADD COLUMN IF NOT EXISTS inspection_fee_payer text NOT NULL DEFAULT 'broker',
  ADD COLUMN IF NOT EXISTS border_crossed_at timestamptz,
  ADD COLUMN IF NOT EXISTS delivered_at timestamptz;

UPDATE loads l
SET delivered_at = COALESCE(
  (SELECT s.actual_arrival_time FROM load_stops s
   WHERE s.load_id = l.id AND s.stop_type = 'Delivery'
   ORDER BY s.stop_sequence DESC LIMIT 1),
  (SELECT min(d.uploaded_at) FROM documents d
   WHERE d.load_id = l.id AND d.doc_type = 'Signed POD')
)
WHERE l.status IN ('Delivered','POD Uploaded','Invoiced')
  AND l.delivered_at IS NULL
  AND (
    EXISTS (SELECT 1 FROM load_stops s WHERE s.load_id = l.id AND s.stop_type = 'Delivery' AND s.actual_arrival_time IS NOT NULL)
    OR EXISTS (SELECT 1 FROM documents d WHERE d.load_id = l.id AND d.doc_type = 'Signed POD')
  );

ALTER TABLE loads DROP CONSTRAINT IF EXISTS loads_status_check;
ALTER TABLE loads ADD CONSTRAINT loads_status_check
  CHECK (status IN ('Quoted','Booked','At Pickup','In Transit','At Pre-Border Stop','At Border','Crossed Border','Delivered','POD Uploaded','Invoiced'));
ALTER TABLE loads DROP CONSTRAINT IF EXISTS loads_border_delay_rate_check;
ALTER TABLE loads ADD CONSTRAINT loads_border_delay_rate_check
  CHECK (border_delay_rate >= 0);
ALTER TABLE loads DROP CONSTRAINT IF EXISTS loads_border_delay_minutes_check;
ALTER TABLE loads ADD CONSTRAINT loads_border_delay_minutes_check
  CHECK (border_delay_after_minutes >= 0);
ALTER TABLE loads DROP CONSTRAINT IF EXISTS loads_commodity_category_check;
ALTER TABLE loads ADD CONSTRAINT loads_commodity_category_check
  CHECK (commodity_category IN ('general','hazmat','agricultural','bonded'));
ALTER TABLE loads DROP CONSTRAINT IF EXISTS loads_border_delay_type_check;
ALTER TABLE loads ADD CONSTRAINT loads_border_delay_type_check
  CHECK (border_delay_type IN ('hourly','flat'));
ALTER TABLE loads DROP CONSTRAINT IF EXISTS loads_inspection_fee_payer_check;
ALTER TABLE loads ADD CONSTRAINT loads_inspection_fee_payer_check
  CHECK (inspection_fee_payer IN ('broker','shipper','carrier','other'));

ALTER TABLE load_stops DROP CONSTRAINT IF EXISTS load_stops_stop_type_check;
ALTER TABLE load_stops ADD CONSTRAINT load_stops_stop_type_check
  CHECK (stop_type IN ('Pickup','Pre-Border Staging','Border Crossing','Delivery'));

ALTER TABLE documents
  ADD COLUMN IF NOT EXISTS verified_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS verified_at timestamptz;
ALTER TABLE documents DROP CONSTRAINT IF EXISTS documents_doc_type_check;
ALTER TABLE documents ADD CONSTRAINT documents_doc_type_check
  CHECK (doc_type IN (
    'Rate Confirmation','BOL','Commercial Invoice','Customs Clearance','Signed POD',
    'PARS/PAPS Barcode Photo','Detention/Lumper Receipt','Inspection Evidence'
  ));

ALTER TABLE load_expenses
  ADD COLUMN IF NOT EXISTS approved_for_billing boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS approved_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS approved_at timestamptz;
ALTER TABLE load_expenses DROP CONSTRAINT IF EXISTS load_expenses_expense_type_check;
ALTER TABLE load_expenses ADD CONSTRAINT load_expenses_expense_type_check
  CHECK (expense_type IN ('Lumper','Scale','Tolls','Fuel','Repair','Detention'));

CREATE TABLE IF NOT EXISTS carrier_compliance_documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  carrier_id uuid NOT NULL REFERENCES carriers(id) ON DELETE CASCADE,
  document_type text NOT NULL CHECK (document_type IN (
    'Dispatch Agreement','Limited POA','US Authority','Canadian Authority',
    'Insurance Certificate','Other'
  )),
  file_path text NOT NULL,
  effective_on date,
  expires_on date,
  verified boolean NOT NULL DEFAULT false,
  verified_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  verified_at timestamptz,
  uploaded_by uuid REFERENCES auth.users(id) ON DELETE SET NULL DEFAULT auth.uid(),
  uploaded_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS carrier_compliance_documents_carrier_idx
  ON carrier_compliance_documents(carrier_id, document_type);
ALTER TABLE carrier_compliance_documents ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON carrier_compliance_documents TO authenticated;
DROP POLICY IF EXISTS "Staff can manage carrier compliance documents" ON carrier_compliance_documents;
CREATE POLICY "Staff can manage carrier compliance documents" ON carrier_compliance_documents
  FOR ALL TO authenticated
  USING (has_role('admin') OR has_role('dispatcher'))
  WITH CHECK (has_role('admin') OR has_role('dispatcher'));

CREATE TABLE IF NOT EXISTS carrier_cross_border_approvals (
  carrier_id uuid PRIMARY KEY REFERENCES carriers(id) ON DELETE CASCADE,
  approved_by uuid NOT NULL REFERENCES auth.users(id),
  approved_at timestamptz NOT NULL DEFAULT now(),
  override_reason text
);
ALTER TABLE carrier_cross_border_approvals ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON carrier_cross_border_approvals TO authenticated;
DROP POLICY IF EXISTS "Staff can view carrier cross-border approvals" ON carrier_cross_border_approvals;
CREATE POLICY "Staff can view carrier cross-border approvals" ON carrier_cross_border_approvals
  FOR SELECT TO authenticated
  USING (has_role('admin') OR has_role('dispatcher'));

CREATE TABLE IF NOT EXISTS load_clearances (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  load_id uuid NOT NULL REFERENCES loads(id) ON DELETE CASCADE,
  clearance_type text NOT NULL CHECK (clearance_type IN ('customs_entry','emanifest')),
  status text NOT NULL DEFAULT 'not_started'
    CHECK (status IN ('not_started','submitted','accepted','rejected','hold')),
  reference_number text,
  notes text,
  evidence_document_id uuid REFERENCES documents(id) ON DELETE SET NULL,
  updated_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (load_id, clearance_type)
);
CREATE INDEX IF NOT EXISTS load_clearances_load_idx ON load_clearances(load_id);
ALTER TABLE load_clearances ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON load_clearances TO authenticated;
DROP POLICY IF EXISTS "Staff can view load clearances" ON load_clearances;
CREATE POLICY "Staff can view load clearances" ON load_clearances
  FOR SELECT TO authenticated USING (has_role('admin') OR has_role('dispatcher'));
DROP POLICY IF EXISTS "Assigned drivers can view load clearances" ON load_clearances;
CREATE POLICY "Assigned drivers can view load clearances" ON load_clearances
  FOR SELECT TO authenticated USING (
    EXISTS (
      SELECT 1 FROM loads
      JOIN drivers ON drivers.id = loads.driver_id
      WHERE loads.id = load_clearances.load_id AND drivers.user_id = auth.uid()
    )
  );

CREATE TABLE IF NOT EXISTS border_incidents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  load_id uuid NOT NULL REFERENCES loads(id) ON DELETE CASCADE,
  incident_type text NOT NULL CHECK (incident_type IN ('secondary_inspection','customs_hold','other')),
  description text NOT NULL,
  started_at timestamptz NOT NULL DEFAULT now(),
  ended_at timestamptz,
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  resolved_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  resolved_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS border_incidents_load_idx ON border_incidents(load_id, started_at DESC);
ALTER TABLE border_incidents ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON border_incidents TO authenticated;
DROP POLICY IF EXISTS "Staff can view border incidents" ON border_incidents;
CREATE POLICY "Staff can view border incidents" ON border_incidents
  FOR SELECT TO authenticated USING (has_role('admin') OR has_role('dispatcher'));
DROP POLICY IF EXISTS "Assigned drivers can view border incidents" ON border_incidents;
CREATE POLICY "Assigned drivers can view border incidents" ON border_incidents
  FOR SELECT TO authenticated USING (
    EXISTS (
      SELECT 1 FROM loads
      JOIN drivers ON drivers.id = loads.driver_id
      WHERE loads.id = border_incidents.load_id AND drivers.user_id = auth.uid()
    )
  );

CREATE TABLE IF NOT EXISTS load_communications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  load_id uuid NOT NULL REFERENCES loads(id) ON DELETE CASCADE,
  recipient text NOT NULL,
  subject text NOT NULL,
  body text NOT NULL,
  communication_type text NOT NULL,
  status text NOT NULL DEFAULT 'drafted' CHECK (status IN ('drafted','sending','sent','failed')),
  provider_message_id text,
  error_message text,
  attempts integer NOT NULL DEFAULT 0,
  sent_at timestamptz,
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS load_communications_load_idx
  ON load_communications(load_id, created_at DESC);
ALTER TABLE load_communications ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT ON load_communications TO authenticated;
DROP POLICY IF EXISTS "Staff can view load communications" ON load_communications;
CREATE POLICY "Staff can view load communications" ON load_communications
  FOR SELECT TO authenticated USING (has_role('admin') OR has_role('dispatcher'));
DROP POLICY IF EXISTS "Staff can create load communications" ON load_communications;
CREATE POLICY "Staff can create load communications" ON load_communications
  FOR INSERT TO authenticated WITH CHECK (
    (has_role('admin') OR has_role('dispatcher')) AND created_by = auth.uid()
  );
GRANT SELECT, INSERT, UPDATE ON load_communications TO service_role;

CREATE TABLE IF NOT EXISTS load_billing_packets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  load_id uuid NOT NULL REFERENCES loads(id) ON DELETE CASCADE,
  carrier_id uuid NOT NULL REFERENCES carriers(id),
  carrier_invoice_id uuid REFERENCES carrier_invoices(id) ON DELETE SET NULL,
  packet_path text NOT NULL,
  recipient text,
  communication_id uuid REFERENCES load_communications(id) ON DELETE SET NULL,
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS load_billing_packets_load_idx
  ON load_billing_packets(load_id, created_at DESC);
ALTER TABLE load_billing_packets ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON load_billing_packets TO authenticated;
DROP POLICY IF EXISTS "Staff can view load billing packets" ON load_billing_packets;
CREATE POLICY "Staff can view load billing packets" ON load_billing_packets
  FOR SELECT TO authenticated USING (has_role('admin') OR has_role('dispatcher'));
GRANT SELECT, INSERT, UPDATE ON load_billing_packets TO service_role;
ALTER TABLE load_communications
  ADD COLUMN IF NOT EXISTS billing_packet_id uuid REFERENCES load_billing_packets(id) ON DELETE SET NULL;

INSERT INTO storage.buckets (id, name, file_size_limit, allowed_mime_types)
VALUES (
  'carrier-compliance-documents',
  'carrier-compliance-documents',
  52428800,
  ARRAY['image/jpeg','image/png','application/pdf']
)
ON CONFLICT (id) DO NOTHING;

DROP POLICY IF EXISTS "Staff can manage carrier compliance files" ON storage.objects;
CREATE POLICY "Staff can manage carrier compliance files" ON storage.objects
  FOR ALL TO authenticated
  USING (bucket_id = 'carrier-compliance-documents' AND (has_role('admin') OR has_role('dispatcher')))
  WITH CHECK (bucket_id = 'carrier-compliance-documents' AND (has_role('admin') OR has_role('dispatcher')));

CREATE OR REPLACE FUNCTION carrier_cross_border_issues(p_carrier_id uuid)
RETURNS text[]
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  c carriers%ROWTYPE;
  issues text[] := ARRAY[]::text[];
BEGIN
  SELECT * INTO c FROM carriers WHERE id = p_carrier_id;
  IF NOT FOUND THEN
    RETURN ARRAY['Carrier not found'];
  END IF;

  IF c.status <> 'active' THEN issues := array_append(issues, 'Carrier is not active'); END IF;
  IF c.home_country IS NULL OR c.home_country NOT IN ('US','CA') THEN issues := array_append(issues, 'Home country is required'); END IF;
  IF NULLIF(btrim(c.mc_number), '') IS NULL THEN issues := array_append(issues, 'MC number is missing'); END IF;
  IF NULLIF(btrim(c.dot_number), '') IS NULL THEN issues := array_append(issues, 'DOT number is missing'); END IF;
  IF c.mc_dot_expiry_date IS NULL OR c.mc_dot_expiry_date < current_date THEN
    issues := array_append(issues, 'MC/DOT authority expiry is missing or expired');
  END IF;
  IF c.insurance_expiry_date IS NULL OR c.insurance_expiry_date < current_date THEN
    issues := array_append(issues, 'Insurance is missing or expired');
  END IF;

  IF c.home_country = 'CA' THEN
    IF NULLIF(btrim(c.province_code), '') IS NULL THEN
      issues := array_append(issues, 'Carrier province is missing');
    ELSIF upper(c.province_code) = 'QC' THEN
      IF NULLIF(btrim(c.nir_number), '') IS NULL OR c.nir_expiry_date IS NULL OR c.nir_expiry_date < current_date THEN
        issues := array_append(issues, 'Quebec NIR is missing or expired');
      END IF;
    ELSIF upper(c.province_code) = 'ON' THEN
      IF NULLIF(btrim(c.cvor_number), '') IS NULL OR c.cvor_expiry_date IS NULL OR c.cvor_expiry_date < current_date THEN
        issues := array_append(issues, 'Ontario CVOR is missing or expired');
      END IF;
    ELSIF NULLIF(btrim(c.provincial_authority_number), '') IS NULL THEN
      issues := array_append(issues, 'Provincial authority number is missing');
    END IF;
  END IF;

  IF NULLIF(btrim(c.scac_code), '') IS NULL THEN issues := array_append(issues, 'SCAC is missing'); END IF;
  IF c.canadian_carrier_code IS NULL OR c.canadian_carrier_code !~ '^[A-Z0-9]{4}$' THEN
    issues := array_append(issues, 'Canadian carrier code must be four letters or digits');
  END IF;
  IF c.manifest_filing_party IS NULL OR c.manifest_filing_party NOT IN ('carrier','dispatcher','customs_broker') THEN
    issues := array_append(issues, 'eManifest filing party is not selected');
  END IF;
  IF NULLIF(btrim(c.manifest_contact_email), '') IS NULL THEN
    issues := array_append(issues, 'eManifest contact email is missing');
  END IF;
  IF c.manifest_filing_party = 'dispatcher' AND NOT c.manifest_authorized THEN
    issues := array_append(issues, 'Dispatcher eManifest authorization is not confirmed');
  END IF;
  IF NULLIF(btrim(c.barcode_process), '') IS NULL THEN
    issues := array_append(issues, 'PARS/PAPS barcode process is not documented');
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM carrier_compliance_documents d
    WHERE d.carrier_id = c.id AND d.document_type = 'Dispatch Agreement'
      AND d.verified AND (d.expires_on IS NULL OR d.expires_on >= current_date)
  ) THEN issues := array_append(issues, 'Verified dispatch agreement is missing'); END IF;
  IF NOT EXISTS (
    SELECT 1 FROM carrier_compliance_documents d
    WHERE d.carrier_id = c.id AND d.document_type = 'Limited POA'
      AND d.verified AND (d.expires_on IS NULL OR d.expires_on >= current_date)
  ) THEN issues := array_append(issues, 'Verified limited POA is missing'); END IF;
  IF NOT EXISTS (
    SELECT 1 FROM carrier_compliance_documents d
    WHERE d.carrier_id = c.id AND d.document_type = 'US Authority'
      AND d.verified AND (d.expires_on IS NULL OR d.expires_on >= current_date)
  ) THEN issues := array_append(issues, 'Verified US authority document is missing'); END IF;
  IF c.home_country = 'CA' AND NOT EXISTS (
    SELECT 1 FROM carrier_compliance_documents d
    WHERE d.carrier_id = c.id AND d.document_type = 'Canadian Authority'
      AND d.verified AND (d.expires_on IS NULL OR d.expires_on >= current_date)
  ) THEN issues := array_append(issues, 'Verified Canadian authority document is missing'); END IF;
  IF NOT EXISTS (
    SELECT 1 FROM carrier_compliance_documents d
    WHERE d.carrier_id = c.id AND d.document_type = 'Insurance Certificate'
      AND d.verified AND (d.expires_on IS NULL OR d.expires_on >= current_date)
  ) THEN issues := array_append(issues, 'Verified insurance certificate is missing'); END IF;

  RETURN issues;
END;
$$;

REVOKE EXECUTE ON FUNCTION carrier_cross_border_issues(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION carrier_cross_border_issues(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION get_carrier_cross_border_status(p_carrier_id uuid)
RETURNS TABLE(approved boolean, blockers text[], override_reason text, approved_at timestamptz)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    (a.carrier_id IS NOT NULL AND (
      cardinality(carrier_cross_border_issues(p_carrier_id)) = 0
      OR (
        a.override_reason IS NOT NULL
        AND NOT carrier_cross_border_issues(p_carrier_id) && ARRAY[
          'Carrier is not active',
          'Home country is required',
          'MC number is missing',
          'DOT number is missing',
          'MC/DOT authority expiry is missing or expired',
          'Insurance is missing or expired',
          'Ontario CVOR is missing or expired',
          'Quebec NIR is missing or expired',
          'Provincial authority number is missing'
        ]::text[]
      )
    )),
    carrier_cross_border_issues(p_carrier_id),
    a.override_reason,
    a.approved_at
  FROM (SELECT p_carrier_id AS carrier_id) q
  LEFT JOIN carrier_cross_border_approvals a ON a.carrier_id = q.carrier_id
  WHERE has_role('admin') OR has_role('dispatcher');
$$;

CREATE OR REPLACE FUNCTION set_carrier_cross_border_ready(
  p_carrier_id uuid,
  p_override_reason text DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_issues text[];
  c carriers%ROWTYPE;
BEGIN
  IF NOT (has_role('admin') OR has_role('dispatcher')) THEN RAISE EXCEPTION 'Not authorized'; END IF;
  SELECT * INTO c FROM carriers WHERE id = p_carrier_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Carrier not found'; END IF;
  v_issues := carrier_cross_border_issues(p_carrier_id);

  IF cardinality(v_issues) > 0 THEN
    IF NULLIF(btrim(p_override_reason), '') IS NULL OR NOT has_role('admin') THEN
      RAISE EXCEPTION 'Carrier readiness requirements are not met: %', array_to_string(v_issues, '; ');
    END IF;
    IF c.status <> 'active'
      OR c.home_country IS NULL OR c.home_country NOT IN ('US','CA')
      OR NULLIF(btrim(c.mc_number), '') IS NULL
      OR NULLIF(btrim(c.dot_number), '') IS NULL
      OR c.mc_dot_expiry_date IS NULL OR c.mc_dot_expiry_date < current_date
      OR c.insurance_expiry_date IS NULL OR c.insurance_expiry_date < current_date
      OR (c.home_country = 'CA' AND (
        (upper(c.province_code) = 'ON' AND (NULLIF(btrim(c.cvor_number), '') IS NULL OR c.cvor_expiry_date IS NULL OR c.cvor_expiry_date < current_date))
        OR (upper(c.province_code) = 'QC' AND (NULLIF(btrim(c.nir_number), '') IS NULL OR c.nir_expiry_date IS NULL OR c.nir_expiry_date < current_date))
        OR (c.province_code IS NULL)
        OR (upper(c.province_code) NOT IN ('ON','QC') AND NULLIF(btrim(c.provincial_authority_number), '') IS NULL)
      ))
    THEN
      RAISE EXCEPTION 'Legal authority and insurance requirements cannot be overridden';
    END IF;
  END IF;

  INSERT INTO carrier_cross_border_approvals(carrier_id, approved_by, approved_at, override_reason)
  VALUES (p_carrier_id, auth.uid(), now(), NULLIF(btrim(p_override_reason), ''))
  ON CONFLICT (carrier_id) DO UPDATE
    SET approved_by = EXCLUDED.approved_by,
        approved_at = EXCLUDED.approved_at,
        override_reason = EXCLUDED.override_reason;

  INSERT INTO audit_log(action, entity, entity_id, details)
  VALUES (
    'cross_border_readiness_approved',
    'carrier',
    p_carrier_id::text,
    jsonb_build_object('blockers', v_issues, 'override_reason', NULLIF(btrim(p_override_reason), ''))
  );
END;
$$;
REVOKE EXECUTE ON FUNCTION get_carrier_cross_border_status(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION get_carrier_cross_border_status(uuid) TO authenticated;
REVOKE EXECUTE ON FUNCTION set_carrier_cross_border_ready(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION set_carrier_cross_border_ready(uuid, text) TO authenticated;

CREATE OR REPLACE FUNCTION verify_carrier_compliance_document(
  p_document_id uuid,
  p_verified boolean
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_carrier_id uuid;
BEGIN
  IF NOT (has_role('admin') OR has_role('dispatcher')) THEN RAISE EXCEPTION 'Not authorized'; END IF;
  UPDATE carrier_compliance_documents
  SET verified = p_verified,
      verified_by = CASE WHEN p_verified THEN auth.uid() ELSE NULL END,
      verified_at = CASE WHEN p_verified THEN now() ELSE NULL END
  WHERE id = p_document_id
  RETURNING carrier_id INTO v_carrier_id;
  IF v_carrier_id IS NULL THEN RAISE EXCEPTION 'Carrier document not found'; END IF;
  INSERT INTO audit_log(action, entity, entity_id, details)
  VALUES (
    CASE WHEN p_verified THEN 'carrier_document_verified' ELSE 'carrier_document_unverified' END,
    'carrier',
    v_carrier_id::text,
    jsonb_build_object('document_id', p_document_id)
  );
END;
$$;
REVOKE EXECUTE ON FUNCTION verify_carrier_compliance_document(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION verify_carrier_compliance_document(uuid, boolean) TO authenticated;

CREATE OR REPLACE FUNCTION invalidate_carrier_cross_border_approval()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_carrier_id uuid;
BEGIN
  IF TG_TABLE_NAME = 'carriers' THEN
    v_carrier_id := COALESCE(NEW.id, OLD.id);
  ELSE
    v_carrier_id := COALESCE(NEW.carrier_id, OLD.carrier_id);
  END IF;
  DELETE FROM carrier_cross_border_approvals WHERE carrier_id = v_carrier_id;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS carrier_profile_invalidates_cross_border_approval ON carriers;
CREATE TRIGGER carrier_profile_invalidates_cross_border_approval
AFTER UPDATE ON carriers
FOR EACH ROW EXECUTE FUNCTION invalidate_carrier_cross_border_approval();
DROP TRIGGER IF EXISTS carrier_document_invalidates_cross_border_approval ON carrier_compliance_documents;
CREATE TRIGGER carrier_document_invalidates_cross_border_approval
AFTER INSERT OR UPDATE OR DELETE ON carrier_compliance_documents
FOR EACH ROW EXECUTE FUNCTION invalidate_carrier_cross_border_approval();

CREATE OR REPLACE FUNCTION validate_cross_border_booking()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  c carriers%ROWTYPE;
  v_issues text[];
BEGIN
  SELECT * INTO c FROM carriers WHERE id = NEW.carrier_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Carrier not found'; END IF;

  IF NEW.corridor = 'Domestic US' AND c.home_country = 'CA' THEN
    RAISE EXCEPTION 'Cabotage guard: a Canadian carrier cannot be assigned a domestic US load';
  ELSIF NEW.corridor = 'Domestic CA' AND c.home_country = 'US' THEN
    RAISE EXCEPTION 'Cabotage guard: a US carrier cannot be assigned a domestic Canadian load';
  END IF;

  IF NEW.corridor IN ('CA -> US','US -> CA') THEN
    v_issues := carrier_cross_border_issues(NEW.carrier_id);
    IF cardinality(v_issues) > 0 THEN
      RAISE EXCEPTION 'Carrier is not cross-border ready: %', array_to_string(v_issues, '; ');
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM carrier_cross_border_approvals a
      WHERE a.carrier_id = NEW.carrier_id
    ) THEN
      RAISE EXCEPTION 'Carrier must be approved for cross-border dispatch before booking';
    END IF;
  END IF;

  IF NEW.commodity_category = 'hazmat' AND NOT c.allows_hazmat THEN
    RAISE EXCEPTION 'Carrier is not approved for hazardous materials';
  ELSIF NEW.commodity_category = 'agricultural' AND NOT c.allows_agricultural THEN
    RAISE EXCEPTION 'Carrier is not approved for agricultural freight';
  ELSIF NEW.commodity_category = 'bonded' AND NOT c.allows_bonded THEN
    RAISE EXCEPTION 'Carrier is not approved for bonded freight';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS loads_validate_cross_border_booking ON loads;
CREATE TRIGGER loads_validate_cross_border_booking
BEFORE INSERT OR UPDATE OF carrier_id, corridor, commodity_category ON loads
FOR EACH ROW EXECUTE FUNCTION validate_cross_border_booking();

CREATE OR REPLACE FUNCTION save_load_with_stops_playbook(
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
  v_category text;
BEGIN
  IF NOT (has_role('admin') OR has_role('dispatcher')) THEN RAISE EXCEPTION 'Not authorized'; END IF;
  v_category := COALESCE(NULLIF(p_load->>'commodity_category', ''), 'general');
  IF v_category NOT IN ('general','hazmat','agricultural','bonded') THEN
    RAISE EXCEPTION 'Invalid commodity category';
  END IF;

  v_load_id := save_load_with_stops(p_load_id, p_load, p_stops);
  UPDATE loads SET
    commodity_description = NULLIF(btrim(p_load->>'commodity_description'), ''),
    commodity_category = v_category,
    customs_broker_name = NULLIF(btrim(p_load->>'customs_broker_name'), ''),
    customs_broker_email = NULLIF(btrim(p_load->>'customs_broker_email'), ''),
    customs_broker_phone = NULLIF(btrim(p_load->>'customs_broker_phone'), ''),
    port_of_entry = NULLIF(btrim(p_load->>'port_of_entry'), ''),
    border_delay_type = COALESCE(NULLIF(p_load->>'border_delay_type', ''), 'hourly'),
    border_delay_rate = COALESCE(NULLIF(p_load->>'border_delay_rate', '')::numeric, 0),
    border_delay_after_minutes = COALESCE(NULLIF(p_load->>'border_delay_after_minutes', '')::integer, 120),
    inspection_fee_payer = COALESCE(NULLIF(p_load->>'inspection_fee_payer', ''), 'broker')
  WHERE id = v_load_id;
  RETURN v_load_id;
END;
$$;
REVOKE EXECUTE ON FUNCTION save_load_with_stops_playbook(uuid, jsonb, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION save_load_with_stops_playbook(uuid, jsonb, jsonb) TO authenticated;

CREATE OR REPLACE FUNCTION verify_load_document(
  p_document_id uuid,
  p_verified boolean
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_load_id uuid;
BEGIN
  IF NOT (has_role('admin') OR has_role('dispatcher')) THEN RAISE EXCEPTION 'Not authorized'; END IF;
  UPDATE documents
  SET verified = p_verified,
      verified_by = CASE WHEN p_verified THEN auth.uid() ELSE NULL END,
      verified_at = CASE WHEN p_verified THEN now() ELSE NULL END
  WHERE id = p_document_id
  RETURNING load_id INTO v_load_id;
  IF v_load_id IS NULL THEN RAISE EXCEPTION 'Document not found'; END IF;
  INSERT INTO audit_log(action, entity, entity_id, details)
  VALUES (
    CASE WHEN p_verified THEN 'load_document_verified' ELSE 'load_document_unverified' END,
    'document',
    p_document_id::text,
    jsonb_build_object('load_id', v_load_id)
  );
END;
$$;
REVOKE EXECUTE ON FUNCTION verify_load_document(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION verify_load_document(uuid, boolean) TO authenticated;

CREATE OR REPLACE FUNCTION add_load_document(
  p_load_id uuid,
  p_doc_type text,
  p_file_path text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_driver_id uuid;
  v_is_staff boolean := has_role('admin') OR has_role('dispatcher');
BEGIN
  SELECT driver_id INTO v_driver_id FROM loads WHERE id = p_load_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Load not found'; END IF;
  IF NOT v_is_staff AND NOT EXISTS (
    SELECT 1 FROM drivers WHERE id = v_driver_id AND user_id = auth.uid()
  ) THEN
    RAISE EXCEPTION 'Not authorized';
  END IF;
  IF p_doc_type NOT IN (
    'BOL','Commercial Invoice','Customs Clearance','Signed POD',
    'PARS/PAPS Barcode Photo','Detention/Lumper Receipt','Inspection Evidence'
  ) THEN
    RAISE EXCEPTION 'Invalid document type';
  END IF;
  IF split_part(p_file_path, '/', 1) <> p_load_id::text THEN
    RAISE EXCEPTION 'Document path must be inside this load folder';
  END IF;
  INSERT INTO documents(load_id, doc_type, file_url, verified, uploaded_at)
  VALUES (p_load_id, p_doc_type, p_file_path, false, now());
END;
$$;
REVOKE EXECUTE ON FUNCTION add_load_document(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION add_load_document(uuid, text, text) TO authenticated;

CREATE OR REPLACE FUNCTION approve_load_expense_for_billing(
  p_expense_id uuid,
  p_approved boolean
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT (has_role('admin') OR has_role('dispatcher')) THEN RAISE EXCEPTION 'Not authorized'; END IF;
  UPDATE load_expenses
  SET approved_for_billing = p_approved,
      approved_by = CASE WHEN p_approved THEN auth.uid() ELSE NULL END,
      approved_at = CASE WHEN p_approved THEN now() ELSE NULL END
  WHERE id = p_expense_id AND expense_type IN ('Detention','Lumper');
  IF NOT FOUND THEN RAISE EXCEPTION 'Detention/lumper expense not found'; END IF;
END;
$$;
REVOKE EXECUTE ON FUNCTION approve_load_expense_for_billing(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION approve_load_expense_for_billing(uuid, boolean) TO authenticated;

CREATE OR REPLACE FUNCTION update_load_clearance(
  p_load_id uuid,
  p_clearance_type text,
  p_status text,
  p_reference_number text DEFAULT NULL,
  p_notes text DEFAULT NULL,
  p_evidence_document_id uuid DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT (has_role('admin') OR has_role('dispatcher')) THEN RAISE EXCEPTION 'Not authorized'; END IF;
  IF p_clearance_type NOT IN ('customs_entry','emanifest') THEN RAISE EXCEPTION 'Invalid clearance type'; END IF;
  IF p_status NOT IN ('not_started','submitted','accepted','rejected','hold') THEN RAISE EXCEPTION 'Invalid clearance status'; END IF;
  IF NOT EXISTS (SELECT 1 FROM loads WHERE id = p_load_id AND corridor IN ('CA -> US','US -> CA')) THEN
    RAISE EXCEPTION 'Cross-border load not found';
  END IF;
  IF p_status = 'accepted' AND p_evidence_document_id IS NULL THEN
    RAISE EXCEPTION 'Accepted clearance requires a linked evidence document';
  END IF;
  IF p_evidence_document_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM documents
    WHERE id = p_evidence_document_id AND load_id = p_load_id AND verified = true
  ) THEN
    RAISE EXCEPTION 'Clearance evidence must be verified and belong to this load';
  END IF;

  INSERT INTO load_clearances(
    load_id, clearance_type, status, reference_number, notes,
    evidence_document_id, updated_by, updated_at
  ) VALUES (
    p_load_id, p_clearance_type, p_status,
    NULLIF(btrim(p_reference_number), ''),
    NULLIF(btrim(p_notes), ''),
    p_evidence_document_id, auth.uid(), now()
  )
  ON CONFLICT (load_id, clearance_type) DO UPDATE SET
    status = EXCLUDED.status,
    reference_number = EXCLUDED.reference_number,
    notes = EXCLUDED.notes,
    evidence_document_id = EXCLUDED.evidence_document_id,
    updated_by = EXCLUDED.updated_by,
    updated_at = EXCLUDED.updated_at;

  INSERT INTO audit_log(action, entity, entity_id, details)
  VALUES (
    'border_clearance_updated',
    'load',
    p_load_id::text,
    jsonb_build_object('clearance_type', p_clearance_type, 'status', p_status, 'reference_number', p_reference_number)
  );
END;
$$;
REVOKE EXECUTE ON FUNCTION update_load_clearance(uuid, text, text, text, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION update_load_clearance(uuid, text, text, text, text, uuid) TO authenticated;

CREATE OR REPLACE FUNCTION record_border_incident(
  p_load_id uuid,
  p_incident_type text,
  p_description text,
  p_resolve boolean DEFAULT false,
  p_incident_id uuid DEFAULT NULL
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
  SELECT driver_id INTO v_driver_id FROM loads WHERE id = p_load_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Load not found'; END IF;
  IF NOT (
    has_role('admin') OR has_role('dispatcher')
    OR EXISTS (SELECT 1 FROM drivers WHERE id = v_driver_id AND user_id = auth.uid())
  ) THEN RAISE EXCEPTION 'Not authorized'; END IF;
  IF p_incident_type NOT IN ('secondary_inspection','customs_hold','other') THEN
    RAISE EXCEPTION 'Invalid incident type';
  END IF;

  IF p_resolve THEN
    IF NOT (has_role('admin') OR has_role('dispatcher')) THEN RAISE EXCEPTION 'Only dispatch can resolve an incident'; END IF;
    UPDATE border_incidents
    SET ended_at = now(), resolved_at = now(), resolved_by = auth.uid()
    WHERE id = p_incident_id AND load_id = p_load_id AND ended_at IS NULL
    RETURNING id INTO v_id;
    IF v_id IS NULL THEN RAISE EXCEPTION 'Open incident not found'; END IF;
  ELSE
    IF NULLIF(btrim(p_description), '') IS NULL THEN RAISE EXCEPTION 'Incident description is required'; END IF;
    INSERT INTO border_incidents(load_id, incident_type, description, created_by)
    VALUES (p_load_id, p_incident_type, btrim(p_description), auth.uid())
    RETURNING id INTO v_id;
  END IF;
  RETURN v_id;
END;
$$;
REVOKE EXECUTE ON FUNCTION record_border_incident(uuid, text, text, boolean, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION record_border_incident(uuid, text, text, boolean, uuid) TO authenticated;

CREATE OR REPLACE FUNCTION save_load_billing_packet(
  p_load_id uuid,
  p_packet_path text,
  p_recipient text DEFAULT NULL,
  p_carrier_invoice_id uuid DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_packet_id uuid;
  v_carrier_id uuid;
  v_load_number text;
BEGIN
  IF NOT (has_role('admin') OR has_role('dispatcher')) THEN RAISE EXCEPTION 'Not authorized'; END IF;
  IF NULLIF(btrim(p_packet_path), '') IS NULL OR split_part(p_packet_path, '/', 1) <> p_load_id::text THEN
    RAISE EXCEPTION 'Billing packet path must be inside this load folder';
  END IF;
  SELECT carrier_id, load_number INTO v_carrier_id, v_load_number FROM loads WHERE id = p_load_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Load not found'; END IF;
  IF p_carrier_invoice_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM carrier_invoices invoice
    WHERE invoice.id = p_carrier_invoice_id
      AND invoice.carrier_id = v_carrier_id
      AND v_load_number = ANY(regexp_split_to_array(invoice.load_numbers, ',[[:space:]]*'))
  ) THEN
    RAISE EXCEPTION 'Selected carrier invoice does not include this load';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM documents WHERE load_id = p_load_id AND doc_type = 'Rate Confirmation' AND verified)
    OR NOT EXISTS (SELECT 1 FROM documents WHERE load_id = p_load_id AND doc_type = 'BOL' AND verified)
    OR NOT EXISTS (SELECT 1 FROM documents WHERE load_id = p_load_id AND doc_type = 'Signed POD' AND verified)
  THEN
    RAISE EXCEPTION 'Verified Rate Confirmation, BOL and Signed POD are required before packet generation';
  END IF;
  IF EXISTS (
    SELECT 1 FROM load_expenses
    WHERE load_id = p_load_id AND approved_for_billing
      AND expense_type IN ('Detention','Lumper') AND receipt_path IS NULL
  ) THEN
    RAISE EXCEPTION 'An approved detention/lumper expense is missing its receipt';
  END IF;

  INSERT INTO load_billing_packets(
    load_id, carrier_id, carrier_invoice_id, packet_path, recipient, created_by
  )
  VALUES (
    p_load_id, v_carrier_id, p_carrier_invoice_id, p_packet_path,
    NULLIF(btrim(p_recipient), ''), auth.uid()
  )
  RETURNING id INTO v_packet_id;
  RETURN v_packet_id;
END;
$$;
REVOKE EXECUTE ON FUNCTION save_load_billing_packet(uuid, text, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION save_load_billing_packet(uuid, text, text, uuid) TO authenticated;

CREATE OR REPLACE FUNCTION advance_load_status(
  p_load_id uuid,
  p_new_status text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_driver_id uuid;
  v_corridor text;
  v_current_status text;
BEGIN
  SELECT driver_id, corridor, status
  INTO v_driver_id, v_corridor, v_current_status
  FROM loads WHERE id = p_load_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Load not found'; END IF;

  IF NOT (has_role('admin') OR has_role('dispatcher')) THEN
    IF NOT EXISTS (SELECT 1 FROM drivers WHERE id = v_driver_id AND user_id = auth.uid()) THEN
      RAISE EXCEPTION 'Not authorized';
    END IF;
  END IF;

  IF p_new_status = 'At Pickup' AND v_current_status NOT IN ('Quoted','Booked') THEN
    RAISE EXCEPTION 'Load must be booked before pickup';
  ELSIF p_new_status = 'In Transit' AND v_current_status <> 'At Pickup' THEN
    RAISE EXCEPTION 'Load must be at pickup before departure';
  ELSIF p_new_status = 'In Transit' AND v_corridor IN ('CA -> US','US -> CA') AND (
    NOT EXISTS (SELECT 1 FROM documents WHERE load_id = p_load_id AND doc_type = 'BOL' AND verified)
    OR NOT EXISTS (SELECT 1 FROM documents WHERE load_id = p_load_id AND doc_type = 'Commercial Invoice' AND verified)
    OR NOT EXISTS (SELECT 1 FROM documents WHERE load_id = p_load_id AND doc_type = 'PARS/PAPS Barcode Photo' AND verified)
  ) THEN
    RAISE EXCEPTION 'Dispatch must verify the BOL, commercial invoice and barcode photo before departure';
  ELSIF p_new_status = 'At Pre-Border Stop' THEN
    IF v_corridor NOT IN ('CA -> US','US -> CA') OR v_current_status <> 'In Transit'
      OR NOT EXISTS (SELECT 1 FROM load_stops WHERE load_id = p_load_id AND stop_type = 'Pre-Border Staging')
    THEN
      RAISE EXCEPTION 'A pre-border staging stop must be recorded before staging';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM documents WHERE load_id = p_load_id AND doc_type = 'Rate Confirmation' AND verified)
      OR NOT EXISTS (SELECT 1 FROM documents WHERE load_id = p_load_id AND doc_type = 'BOL' AND verified)
      OR NOT EXISTS (SELECT 1 FROM documents WHERE load_id = p_load_id AND doc_type = 'Commercial Invoice' AND verified)
      OR NOT EXISTS (SELECT 1 FROM documents WHERE load_id = p_load_id AND doc_type = 'PARS/PAPS Barcode Photo' AND verified)
    THEN
      RAISE EXCEPTION 'Required border documents must be verified before staging';
    END IF;
  ELSIF p_new_status = 'At Border' THEN
    IF v_corridor NOT IN ('CA -> US','US -> CA') OR v_current_status <> 'At Pre-Border Stop' THEN
      RAISE EXCEPTION 'The driver must stage before approaching the border';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM load_clearances
      WHERE load_id = p_load_id AND clearance_type = 'customs_entry' AND status = 'accepted'
    ) OR NOT EXISTS (
      SELECT 1 FROM load_clearances
      WHERE load_id = p_load_id AND clearance_type = 'emanifest' AND status = 'accepted'
    ) THEN
      RAISE EXCEPTION 'Customs entry and eManifest must both be accepted before leaving staging';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM documents WHERE load_id = p_load_id AND doc_type = 'Rate Confirmation' AND verified)
      OR NOT EXISTS (SELECT 1 FROM documents WHERE load_id = p_load_id AND doc_type = 'BOL' AND verified)
      OR NOT EXISTS (SELECT 1 FROM documents WHERE load_id = p_load_id AND doc_type = 'Commercial Invoice' AND verified)
      OR NOT EXISTS (SELECT 1 FROM documents WHERE load_id = p_load_id AND doc_type = 'PARS/PAPS Barcode Photo' AND verified)
    THEN
      RAISE EXCEPTION 'Required border documents must be verified before approaching the border';
    END IF;
  ELSIF p_new_status = 'Crossed Border' THEN
    IF v_corridor NOT IN ('CA -> US','US -> CA') OR v_current_status <> 'At Border' THEN
      RAISE EXCEPTION 'Load must be at the border before crossing';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM load_clearances
      WHERE load_id = p_load_id AND clearance_type = 'customs_entry' AND status = 'accepted'
    ) OR NOT EXISTS (
      SELECT 1 FROM load_clearances
      WHERE load_id = p_load_id AND clearance_type = 'emanifest' AND status = 'accepted'
    ) THEN
      RAISE EXCEPTION 'Customs entry and eManifest must both be accepted before crossing';
    END IF;
    IF NULLIF((SELECT pars_paps_number FROM loads WHERE id = p_load_id), '') IS NULL
      OR NOT EXISTS (SELECT 1 FROM documents WHERE load_id = p_load_id AND doc_type = 'Rate Confirmation' AND verified)
      OR NOT EXISTS (SELECT 1 FROM documents WHERE load_id = p_load_id AND doc_type = 'BOL' AND verified)
      OR NOT EXISTS (SELECT 1 FROM documents WHERE load_id = p_load_id AND doc_type = 'Commercial Invoice' AND verified)
      OR NOT EXISTS (SELECT 1 FROM documents WHERE load_id = p_load_id AND doc_type = 'PARS/PAPS Barcode Photo' AND verified)
    THEN
      RAISE EXCEPTION 'Verified rate confirmation, BOL, commercial invoice, barcode photo and PARS/PAPS number are required';
    END IF;
  ELSIF p_new_status = 'Delivered' THEN
    IF (v_corridor IN ('CA -> US','US -> CA') AND v_current_status <> 'Crossed Border')
      OR (v_corridor NOT IN ('CA -> US','US -> CA') AND v_current_status <> 'In Transit')
    THEN
      RAISE EXCEPTION 'Load is not ready for delivery';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM documents WHERE load_id = p_load_id AND doc_type = 'Signed POD'
    ) THEN
      RAISE EXCEPTION 'A signed POD is required before delivery can be recorded';
    END IF;
  ELSE
    RAISE EXCEPTION 'Invalid status transition';
  END IF;

  PERFORM set_config('app.allow_load_status_advance', 'true', true);
  UPDATE loads
  SET status = p_new_status,
      border_crossed_at = CASE WHEN p_new_status = 'Crossed Border' THEN now() ELSE border_crossed_at END,
      delivered_at = CASE WHEN p_new_status = 'Delivered' THEN now() ELSE delivered_at END
  WHERE id = p_load_id;
END;
$$;

CREATE OR REPLACE FUNCTION set_load_stop_actual_time(
  p_load_id uuid,
  p_stop_type text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_driver_id uuid;
BEGIN
  SELECT id INTO v_driver_id FROM drivers WHERE user_id = auth.uid();
  IF v_driver_id IS NULL THEN
    IF NOT (has_role('admin') OR has_role('dispatcher')) THEN RAISE EXCEPTION 'Not authorized'; END IF;
  ELSIF NOT EXISTS (
    SELECT 1 FROM loads WHERE id = p_load_id AND driver_id = v_driver_id
  ) THEN
    RAISE EXCEPTION 'Not authorized';
  END IF;

  IF p_stop_type NOT IN ('Pickup','Pre-Border Staging','Border Crossing','Delivery') THEN
    RAISE EXCEPTION 'Invalid stop type';
  END IF;
  UPDATE load_stops
  SET actual_arrival_time = now()
  WHERE load_id = p_load_id
    AND stop_type = p_stop_type
    AND actual_arrival_time IS NULL;
END;
$$;

CREATE OR REPLACE FUNCTION protect_load_status_transition()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.status IS DISTINCT FROM OLD.status
    AND COALESCE(current_setting('app.allow_load_status_advance', true), '') <> 'true'
  THEN
    IF NEW.status = 'Invoiced' AND (has_role('admin') OR has_role('dispatcher')) THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'Load statuses must be changed through the authorized status workflow';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS loads_protect_status_transition ON loads;
CREATE TRIGGER loads_protect_status_transition
BEFORE UPDATE OF status ON loads
FOR EACH ROW EXECUTE FUNCTION protect_load_status_transition();

REVOKE EXECUTE ON FUNCTION advance_load_status(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION advance_load_status(uuid, text) TO authenticated;
REVOKE EXECUTE ON FUNCTION set_load_stop_actual_time(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION set_load_stop_actual_time(uuid, text) TO authenticated;

CREATE OR REPLACE FUNCTION generate_weekly_carrier_invoice(
  p_carrier_id uuid,
  p_currency text,
  p_week_start date
) RETURNS carrier_invoices
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_carrier carriers;
  v_load loads%ROWTYPE;
  v_total numeric := 0;
  v_count integer := 0;
  v_updated integer := 0;
  v_numbers text[] := ARRAY[]::text[];
  v_load_ids uuid[] := ARRAY[]::uuid[];
  v_try integer := 0;
  v_seq integer;
  v_year text := to_char(now(), 'YYYY');
  v_invoice carrier_invoices;
BEGIN
  IF NOT (has_role('admin') OR has_role('dispatcher')) THEN
    RAISE EXCEPTION 'Not authorized';
  END IF;
  IF p_currency IS NULL OR p_currency NOT IN ('USD','CAD') THEN
    RAISE EXCEPTION 'Invalid currency';
  END IF;
  IF p_week_start IS NULL
     OR extract(isodow FROM p_week_start) <> 1
     OR p_week_start > current_date THEN
    RAISE EXCEPTION 'Choose a Monday on or before the current date';
  END IF;

  SELECT * INTO v_carrier FROM carriers WHERE id = p_carrier_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Carrier not found';
  END IF;
  IF v_carrier.ownership_type <> 'third_party_carrier' OR v_carrier.dispatch_fee_percent <= 0 THEN
    RAISE EXCEPTION 'This carrier is not billable';
  END IF;

  FOR v_load IN
    SELECT * FROM loads
    WHERE carrier_id = p_carrier_id
      AND currency = p_currency
      AND status = 'POD Uploaded'
      AND delivered_at >= p_week_start::timestamptz
      AND delivered_at < (p_week_start + 7)::timestamptz
    ORDER BY load_number
    FOR UPDATE
  LOOP
    v_total := v_total + v_load.gross_rate * v_carrier.dispatch_fee_percent / 100;
    v_count := v_count + 1;
    v_numbers := array_append(v_numbers, v_load.load_number);
    v_load_ids := array_append(v_load_ids, v_load.id);
  END LOOP;

  IF v_count = 0 THEN
    RAISE EXCEPTION 'No completed loads are waiting to be billed for this carrier, currency and week';
  END IF;
  v_total := round(v_total, 2);

  WHILE v_try < 5 LOOP
    v_try := v_try + 1;
    BEGIN
      SELECT count(*) + 1 INTO v_seq
      FROM carrier_invoices
      WHERE invoice_number LIKE 'CI-' || v_year || '-%';

      INSERT INTO carrier_invoices (
        carrier_id, invoice_number, currency, total_dispatch_fee,
        load_count, load_numbers, status, period_start, period_end
      ) VALUES (
        p_carrier_id, 'CI-' || v_year || '-' || lpad(v_seq::text, 4, '0'),
        p_currency, v_total, v_count, array_to_string(v_numbers, ', '),
        'issued', p_week_start, p_week_start + 6
      ) RETURNING * INTO v_invoice;
      EXIT;
    EXCEPTION WHEN unique_violation THEN
      IF v_try = 5 THEN
        RAISE EXCEPTION 'Could not allocate an invoice number. Try again.';
      END IF;
    END;
  END LOOP;

  UPDATE loads SET status = 'Invoiced'
  WHERE id = ANY(v_load_ids) AND status = 'POD Uploaded';
  GET DIAGNOSTICS v_updated = ROW_COUNT;
  IF v_updated <> v_count THEN
    RAISE EXCEPTION 'Loads changed while the weekly invoice was being generated';
  END IF;

  INSERT INTO audit_log (action, entity, entity_id, details)
  VALUES (
    'generate_weekly_carrier_invoice', 'carrier_invoices', v_invoice.id::text,
    jsonb_build_object(
      'invoice_number', v_invoice.invoice_number,
      'carrier_id', p_carrier_id,
      'currency', p_currency,
      'period_start', p_week_start,
      'period_end', p_week_start + 6,
      'total', v_total,
      'loads', v_count
    )
  );
  RETURN v_invoice;
END;
$$;
REVOKE EXECUTE ON FUNCTION generate_weekly_carrier_invoice(uuid, text, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION generate_weekly_carrier_invoice(uuid, text, date) TO authenticated;
