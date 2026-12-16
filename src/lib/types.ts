export type Role = 'admin' | 'dispatcher' | 'driver';

export type OwnershipType = 'internal_fleet' | 'third_party_carrier';

export type CarrierStatus = 'active' | 'inactive' | 'compliance_hold';

export type TruckType = 'Dry Van' | 'Reefer' | 'Flatbed';

export type TruckStatus = 'Available' | 'Dispatched' | 'Maintenance' | 'Home Time';

export type HomeCountry = 'CA' | 'US';

export type PayType = 'per_mile' | 'percent_gross';

export type Corridor = 'Domestic US' | 'Domestic CA' | 'CA -> US' | 'US -> CA';

export type Currency = 'USD' | 'CAD';

export type LoadStatus =
  | 'Quoted'
  | 'Booked'
  | 'At Pickup'
  | 'In Transit'
  | 'At Pre-Border Stop'
  | 'At Border'
  | 'Crossed Border'
  | 'Delivered'
  | 'POD Uploaded'
  | 'Invoiced';

export type StopType = 'Pickup' | 'Pre-Border Staging' | 'Border Crossing' | 'Delivery';

export type DocType =
  | 'Rate Confirmation'
  | 'BOL'
  | 'Commercial Invoice'
  | 'Customs Clearance'
  | 'Signed POD'
  | 'PARS/PAPS Barcode Photo'
  | 'Detention/Lumper Receipt'
  | 'Inspection Evidence';

export interface Load {
  id: string;
  load_number: string;
  carrier_id: string;
  truck_id: string | null;
  driver_id: string | null;
  broker_name: string | null;
  broker_mc: string | null;
  broker_contact_email: string | null;
  broker_contact_phone: string | null;
  corridor: Corridor;
  currency: Currency;
  gross_rate: number;
  loaded_miles: number;
  pars_paps_number: string | null;
  customs_cleared: boolean;
  commodity_description: string | null;
  commodity_category: 'general' | 'hazmat' | 'agricultural' | 'bonded';
  customs_broker_name: string | null;
  customs_broker_email: string | null;
  customs_broker_phone: string | null;
  port_of_entry: string | null;
  border_delay_type: 'hourly' | 'flat';
  border_delay_rate: number;
  border_delay_after_minutes: number;
  inspection_fee_payer: 'broker' | 'shipper' | 'carrier' | 'other';
  border_crossed_at: string | null;
  delivered_at: string | null;
  booked_at: string | null;
  booked_by: string | null;
  broker_accepted_at: string | null;
  status: LoadStatus;
  broker_payment_status: 'Unpaid' | 'Factored' | 'Paid';
  payment_date: string | null;
  payment_method: 'ACH' | 'EFT' | 'Check' | 'Zelle' | 'Wire' | null;
  reference_number: string | null;
  estimated_distance_miles: number | null;
  estimated_duration_minutes: number | null;
  eta_at: string | null;
  route_geometry: unknown | null;
  created_at: string;
}

export interface LoadStop {
  id: string;
  load_id: string;
  stop_sequence: number;
  stop_type: StopType;
  facility_name: string | null;
  city: string | null;
  state_province: string | null;
  appointment_time: string | null;
  actual_arrival_time: string | null;
  latitude: number | null;
  longitude: number | null;
  projected_arrival_at: string | null;
  delay_minutes: number | null;
}

export interface LoadDocument {
  id: string;
  load_id: string;
  doc_type: DocType;
  file_url: string | null;
  verified: boolean;
  uploaded_at: string;
}

export const LOAD_STATUSES: LoadStatus[] = [
  'Quoted',
  'Booked',
  'At Pickup',
  'In Transit',
  'At Pre-Border Stop',
  'At Border',
  'Crossed Border',
  'Delivered',
  'POD Uploaded',
  'Invoiced',
];

export function ratePerMile(load: Pick<Load, 'gross_rate' | 'loaded_miles'>): number | null {
  if (!load.loaded_miles || load.loaded_miles <= 0) return null;
  return load.gross_rate / load.loaded_miles;
}

export interface CustomsStatus {
  level: 'ready' | 'missing';
  missing: string[];
}

