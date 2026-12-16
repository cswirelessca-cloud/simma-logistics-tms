CREATE OR REPLACE FUNCTION restore_settlement_expenses_after_void()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF OLD.status IS DISTINCT FROM 'void' AND NEW.status = 'void' THEN
    UPDATE load_expenses e
    SET synced_to_settlement = false
    FROM loads l
    WHERE e.load_id = l.id
      AND l.load_number = ANY(regexp_split_to_array(NEW.load_numbers, ',[[:space:]]*'))
      AND e.synced_to_settlement
      AND NOT e.reimbursable_by_broker;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS driver_settlements_restore_expenses_after_void ON driver_settlements;
CREATE TRIGGER driver_settlements_restore_expenses_after_void
AFTER UPDATE OF status ON driver_settlements
FOR EACH ROW
WHEN (OLD.status IS DISTINCT FROM NEW.status AND NEW.status = 'void')
EXECUTE FUNCTION restore_settlement_expenses_after_void();

CREATE OR REPLACE FUNCTION prevent_financial_void_with_overlap()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_load_numbers text[] := regexp_split_to_array(NEW.load_numbers, ',[[:space:]]*');
BEGIN
  IF NEW.status IS DISTINCT FROM OLD.status AND NEW.status = 'void' THEN
    IF TG_TABLE_NAME = 'carrier_invoices' THEN
      IF EXISTS (
        SELECT 1 FROM carrier_invoices other_invoice
        WHERE other_invoice.id <> NEW.id
          AND other_invoice.status <> 'void'
          AND regexp_split_to_array(other_invoice.load_numbers, ',[[:space:]]*') && v_load_numbers
      ) OR EXISTS (
        SELECT 1 FROM driver_settlements other_settlement
        WHERE other_settlement.status <> 'void'
          AND regexp_split_to_array(other_settlement.load_numbers, ',[[:space:]]*') && v_load_numbers
      ) THEN
        RAISE EXCEPTION 'One or more loads are attached to another active financial record';
      END IF;
    ELSIF TG_TABLE_NAME = 'driver_settlements' THEN
      IF EXISTS (
        SELECT 1 FROM driver_settlements other_settlement
        WHERE other_settlement.id <> NEW.id
          AND other_settlement.status <> 'void'
          AND regexp_split_to_array(other_settlement.load_numbers, ',[[:space:]]*') && v_load_numbers
      ) OR EXISTS (
        SELECT 1 FROM carrier_invoices other_invoice
        WHERE other_invoice.status <> 'void'
          AND regexp_split_to_array(other_invoice.load_numbers, ',[[:space:]]*') && v_load_numbers
      ) THEN
        RAISE EXCEPTION 'One or more loads are attached to another active financial record';
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS carrier_invoices_prevent_overlapping_void ON carrier_invoices;
CREATE TRIGGER carrier_invoices_prevent_overlapping_void
BEFORE UPDATE OF status ON carrier_invoices
FOR EACH ROW
EXECUTE FUNCTION prevent_financial_void_with_overlap();

DROP TRIGGER IF EXISTS driver_settlements_prevent_overlapping_void ON driver_settlements;
CREATE TRIGGER driver_settlements_prevent_overlapping_void
BEFORE UPDATE OF status ON driver_settlements
FOR EACH ROW
EXECUTE FUNCTION prevent_financial_void_with_overlap();
