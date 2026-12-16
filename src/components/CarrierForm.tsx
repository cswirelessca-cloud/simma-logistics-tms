import { useState, type FormEvent } from 'react';
import { supabase } from '@/lib/supabase';
import type { Carrier } from '@/lib/types';
import { Field, FormFooter, inputCls } from '@/components/ui';

export default function CarrierForm({
  carrier,
  onDone,
}: {
  carrier: Carrier | null;
  onDone: () => void;
}) {
  const [name, setName] = useState(carrier?.name ?? '');
  const [ownershipType, setOwnershipType] = useState(
    carrier?.ownership_type ?? 'third_party_carrier'
  );
  const [mcNumber, setMcNumber] = useState(carrier?.mc_number ?? '');
  const [dotNumber, setDotNumber] = useState(carrier?.dot_number ?? '');
  const [cvorNumber, setCvorNumber] = useState(carrier?.cvor_number ?? '');
  const [homeCountry, setHomeCountry] = useState(carrier?.home_country ?? '');
  const [provinceCode, setProvinceCode] = useState(carrier?.province_code ?? '');
  const [mcDotExpiry, setMcDotExpiry] = useState(carrier?.mc_dot_expiry_date ?? '');
  const [cvorExpiry, setCvorExpiry] = useState(carrier?.cvor_expiry_date ?? '');
  const [nirNumber, setNirNumber] = useState(carrier?.nir_number ?? '');
  const [nirExpiry, setNirExpiry] = useState(carrier?.nir_expiry_date ?? '');
  const [provincialAuthority, setProvincialAuthority] = useState(
    carrier?.provincial_authority_number ?? ''
  );
  const [scacCode, setScacCode] = useState(carrier?.scac_code ?? '');
  const [canadianCarrierCode, setCanadianCarrierCode] = useState(
    carrier?.canadian_carrier_code ?? ''
  );
  const [manifestParty, setManifestParty] = useState(carrier?.manifest_filing_party ?? '');
  const [manifestContactName, setManifestContactName] = useState(
    carrier?.manifest_contact_name ?? ''
  );
  const [manifestContactEmail, setManifestContactEmail] = useState(
    carrier?.manifest_contact_email ?? ''
  );
  const [manifestContactPhone, setManifestContactPhone] = useState(
    carrier?.manifest_contact_phone ?? ''
  );
  const [manifestAuthorized, setManifestAuthorized] = useState(
    carrier?.manifest_authorized ?? false
  );
  const [barcodeProcess, setBarcodeProcess] = useState(carrier?.barcode_process ?? '');
  const [allowsHazmat, setAllowsHazmat] = useState(carrier?.allows_hazmat ?? false);
  const [allowsAgricultural, setAllowsAgricultural] = useState(
    carrier?.allows_agricultural ?? false
  );
  const [allowsBonded, setAllowsBonded] = useState(carrier?.allows_bonded ?? false);
  const [feePercent, setFeePercent] = useState(
    String(carrier?.dispatch_fee_percent ?? 8)
  );
  const [insuranceExpiry, setInsuranceExpiry] = useState(
    carrier?.insurance_expiry_date ?? ''
  );
  const [contactEmail, setContactEmail] = useState(carrier?.contact_email ?? '');
  const [contactPhone, setContactPhone] = useState(carrier?.contact_phone ?? '');
  const [status, setStatus] = useState(carrier?.status ?? 'active');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    const payload = {
      name: name.trim(),
      ownership_type: ownershipType,
      mc_number: mcNumber.trim() || null,
      dot_number: dotNumber.trim() || null,
      cvor_number: cvorNumber.trim() || null,
      home_country: homeCountry || null,
      province_code: provinceCode.trim().toUpperCase() || null,
      mc_dot_expiry_date: mcDotExpiry || null,
      cvor_expiry_date: cvorExpiry || null,
      nir_number: nirNumber.trim() || null,
      nir_expiry_date: nirExpiry || null,
      provincial_authority_number: provincialAuthority.trim() || null,
      scac_code: scacCode.trim().toUpperCase() || null,
      canadian_carrier_code: canadianCarrierCode.trim().toUpperCase() || null,
      manifest_filing_party: manifestParty || null,
      manifest_contact_name: manifestContactName.trim() || null,
      manifest_contact_email: manifestContactEmail.trim() || null,
      manifest_contact_phone: manifestContactPhone.trim() || null,
      manifest_authorized: manifestAuthorized,
      barcode_process: barcodeProcess.trim() || null,
      allows_hazmat: allowsHazmat,
      allows_agricultural: allowsAgricultural,
      allows_bonded: allowsBonded,
      dispatch_fee_percent: Number(feePercent) || 0,
      insurance_expiry_date: insuranceExpiry || null,
      contact_email: contactEmail.trim() || null,
      contact_phone: contactPhone.trim() || null,
      status,
    };
    const { error: err } = carrier
      ? await supabase.from('carriers').update(payload).eq('id', carrier.id)
      : await supabase.from('carriers').insert(payload);
    setSaving(false);
    if (err) {
      setError('Could not save the carrier. Check the values and try again.');
      return;
    }
    onDone();
  }

  return (
    <form onSubmit={onSubmit}>
      <div className="space-y-3">
        <Field label="Carrier name">
          <input
            type="text"
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            className={inputCls}
          />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Ownership type">
            <select
              value={ownershipType}
              onChange={(e) => setOwnershipType(e.target.value as typeof ownershipType)}
              className={inputCls}
            >
              <option value="internal_fleet">Internal Fleet</option>
              <option value="third_party_carrier">Third-Party Carrier</option>
            </select>
          </Field>
          <Field label="Status">
            <select
              value={status}
              onChange={(e) => setStatus(e.target.value as typeof status)}
              className={inputCls}
            >
              <option value="active">Active</option>
              <option value="inactive">Inactive</option>
              <option value="compliance_hold">Compliance Hold</option>
            </select>
          </Field>
        </div>
        <div className="grid grid-cols-3 gap-3">
          <Field label="MC number">
            <input
              type="text"
              value={mcNumber}
              onChange={(e) => setMcNumber(e.target.value)}
              className={inputCls}
            />
          </Field>
          <Field label="DOT number">
            <input
              type="text"
              value={dotNumber}
              onChange={(e) => setDotNumber(e.target.value)}
              className={inputCls}
            />
          </Field>
          <Field label="CVOR number">
            <input
              type="text"
              value={cvorNumber}
              onChange={(e) => setCvorNumber(e.target.value)}
              className={inputCls}
            />
          </Field>
        </div>
        <div className="rounded-lg border border-gray-200 p-3">
          <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-gray-500">
            Cross-border authorities
          </p>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Carrier home country">
              <select
                value={homeCountry}
                onChange={(e) => setHomeCountry(e.target.value as 'US' | 'CA' | '')}
                className={inputCls}
              >
                <option value="">Select country</option>
                <option value="CA">Canada</option>
                <option value="US">United States</option>
              </select>
            </Field>
            <Field label="Province code">
              <input
                value={provinceCode}
                onChange={(e) => setProvinceCode(e.target.value.toUpperCase())}
                className={inputCls}
                placeholder="ON, QC, AB…"
                maxLength={3}
              />
            </Field>
            <Field label="MC/DOT authority expiry">
              <input type="date" value={mcDotExpiry} onChange={(e) => setMcDotExpiry(e.target.value)} className={inputCls} />
            </Field>
            <Field label="CVOR number">
              <input value={cvorNumber} onChange={(e) => setCvorNumber(e.target.value)} className={inputCls} />
            </Field>
            <Field label="CVOR expiry">
              <input type="date" value={cvorExpiry} onChange={(e) => setCvorExpiry(e.target.value)} className={inputCls} />
            </Field>
            <Field label="Quebec NIR number">
              <input value={nirNumber} onChange={(e) => setNirNumber(e.target.value)} className={inputCls} />
            </Field>
            <Field label="NIR expiry">
              <input type="date" value={nirExpiry} onChange={(e) => setNirExpiry(e.target.value)} className={inputCls} />
            </Field>
            <Field label="Other provincial authority">
              <input value={provincialAuthority} onChange={(e) => setProvincialAuthority(e.target.value)} className={inputCls} />
            </Field>
            <Field label="SCAC">
              <input value={scacCode} onChange={(e) => setScacCode(e.target.value.toUpperCase())} className={inputCls} maxLength={4} />
            </Field>
            <Field label="Canadian carrier code (4 characters)">
              <input value={canadianCarrierCode} onChange={(e) => setCanadianCarrierCode(e.target.value.toUpperCase())} className={inputCls} maxLength={4} />
            </Field>
          </div>
        </div>
        <div className="rounded-lg border border-gray-200 p-3">
          <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-gray-500">
            eManifest and barcode process
          </p>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Who files ACE/ACI?">
              <select
                value={manifestParty}
                onChange={(e) => setManifestParty(e.target.value as typeof manifestParty)}
                className={inputCls}
              >
                <option value="">Select filing party</option>
                <option value="carrier">Carrier</option>
                <option value="dispatcher">Dispatcher</option>
                <option value="customs_broker">Customs broker</option>
              </select>
            </Field>
            <Field label="Filing contact name">
              <input value={manifestContactName} onChange={(e) => setManifestContactName(e.target.value)} className={inputCls} />
            </Field>
            <Field label="Filing contact email">
              <input type="email" value={manifestContactEmail} onChange={(e) => setManifestContactEmail(e.target.value)} className={inputCls} />
            </Field>
            <Field label="Filing contact phone">
              <input type="tel" value={manifestContactPhone} onChange={(e) => setManifestContactPhone(e.target.value)} className={inputCls} />
            </Field>
            <Field label="PARS/PAPS barcode process">
              <input value={barcodeProcess} onChange={(e) => setBarcodeProcess(e.target.value)} className={inputCls} placeholder="Where barcodes are kept / replenished" />
            </Field>
          </div>
          {manifestParty === 'dispatcher' && (
            <label className="mt-3 flex items-start gap-2 text-xs text-gray-700">
              <input
                type="checkbox"
                checked={manifestAuthorized}
                onChange={(e) => setManifestAuthorized(e.target.checked)}
                className="mt-0.5"
              />
              Carrier has confirmed the dispatcher is authorized to file eManifests.
            </label>
          )}
          <p className="mt-2 text-xs text-gray-500">
            Do not enter portal passwords or eManifest credentials here.
          </p>
        </div>
        <div className="rounded-lg border border-gray-200 p-3">
          <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-gray-500">
            Commodity permissions
          </p>
          <div className="flex flex-wrap gap-4 text-sm text-gray-700">
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={allowsHazmat} onChange={(e) => setAllowsHazmat(e.target.checked)} />
              Hazardous materials
            </label>
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={allowsAgricultural} onChange={(e) => setAllowsAgricultural(e.target.checked)} />
              Agricultural freight
            </label>
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={allowsBonded} onChange={(e) => setAllowsBonded(e.target.checked)} />
              Bonded freight
            </label>
          </div>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Dispatch fee %">
            <input
              type="number"
              min={0}
              max={100}
              step="0.5"
              value={feePercent}
              onChange={(e) => setFeePercent(e.target.value)}
              className={inputCls}
            />
          </Field>
          <Field label="Insurance expiry">
            <input
              type="date"
              value={insuranceExpiry}
              onChange={(e) => setInsuranceExpiry(e.target.value)}
              className={inputCls}
            />
          </Field>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Contact email (for invoice emails)">
            <input
              type="email"
              value={contactEmail}
              onChange={(e) => setContactEmail(e.target.value)}
              className={inputCls}
              placeholder="accounting@carrier.com"
            />
          </Field>
          <Field label="Contact phone">
            <input
              type="tel"
              value={contactPhone}
              onChange={(e) => setContactPhone(e.target.value)}
              className={inputCls}
            />
          </Field>
        </div>
      </div>
      <FormFooter
        error={error}
        saving={saving}
        onCancel={onDone}
        submitLabel={carrier ? 'Save changes' : 'Add carrier'}
      />
    </form>
  );
}