export function customsStatus(
  load: Pick<Load, 'corridor' | 'pars_paps_number'>,
  docs: Pick<LoadDocument, 'doc_type'>[]
): CustomsStatus | null {
  if (load.corridor !== 'CA -> US' && load.corridor !== 'US -> CA') return null;
  const missing: string[] = [];
  if (!load.pars_paps_number) missing.push('PARS/PAPS');
  for (const required of [
    'Rate Confirmation',
    'BOL',
    'Commercial Invoice',
    'PARS/PAPS Barcode Photo',
  ] as const) {
    if (!docs.some((d) => d.doc_type === required)) missing.push(required);
  }
  if (missing.length === 0) return { level: 'ready', missing: [] };
  return { level: 'missing', missing };
}

export interface UserProfile {
  id: string;
  full_name: string;
  role: Role;
  is_active: boolean;
  email: string | null;
  created_at: string;
}

export interface Carrier {
  id: string;
  name: string;
  ownership_type: OwnershipType;
  mc_number: string | null;
  dot_number: string | null;
  cvor_number: string | null;
  home_country: HomeCountry | null;
  province_code: string | null;
  nir_number: string | null;
  nir_expiry_date: string | null;
  provincial_authority_number: string | null;
  scac_code: string | null;
  canadian_carrier_code: string | null;
  manifest_filing_party: 'carrier' | 'dispatcher' | 'customs_broker' | null;
  manifest_contact_name: string | null;
  manifest_contact_email: string | null;
  manifest_contact_phone: string | null;
  manifest_authorized: boolean;
  barcode_process: string | null;
  allows_hazmat: boolean;
  allows_agricultural: boolean;
  allows_bonded: boolean;
  dispatch_fee_percent: number;
  insurance_expiry_date: string | null;
  mc_dot_expiry_date: string | null;
  cvor_expiry_date: string | null;
  status: CarrierStatus;
  contact_email: string | null;
  contact_phone: string | null;
  created_at: string;
}

export type CarrierComplianceDocumentType =
  | 'Dispatch Agreement'
  | 'Limited POA'
  | 'US Authority'
  | 'Canadian Authority'
  | 'Insurance Certificate'
  | 'Other';

export interface CarrierComplianceDocument {
  id: string;
  carrier_id: string;
  document_type: CarrierComplianceDocumentType;
  file_path: string;
  effective_on: string | null;
  expires_on: string | null;
  verified: boolean;
  verified_by: string | null;
  verified_at: string | null;
  uploaded_at: string;
}

export type ClearanceStatus = 'not_started' | 'submitted' | 'accepted' | 'rejected' | 'hold';

export interface LoadClearance {
  id: string;
  load_id: string;
  clearance_type: 'customs_entry' | 'emanifest';
  status: ClearanceStatus;
  reference_number: string | null;
  notes: string | null;
  evidence_document_id: string | null;
  updated_at: string;
}

export interface BorderIncident {
  id: string;
  load_id: string;
  incident_type: 'secondary_inspection' | 'customs_hold' | 'other';
  description: string;
  started_at: string;
  ended_at: string | null;
}

export interface Truck {
  id: string;
  carrier_id: string;
  unit_number: string;
  truck_type: TruckType;
  plate_number: string | null;
  home_country: HomeCountry;
  current_status: TruckStatus;
  safety_inspection_expiry: string | null;
  created_at: string;
}

export interface Driver {
  id: string;
  user_id: string | null;
  carrier_id: string;
  assigned_truck_id: string | null;
  full_name: string;
  phone: string | null;
  home_country: HomeCountry;
  fast_card_approved: boolean;
  fast_card_expiry: string | null;
  medical_expiry: string | null;
  pay_type: PayType;
  pay_rate: number;
  created_at: string;
}

export type InsuranceLevel = 'expired' | 'expiring' | 'warning' | 'ok';

export function insuranceLevel(expiryDate: string | null): InsuranceLevel {
  if (!expiryDate) return 'ok';
  const days = Math.ceil(
    (new Date(expiryDate + 'T00:00:00').getTime() - Date.now()) / 86_400_000
  );
  if (days < 0) return 'expired';
  if (days <= 30) return 'expiring';
  if (days <= 60) return 'warning';
  return 'ok';
}

export function daysUntil(dateStr: string): number {
  return Math.ceil(
    (new Date(dateStr + 'T00:00:00').getTime() - Date.now()) / 86_400_000
  );
}
