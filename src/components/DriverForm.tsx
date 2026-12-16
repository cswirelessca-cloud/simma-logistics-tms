import { useState, type FormEvent } from 'react';
import { supabase } from '@/lib/supabase';
import type { Carrier, Driver, Truck } from '@/lib/types';
import { Field, FormFooter, inputCls } from '@/components/ui';

export default function DriverForm({
  driver,
  carriers,
  trucks,
  onDone,
}: {
  driver: Driver | null;
  carriers: Carrier[];
  trucks: Truck[];
  onDone: () => void;
}) {
  const [carrierId, setCarrierId] = useState(
    driver?.carrier_id ?? carriers[0]?.id ?? ''
  );
  const [assignedTruckId, setAssignedTruckId] = useState(
    driver?.assigned_truck_id ?? ''
  );
  const [fullName, setFullName] = useState(driver?.full_name ?? '');
  const [phone, setPhone] = useState(driver?.phone ?? '');
  const [homeCountry, setHomeCountry] = useState(driver?.home_country ?? 'CA');
  const [fastCard, setFastCard] = useState(driver?.fast_card_approved ?? false);
  const [payType, setPayType] = useState(driver?.pay_type ?? 'per_mile');
  const [payRate, setPayRate] = useState(String(driver?.pay_rate ?? ''));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    const payload = {
      carrier_id: carrierId,
      assigned_truck_id: assignedTruckId || null,
      full_name: fullName.trim(),
      phone: phone.trim() || null,
      home_country: homeCountry,
      fast_card_approved: fastCard,
      pay_type: payType,
      pay_rate: Number(payRate) || 0,
    };
    const { error: err } = driver
      ? await supabase.from('drivers').update(payload).eq('id', driver.id)
      : await supabase.from('drivers').insert(payload);
    setSaving(false);
    if (err) {
      setError('Could not save the driver. Check the values and try again.');
      return;
    }
    onDone();
  }

  return (
    <form onSubmit={onSubmit}>
      <div className="space-y-3">
        <div className="grid grid-cols-2 gap-3">
          <Field label="Full name">
            <input
              type="text"
              required
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              className={inputCls}
            />
          </Field>
          <Field label="Phone">
            <input
              type="tel"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              className={inputCls}
              placeholder="+1-555-555-0123"
            />
          </Field>
        </div>
        <Field label="Carrier">
          <select
            value={carrierId}
            onChange={(e) => setCarrierId(e.target.value)}
            required
            className={inputCls}
          >
            {carriers.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Assigned truck">
          <select
            value={assignedTruckId}
            onChange={(e) => setAssignedTruckId(e.target.value)}
            className={inputCls}
          >
            <option value="">Unassigned</option>
            {trucks.map((t) => (
              <option key={t.id} value={t.id}>
                {t.unit_number} — {t.truck_type} ({t.home_country})
              </option>
            ))}
          </select>
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Home country">
            <select
              value={homeCountry}
              onChange={(e) => setHomeCountry(e.target.value as 'CA' | 'US')}
              className={inputCls}
            >
              <option value="CA">Canada (CA)</option>
              <option value="US">United States (US)</option>
            </select>
          </Field>
          <Field label="FAST card approved">
            <select
              value={fastCard ? 'yes' : 'no'}
              onChange={(e) => setFastCard(e.target.value === 'yes')}
              className={inputCls}
            >
              <option value="no">No — cross-border restricted</option>
              <option value="yes">Yes</option>
            </select>
          </Field>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Pay type">
            <select
              value={payType}
              onChange={(e) => setPayType(e.target.value as 'per_mile' | 'percent_gross')}
              className={inputCls}
            >
              <option value="per_mile">Per mile</option>
              <option value="percent_gross">Percent of gross</option>
            </select>
          </Field>
          <Field label={payType === 'per_mile' ? 'Rate ($/mile)' : 'Rate (% of gross)'}>
            <input
              type="number"
              min={0}
              step={payType === 'per_mile' ? '0.01' : '0.5'}
              value={payRate}
              onChange={(e) => setPayRate(e.target.value)}
              className={inputCls}
            />
          </Field>
        </div>
      </div>
      <FormFooter
        error={error}
        saving={saving}
        onCancel={onDone}
        submitLabel={driver ? 'Save changes' : 'Add driver'}
      />
    </form>
  );
}
