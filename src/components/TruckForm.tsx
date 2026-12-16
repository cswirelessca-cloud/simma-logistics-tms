import { useState, type FormEvent } from 'react';
import { supabase } from '@/lib/supabase';
import type { Carrier, Truck, TruckType } from '@/lib/types';
import { Field, FormFooter, inputCls } from '@/components/ui';

export default function TruckForm({
  truck,
  carriers,
  onDone,
}: {
  truck: Truck | null;
  carriers: Carrier[];
  onDone: () => void;
}) {
  const [carrierId, setCarrierId] = useState(
    truck?.carrier_id ?? carriers[0]?.id ?? ''
  );
  const [unitNumber, setUnitNumber] = useState(truck?.unit_number ?? '');
  const [truckType, setTruckType] = useState<TruckType>(
    truck?.truck_type ?? 'Dry Van'
  );
  const [plateNumber, setPlateNumber] = useState(truck?.plate_number ?? '');
  const [homeCountry, setHomeCountry] = useState(
    truck?.home_country ?? 'CA'
  );
  const [currentStatus, setCurrentStatus] = useState(
    truck?.current_status ?? 'Available'
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    const payload = {
      carrier_id: carrierId,
      unit_number: unitNumber.trim(),
      truck_type: truckType,
      plate_number: plateNumber.trim() || null,
      home_country: homeCountry,
      current_status: currentStatus,
    };
    const { error: err } = truck
      ? await supabase.from('trucks').update(payload).eq('id', truck.id)
      : await supabase.from('trucks').insert(payload);
    setSaving(false);
    if (err) {
      setError('Could not save the truck. Unit numbers must be unique per carrier.');
      return;
    }
    onDone();
  }

  return (
    <form onSubmit={onSubmit}>
      <div className="space-y-3">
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
        <div className="grid grid-cols-2 gap-3">
          <Field label="Unit number">
            <input
              type="text"
              required
              value={unitNumber}
              onChange={(e) => setUnitNumber(e.target.value)}
              className={inputCls}
              placeholder="e.g. CA-104"
            />
          </Field>
          <Field label="Plate number">
            <input
              type="text"
              value={plateNumber}
              onChange={(e) => setPlateNumber(e.target.value)}
              className={inputCls}
            />
          </Field>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Truck type">
            <select
              value={truckType}
              onChange={(e) => setTruckType(e.target.value as TruckType)}
              className={inputCls}
            >
              <option>Dry Van</option>
              <option>Reefer</option>
              <option>Flatbed</option>
            </select>
          </Field>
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
        </div>
        <Field label="Current status">
          <select
            value={currentStatus}
            onChange={(e) => setCurrentStatus(e.target.value as typeof currentStatus)}
            className={inputCls}
          >
            <option>Available</option>
            <option>Dispatched</option>
            <option>Maintenance</option>
            <option>Home Time</option>
          </select>
        </Field>
      </div>
      <FormFooter
        error={error}
        saving={saving}
        onCancel={onDone}
        submitLabel={truck ? 'Save changes' : 'Add truck'}
      />
    </form>
  );
}
