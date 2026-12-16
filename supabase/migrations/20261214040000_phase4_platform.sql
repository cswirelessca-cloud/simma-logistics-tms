CREATE TABLE IF NOT EXISTS organizations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  slug text NOT NULL UNIQUE,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS organization_members (
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  role text NOT NULL DEFAULT 'member' CHECK (role IN ('owner','admin','dispatcher','driver','member')),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, user_id)
);

CREATE TABLE IF NOT EXISTS teams (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid REFERENCES organizations(id) ON DELETE CASCADE,
  name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS team_members (
  team_id uuid NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  PRIMARY KEY (team_id, user_id)
);

ALTER TABLE organizations ENABLE ROW LEVEL SECURITY;
ALTER TABLE organization_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE teams ENABLE ROW LEVEL SECURITY;
ALTER TABLE team_members ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Admins can manage organizations" ON organizations;
CREATE POLICY "Admins can manage organizations" ON organizations
  FOR ALL TO authenticated
  USING (has_role('admin'))
  WITH CHECK (has_role('admin'));

DROP POLICY IF EXISTS "Members can view organizations" ON organizations;
CREATE POLICY "Members can view organizations" ON organizations
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM organization_members m
      WHERE m.organization_id = organizations.id AND m.user_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS "Admins can manage organization members" ON organization_members;
CREATE POLICY "Admins can manage organization members" ON organization_members
  FOR ALL TO authenticated
  USING (has_role('admin'))
  WITH CHECK (has_role('admin'));

DROP POLICY IF EXISTS "Staff can view teams" ON teams;
CREATE POLICY "Staff can view teams" ON teams
  FOR ALL TO authenticated
  USING (has_role('admin') OR has_role('dispatcher'))
  WITH CHECK (has_role('admin') OR has_role('dispatcher'));

DROP POLICY IF EXISTS "Staff can view team members" ON team_members;
CREATE POLICY "Staff can view team members" ON team_members
  FOR ALL TO authenticated
  USING (has_role('admin') OR has_role('dispatcher'))
  WITH CHECK (has_role('admin') OR has_role('dispatcher'));

CREATE TABLE IF NOT EXISTS load_workflow_statuses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE,
  label text NOT NULL,
  sort_order integer NOT NULL DEFAULT 0,
  active boolean NOT NULL DEFAULT true,
  terminal boolean NOT NULL DEFAULT false
);

CREATE TABLE IF NOT EXISTS load_workflow_transitions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  from_status text NOT NULL REFERENCES load_workflow_statuses(code),
  to_status text NOT NULL REFERENCES load_workflow_statuses(code),
  requires_signature boolean NOT NULL DEFAULT false,
  requires_document boolean NOT NULL DEFAULT false,
  active boolean NOT NULL DEFAULT true,
  UNIQUE (from_status, to_status)
);

ALTER TABLE load_workflow_statuses ENABLE ROW LEVEL SECURITY;
ALTER TABLE load_workflow_transitions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Staff can manage workflow" ON load_workflow_statuses;
CREATE POLICY "Staff can manage workflow" ON load_workflow_statuses
  FOR ALL TO authenticated
  USING (has_role('admin') OR has_role('dispatcher'))
  WITH CHECK (has_role('admin') OR has_role('dispatcher'));

DROP POLICY IF EXISTS "Staff can manage transitions" ON load_workflow_transitions;
CREATE POLICY "Staff can manage transitions" ON load_workflow_transitions
  FOR ALL TO authenticated
  USING (has_role('admin') OR has_role('dispatcher'))
  WITH CHECK (has_role('admin') OR has_role('dispatcher'));

INSERT INTO load_workflow_statuses (code,label,sort_order,terminal)
VALUES
  ('Quoted','Quoted',1,false),
  ('Booked','Booked',2,false),
  ('At Pickup','At Pickup',3,false),
  ('In Transit','In Transit',4,false),
  ('At Border','At Border',5,false),
  ('Delivered','Delivered',6,false),
  ('POD Uploaded','POD Uploaded',7,false),
  ('Invoiced','Invoiced',8,true)
ON CONFLICT (code) DO NOTHING;

INSERT INTO load_workflow_transitions (from_status,to_status,requires_signature,requires_document)
VALUES
  ('Quoted','Booked',false,false),
  ('Booked','At Pickup',false,false),
  ('At Pickup','In Transit',false,true),
  ('In Transit','At Border',false,false),
  ('At Border','Delivered',true,true),
  ('Delivered','POD Uploaded',false,true),
  ('POD Uploaded','Invoiced',false,false)
