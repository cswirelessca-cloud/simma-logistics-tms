import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Fuel, Gauge, ClipboardCheck, Loader2 } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/lib/auth';
import { Field, inputCls } from '@/components/ui';

interface TruckRow {
  id: string;
  unit_number: string;
}

interface InspectionRow {
  id: string;
  truck_id: string;
  odometer: number | null;
  passed: boolean;
  notes: string | null;
  inspected_at: string;
}

interface FuelRow {
  id: string;
  truck_id: string;
  amount: number;
  currency: 'USD' | 'CAD';
  gallons: number | null;
  liters: number | null;
  station: string | null;
  logged_at: string;
}

export default function VehicleOperations() {
  const { profile } = useAuth();
  const [trucks, setTrucks] = useState<TruckRow[]>([]);
  const [inspections, setInspections] = useState<InspectionRow[]>([]);
  const [fuelLogs, setFuelLogs] = useState<FuelRow[]>([]);
  const [truckId, setTruckId] = useState('');
  const [odometer, setOdometer] = useState('');
  const [inspectionNotes, setInspectionNotes] = useState('');
  const [inspectionPassed, setInspectionPassed] = useState(true);
  const [fuelAmount, setFuelAmount] = useState('');
  const [fuelVolume, setFuelVolume] = useState('');
  const [fuelCurrency, setFuelCurrency] = useState<'USD' | 'CAD'>('USD');
  const [station, setStation] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    const [trucksRes, inspectionsRes, fuelRes] = await Promise.all([
      supabase.from('trucks').select('id,unit_number').order('unit_number'),
      supabase
        .from('vehicle_inspections')
        .select('id,truck_id,odometer,passed,notes,inspected_at')
        .order('inspected_at', { ascending: false })
        .limit(30),
      supabase
        .from('fuel_logs')
        .select('id,truck_id,amount,currency,gallons,liters,station,logged_at')
        .order('logged_at', { ascending: false })
        .limit(30),
    ]);
    if (trucksRes.error || inspectionsRes.error || fuelRes.error) {
      setError('Could not load vehicle operations.');
    } else {
      setTrucks((trucksRes.data as TruckRow[]) ?? []);
      setInspections((inspectionsRes.data as InspectionRow[]) ?? []);
      setFuelLogs((fuelRes.data as FuelRow[]) ?? []);
      if (!truckId && trucksRes.data?.length) setTruckId(trucksRes.data[0].id);
    }
    setLoading(false);
  }, [truckId]);

  useEffect(() => {
    load();
  }, [load]);

  async function currentDriverId() {
    if (!profile) return null;
    const { data } = await supabase
      .from('drivers')
      .select('id')
      .eq('user_id', profile.id)
      .maybeSingle();
    return data ? (data as { id: string }).id : null;
  }

  async function submitInspection(event: FormEvent) {
    event.preventDefault();
    if (!truckId) return;
    setSaving(true);
    setError(null);
    const driverId = await currentDriverId();
    const odometerValue = odometer ? Number(odometer) : null;
    const { error: err } = await supabase.from('vehicle_inspections').insert({
      truck_id: truckId,
      driver_id: driverId,
      odometer: odometerValue,
      passed: inspectionPassed,
      defects: [],
      notes: inspectionNotes.trim() || null,
    });
    if (err) setError('Could not save the inspection.');
    else {
      setOdometer('');
      setInspectionNotes('');
      setInspectionPassed(true);
      await load();
    }
    setSaving(false);
  }

  async function submitFuel(event: FormEvent) {
    event.preventDefault();
    if (!truckId) return;
    const amount = Number(fuelAmount);
    if (!Number.isFinite(amount) || amount < 0) {
      setError('Enter a valid fuel amount.');
      return;
    }
    setSaving(true);
    setError(null);
    const driverId = await currentDriverId();
    const volume = fuelVolume ? Number(fuelVolume) : null;
    const { error: err } = await supabase.from('fuel_logs').insert({
      truck_id: truckId,
      driver_id: driverId,
      amount,
      currency: fuelCurrency,
      gallons: fuelCurrency === 'USD' ? volume : null,
      liters: fuelCurrency === 'CAD' ? volume : null,
      station: station.trim() || null,
      odometer: odometer ? Number(odometer) : null,
    });
    if (err) setError('Could not save the fuel log.');
    else {
      setFuelAmount('');
      setFuelVolume('');
      setStation('');
      await load();
    }
    setSaving(false);
  }

  async function submitOdometer(event: FormEvent) {
    event.preventDefault();
    if (!truckId || !odometer) return;
    setSaving(true);
    setError(null);
    const driverId = await currentDriverId();
    const { error: err } = await supabase.from('odometer_logs').insert({
      truck_id: truckId,
      driver_id: driverId,
      odometer: Number(odometer),
      source: 'manual',
    });
    if (err) setError('Could not save the odometer reading.');
    else {
      setOdometer('');
      await load();
    }
    setSaving(false);
  }

  const truckName = (id: string) =>
    trucks.find((truck) => truck.id === id)?.unit_number ?? id;

  return (
    <div className="space-y-5">
      {error && <div className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</div>}

      <div className="grid gap-4 lg:grid-cols-3">
        <form onSubmit={submitInspection} className="rounded-xl border border-gray-200 bg-white p-4">
          <div className="mb-3 flex items-center gap-2">
            <ClipboardCheck className="h-4 w-4 text-slate-600" />
            <h3 className="text-sm font-semibold text-gray-900">Vehicle inspection</h3>
          </div>
          <Field label="Truck">
            <select value={truckId} onChange={(e) => setTruckId(e.target.value)} className={inputCls}>
              {trucks.map((truck) => <option key={truck.id} value={truck.id}>{truck.unit_number}</option>)}
            </select>
          </Field>
          <div className="mt-2 grid grid-cols-2 gap-2">
            <Field label="Odometer">
              <input value={odometer} onChange={(e) => setOdometer(e.target.value)} type="number" min={0} className={inputCls} />
            </Field>
            <Field label="Result">
              <select value={inspectionPassed ? 'passed' : 'failed'} onChange={(e) => setInspectionPassed(e.target.value === 'passed')} className={inputCls}>
                <option value="passed">Passed</option>
                <option value="failed">Defect / failed</option>
              </select>
            </Field>
          </div>
          <div className="mt-2">
            <Field label="Notes">
              <textarea value={inspectionNotes} onChange={(e) => setInspectionNotes(e.target.value)} className={`${inputCls} min-h-20`} />
            </Field>
          </div>
          <button disabled={saving} className="mt-3 w-full rounded-lg bg-slate-900 px-3 py-2 text-sm font-medium text-white">
            Save inspection
          </button>
        </form>

        <form onSubmit={submitFuel} className="rounded-xl border border-gray-200 bg-white p-4">
          <div className="mb-3 flex items-center gap-2">
            <Fuel className="h-4 w-4 text-slate-600" />
            <h3 className="text-sm font-semibold text-gray-900">Fuel log</h3>
          </div>
          <Field label="Truck">
            <select value={truckId} onChange={(e) => setTruckId(e.target.value)} className={inputCls}>
              {trucks.map((truck) => <option key={truck.id} value={truck.id}>{truck.unit_number}</option>)}
            </select>
          </Field>
          <div className="mt-2 grid grid-cols-2 gap-2">
            <Field label="Amount">
              <input value={fuelAmount} onChange={(e) => setFuelAmount(e.target.value)} type="number" min={0} step="0.01" className={inputCls} />
            </Field>
            <Field label="Currency">
              <select value={fuelCurrency} onChange={(e) => setFuelCurrency(e.target.value as 'USD' | 'CAD')} className={inputCls}>
                <option>USD</option>
                <option>CAD</option>
              </select>
            </Field>
          </div>
          <div className="mt-2 grid grid-cols-2 gap-2">
            <Field label={fuelCurrency === 'USD' ? 'Gallons' : 'Litres'}>
              <input value={fuelVolume} onChange={(e) => setFuelVolume(e.target.value)} type="number" min={0} step="0.1" className={inputCls} />
            </Field>
            <Field label="Station">
              <input value={station} onChange={(e) => setStation(e.target.value)} className={inputCls} />
            </Field>
          </div>
          <button disabled={saving} className="mt-3 w-full rounded-lg bg-slate-900 px-3 py-2 text-sm font-medium text-white">
            Save fuel log
          </button>
        </form>

        <form onSubmit={submitOdometer} className="rounded-xl border border-gray-200 bg-white p-4">
          <div className="mb-3 flex items-center gap-2">
            <Gauge className="h-4 w-4 text-slate-600" />
            <h3 className="text-sm font-semibold text-gray-900">Odometer</h3>
          </div>
          <Field label="Truck">
            <select value={truckId} onChange={(e) => setTruckId(e.target.value)} className={inputCls}>
              {trucks.map((truck) => <option key={truck.id} value={truck.id}>{truck.unit_number}</option>)}
            </select>
          </Field>
          <div className="mt-2">
            <Field label="Reading">
              <input value={odometer} onChange={(e) => setOdometer(e.target.value)} type="number" min={0} className={inputCls} />
            </Field>
          </div>
          <button disabled={saving} className="mt-3 w-full rounded-lg bg-slate-900 px-3 py-2 text-sm font-medium text-white">
            Save odometer
          </button>
        </form>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <section className="overflow-hidden rounded-xl border border-gray-200 bg-white">
          <h3 className="border-b border-gray-100 px-4 py-3 text-sm font-semibold text-gray-900">Recent inspections</h3>
          {loading ? (
            <div className="py-8 text-center"><Loader2 className="mx-auto h-5 w-5 animate-spin text-gray-400" /></div>
          ) : (
            <ul className="divide-y divide-gray-100">
              {inspections.map((row) => (
                <li key={row.id} className="flex items-center justify-between px-4 py-3 text-sm">
                  <div>
                    <p className="font-medium text-gray-900">{truckName(row.truck_id)}</p>
                    <p className="text-xs text-gray-500">{row.notes || 'No notes'}</p>
                  </div>
                  <span className={`rounded-full px-2 py-1 text-xs ${row.passed ? 'bg-green-50 text-green-700' : 'bg-red-50 text-red-700'}`}>
                    {row.passed ? 'Passed' : 'Defect'}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="overflow-hidden rounded-xl border border-gray-200 bg-white">
          <h3 className="border-b border-gray-100 px-4 py-3 text-sm font-semibold text-gray-900">Recent fuel logs</h3>
          {loading ? (
            <div className="py-8 text-center"><Loader2 className="mx-auto h-5 w-5 animate-spin text-gray-400" /></div>
          ) : (
            <ul className="divide-y divide-gray-100">
              {fuelLogs.map((row) => (
                <li key={row.id} className="flex items-center justify-between px-4 py-3 text-sm">
                  <div>
                    <p className="font-medium text-gray-900">{truckName(row.truck_id)}</p>
                    <p className="text-xs text-gray-500">{row.station || 'No station'} · {row.gallons ?? row.liters ?? '—'} {row.gallons != null ? 'gal' : 'L'}</p>
                  </div>
                  <span className="font-medium text-gray-900">{row.currency === 'CAD' ? 'C' : ''}${row.amount.toFixed(2)}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
