/*
# Compliance dates + broker payment tracking

1. Plain-English summary
- Adds expiry/renewal dates the Compliance dashboard will track: carrier MC/DOT/CVOR
  registration renewals, annual truck safety inspections, and driver FAST card
  expiry plus medical certificate expiry.
- Adds broker payment tracking to loads: status, date, method, and reference number,
  used by the new Payment Tracking tab in Finance & Settlements.

2. Modified Tables
- `carriers` — new nullable date columns:
  - `mc_dot_expiry_date` (renewal date for MC/DOT authority)
  - `cvor_expiry_date` (Ontario CVOR renewal)
  Existing `insurance_expiry_date` is unchanged.
- `trucks` — new nullable date column:
  - `safety_inspection_expiry` (annual inspection due date)
- `drivers` — new nullable date columns:
  - `fast_card_expiry` (FAST card expiration; existing boolean `fast_card_approved` kept)
  - `medical_expiry` (driver medical certificate expiry)
- `loads` — new payment-tracking columns:
  - `broker_payment_status` text, default 'Unpaid', check ('Unpaid','Factored','Paid')
  - `payment_date` date, nullable
  - `payment_method` text, nullable, check ('ACH','EFT','Check','Zelle','Wire')
  - `reference_number` text, nullable

3. Security
- No new tables; existing RLS, policies, and grants carry over.
- New columns are covered by the existing table-level grants for authenticated writes.
- Drivers can read their own rows via existing policies; these columns are
  operational data, not sensitive pay/billing data.

4. Notes
- All columns are nullable/defaulted so no existing data is lost or rewritten.
- Idempotent: guarded by IF NOT EXISTS via DO blocks.
*/

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='carriers' AND column_name='mc_dot_expiry_date') THEN
    ALTER TABLE carriers ADD COLUMN mc_dot_expiry_date date;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='carriers' AND column_name='cvor_expiry_date') THEN
    ALTER TABLE carriers ADD COLUMN cvor_expiry_date date;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='trucks' AND column_name='safety_inspection_expiry') THEN
    ALTER TABLE trucks ADD COLUMN safety_inspection_expiry date;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='drivers' AND column_name='fast_card_expiry') THEN
    ALTER TABLE drivers ADD COLUMN fast_card_expiry date;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='drivers' AND column_name='medical_expiry') THEN
    ALTER TABLE drivers ADD COLUMN medical_expiry date;
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='loads' AND column_name='broker_payment_status') THEN
    ALTER TABLE loads ADD COLUMN broker_payment_status text NOT NULL DEFAULT 'Unpaid' CHECK (broker_payment_status IN ('Unpaid','Factored','Paid'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='loads' AND column_name='payment_date') THEN
    ALTER TABLE loads ADD COLUMN payment_date date;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='loads' AND column_name='payment_method') THEN
    ALTER TABLE loads ADD COLUMN payment_method text CHECK (payment_method IN ('ACH','EFT','Check','Zelle','Wire'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='loads' AND column_name='reference_number') THEN
    ALTER TABLE loads ADD COLUMN reference_number text;
  END IF;
END $$;
