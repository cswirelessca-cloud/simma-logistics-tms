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

  IF NEW.corridor IN ('Domestic US','Domestic CA')
     AND (c.home_country IS NULL OR c.home_country NOT IN ('US','CA')) THEN
    RAISE EXCEPTION 'Carrier home country is required for domestic cabotage checks';
  ELSIF NEW.corridor = 'Domestic US' AND c.home_country = 'CA' THEN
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