ON CONFLICT (from_status,to_status) DO NOTHING;

CREATE TABLE IF NOT EXISTS custom_fields (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  entity_type text NOT NULL,
  field_key text NOT NULL,
  label text NOT NULL,
  field_type text NOT NULL CHECK (field_type IN ('text','number','date','boolean','select')),
  required boolean NOT NULL DEFAULT false,
  active boolean NOT NULL DEFAULT true,
  options jsonb NOT NULL DEFAULT '[]'::jsonb,
  UNIQUE (entity_type, field_key)
);

CREATE TABLE IF NOT EXISTS custom_field_values (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  field_id uuid NOT NULL REFERENCES custom_fields(id) ON DELETE CASCADE,
  entity_id uuid NOT NULL,
  value jsonb NOT NULL DEFAULT '{}'::jsonb,
  UNIQUE (field_id, entity_id)
);

ALTER TABLE custom_fields ENABLE ROW LEVEL SECURITY;
ALTER TABLE custom_field_values ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Staff can manage custom fields" ON custom_fields;
CREATE POLICY "Staff can manage custom fields" ON custom_fields
  FOR ALL TO authenticated
  USING (has_role('admin') OR has_role('dispatcher'))
  WITH CHECK (has_role('admin') OR has_role('dispatcher'));

DROP POLICY IF EXISTS "Staff can manage custom field values" ON custom_field_values;
CREATE POLICY "Staff can manage custom field values" ON custom_field_values
  FOR ALL TO authenticated
  USING (has_role('admin') OR has_role('dispatcher'))
  WITH CHECK (has_role('admin') OR has_role('dispatcher'));

CREATE TABLE IF NOT EXISTS api_keys (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  key_prefix text NOT NULL,
  key_hash text NOT NULL UNIQUE,
  scopes text[] NOT NULL DEFAULT ARRAY[]::text[],
  active boolean NOT NULL DEFAULT true,
  last_used_at timestamptz,
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE api_keys ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Admins can manage api keys" ON api_keys;
CREATE POLICY "Admins can manage api keys" ON api_keys
  FOR ALL TO authenticated
  USING (has_role('admin'))
  WITH CHECK (has_role('admin'));

CREATE TABLE IF NOT EXISTS webhook_endpoints (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  url text NOT NULL,
  secret text NOT NULL,
  event_types text[] NOT NULL DEFAULT ARRAY[]::text[],
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS webhook_deliveries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  endpoint_id uuid NOT NULL REFERENCES webhook_endpoints(id) ON DELETE CASCADE,
  event_type text NOT NULL,
  payload jsonb NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','sent','failed')),
  attempts integer NOT NULL DEFAULT 0,
  response_status integer,
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  delivered_at timestamptz
);

ALTER TABLE webhook_endpoints ENABLE ROW LEVEL SECURITY;
ALTER TABLE webhook_deliveries ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Admins can manage webhooks" ON webhook_endpoints;
CREATE POLICY "Admins can manage webhooks" ON webhook_endpoints
  FOR ALL TO authenticated
  USING (has_role('admin'))
  WITH CHECK (has_role('admin'));

DROP POLICY IF EXISTS "Admins can view webhook deliveries" ON webhook_deliveries;
CREATE POLICY "Admins can view webhook deliveries" ON webhook_deliveries
  FOR SELECT TO authenticated
  USING (has_role('admin'));

CREATE OR REPLACE FUNCTION enqueue_load_webhooks()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_event_type text;
BEGIN
  IF TG_OP = 'INSERT' THEN
    v_event_type := 'load.created';
  ELSE
    v_event_type := 'load.status_changed';
  END IF;

  INSERT INTO webhook_deliveries (
    endpoint_id,
    event_type,
    payload
  )
  SELECT
    w.id,
    v_event_type,
    jsonb_build_object(
      'event', v_event_type,
      'load_id', NEW.id,
      'load_number', NEW.load_number,
      'status', NEW.status,
      'occurred_at', now()
    )
  FROM webhook_endpoints w
  WHERE w.active = true
    AND (
      cardinality(w.event_types) = 0
      OR v_event_type = ANY(w.event_types)
    );

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS loads_enqueue_webhooks ON loads;
CREATE TRIGGER loads_enqueue_webhooks
AFTER INSERT OR UPDATE OF status, driver_id ON loads
FOR EACH ROW
EXECUTE FUNCTION enqueue_load_webhooks();
