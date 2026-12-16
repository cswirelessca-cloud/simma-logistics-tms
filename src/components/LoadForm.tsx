import { useEffect, useState, type FormEvent } from 'react';
import { Trash2, Plus } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import {
  type Carrier,
  type Corridor,
  type Currency,
  type Driver,
  type Load,
  type LoadStop,
  type StopType,
  type Truck,
} from '@/lib/types';
import { Field, FormFooter, inputCls } from '@/components/ui';

interface StopDraft {
  id?: string;
  key: number;
  stop_type: StopType;
  facility_name: string;
  city: string;
  state_province: string;
  appointment_time: string;
  latitude: string;
  longitude: string;
}

interface LoadDraft {
  load_number: string;
  carrier_id: string;
  truck_id: string;
  driver_id: string;
  broker_name: string;
  broker_mc: string;
  broker_contact_email: string;
  broker_contact_phone: string;
  corridor: Corridor;
  currency: Currency;
  gross_rate: string;
  loaded_miles: string;
  estimated_distance_miles: string;
  estimated_duration_minutes: string;
  eta_at: string;
  pars_paps_number: string;
  customs_cleared: boolean;
  commodity_description: string;
  commodity_category: Load['commodity_category'];
  customs_broker_name: string;
  customs_broker_email: string;
  customs_broker_phone: string;
  port_of_entry: string;
  border_delay_type: Load['border_delay_type'];
  border_delay_rate: string;
  border_delay_after_minutes: string;
  inspection_fee_payer: Load['inspection_fee_payer'];
}

let stopKey = 0;
const emptyStop = (): StopDraft => ({
  key: ++stopKey,
  stop_type: 'Pickup',
  facility_name: '',
  city: '',
  state_province: '',
  appointment_time: '',
  latitude: '',
  longitude: '',
});

export default function LoadForm({
  load,
  existingStops,
  carriers,
  trucks,
  drivers,
  onDone,
}: {
  load: Load | null;
  existingStops: LoadStop[];
  carriers: Carrier[];
  trucks: Truck[];
  drivers: Driver[];
  onDone: () => void;
}) {
  const [form, setForm] = useState<LoadDraft>({
    load_number: load?.load_number ?? '',
    carrier_id: load?.carrier_id ?? carriers[0]?.id ?? '',
    truck_id: load?.truck_id ?? '',
    driver_id: load?.driver_id ?? '',
    broker_name: load?.broker_name ?? '',
    broker_mc: load?.broker_mc ?? '',
    broker_contact_email: load?.broker_contact_email ?? '',
    broker_contact_phone: load?.broker_contact_phone ?? '',
    corridor: load?.corridor ?? 'Domestic US',
    currency: load?.currency ?? 'USD',
    gross_rate: load ? String(load.gross_rate) : '',
    loaded_miles: load ? String(load.loaded_miles) : '',
    estimated_distance_miles: load?.estimated_distance_miles == null ? '' : String(load.estimated_distance_miles),
    estimated_duration_minutes: load?.estimated_duration_minutes == null ? '' : String(load.estimated_duration_minutes),
    eta_at: load?.eta_at ? load.eta_at.slice(0, 16) : '',
    pars_paps_number: load?.pars_paps_number ?? '',
    customs_cleared: load?.customs_cleared ?? false,
    commodity_description: load?.commodity_description ?? '',
    commodity_category: load?.commodity_category ?? 'general',
    customs_broker_name: load?.customs_broker_name ?? '',
    customs_broker_email: load?.customs_broker_email ?? '',
    customs_broker_phone: load?.customs_broker_phone ?? '',
    port_of_entry: load?.port_of_entry ?? '',
    border_delay_type: load?.border_delay_type ?? 'hourly',
    border_delay_rate: String(load?.border_delay_rate ?? ''),
    border_delay_after_minutes: String(load?.border_delay_after_minutes ?? 120),
    inspection_fee_payer: load?.inspection_fee_payer ?? 'broker',
  });
  const [stops, setStops] = useState<StopDraft[]>(
    load
      ? existingStops
          .slice()
          .sort((a, b) => a.stop_sequence - b.stop_sequence)
          .map((s) => ({
            id: s.id,
            key: ++stopKey,
            stop_type: s.stop_type,
            facility_name: s.facility_name ?? '',
            city: s.city ?? '',
            state_province: s.state_province ?? '',
            appointment_time: s.appointment_time ? s.appointment_time.slice(0, 16) : '',
            latitude: s.latitude == null ? '' : String(s.latitude),
            longitude: s.longitude == null ? '' : String(s.longitude),
          }))
      : [emptyStop()]
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [readiness, setReadiness] = useState<{
    approved: boolean;
    blockers: string[];
  } | null>(null);
  const [checkingReadiness, setCheckingReadiness] = useState(false);
  const crossBorder = form.corridor === 'CA -> US' || form.corridor === 'US -> CA';

  useEffect(() => {
    if (!crossBorder || !form.carrier_id) {
      setReadiness(null);
      setCheckingReadiness(false);
      return;
    }
    let active = true;
    setCheckingReadiness(true);
    supabase
      .rpc('get_carrier_cross_border_status', { p_carrier_id: form.carrier_id })
      .then(({ data, error: statusError }) => {
        if (!active) return;
        if (statusError) {
          setReadiness({ approved: false, blockers: ['Could not verify carrier readiness.'] });
        } else {
          const result = Array.isArray(data) ? data[0] : data;
          setReadiness({
            approved: Boolean(result?.approved),
            blockers: (result?.blockers as string[] | null) ?? [],
          });
        }
        setCheckingReadiness(false);
      });
    return () => {
      active = false;
    };
  }, [crossBorder, form.carrier_id]);

  function set<K extends keyof LoadDraft>(key: K, value: LoadDraft[K]) {
    setForm((f) => ({ ...f, [key]: value }));
  }

  function updateStop(key: number, patch: Partial<StopDraft>) {
    setStops((ss) => ss.map((s) => (s.key === key ? { ...s, ...patch } : s)));
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);

    const grossRate = Number(form.gross_rate);
    const loadedMiles = Number(form.loaded_miles);
    const estimatedDistance = form.estimated_distance_miles ? Number(form.estimated_distance_miles) : null;
    const estimatedDuration = form.estimated_duration_minutes ? Number(form.estimated_duration_minutes) : null;
    const borderDelayRate = Number(form.border_delay_rate) || 0;
    const carrier = carriers.find((candidate) => candidate.id === form.carrier_id);

    if (
      ['Domestic US', 'Domestic CA'].includes(form.corridor) &&
      carrier?.home_country !== 'US' &&
      carrier?.home_country !== 'CA'
    ) {
      setSaving(false);
      setError('Set the carrier home country before assigning a domestic load.');
      return;
    }
    if (
      (form.corridor === 'Domestic US' && carrier?.home_country === 'CA') ||
      (form.corridor === 'Domestic CA' && carrier?.home_country === 'US')
    ) {
      setSaving(false);
      setError('Cabotage guard: this carrier cannot be assigned to that domestic corridor.');
      return;
    }
    if (
      (form.commodity_category === 'hazmat' && !carrier?.allows_hazmat) ||
      (form.commodity_category === 'agricultural' && !carrier?.allows_agricultural) ||
      (form.commodity_category === 'bonded' && !carrier?.allows_bonded)
    ) {
      setSaving(false);
      setError('The selected carrier is not recorded as permitted for this commodity category.');
      return;
    }
    if (crossBorder && (!readiness?.approved || checkingReadiness)) {
      setSaving(false);
      setError(
        checkingReadiness
          ? 'Wait for carrier readiness verification before saving.'
          : `Carrier is not approved for cross-border dispatch${readiness?.blockers.length ? `: ${readiness.blockers.join('; ')}` : '.'}`
      );
      return;
    }
    if (crossBorder && (!form.customs_broker_name.trim() || !form.port_of_entry.trim())) {
      setSaving(false);
      setError('Customs broker and port of entry are required for cross-border loads.');
      return;
    }
    if (crossBorder && (!Number.isFinite(borderDelayRate) || borderDelayRate <= 0)) {
      setSaving(false);
      setError('Enter the agreed border-delay rate before booking.');
      return;
    }

    if (!Number.isFinite(grossRate) || grossRate <= 0) {
      setSaving(false);
      setError('Gross rate must be greater than zero.');
      return;
    }
    if (!Number.isFinite(loadedMiles) || loadedMiles <= 0) {
      setSaving(false);
      setError('Loaded miles must be greater than zero.');
      return;
    }
    if (estimatedDistance !== null && (!Number.isFinite(estimatedDistance) || estimatedDistance < 0)) {
      setSaving(false);
      setError('Estimated distance must be zero or greater.');
      return;
    }
    if (estimatedDuration !== null && (!Number.isFinite(estimatedDuration) || estimatedDuration < 0)) {
      setSaving(false);
      setError('Estimated duration must be zero or greater.');
      return;
    }

    if (stops.length < 2 || stops[0].stop_type !== 'Pickup' || stops[stops.length - 1].stop_type !== 'Delivery') {
      setSaving(false);
      setError('The first stop must be pickup and the last stop must be delivery.');
      return;
    }
    if (
      crossBorder &&
      (!stops.some((stop) => stop.stop_type === 'Pre-Border Staging') ||
        !stops.some((stop) => stop.stop_type === 'Border Crossing'))
    ) {
      setSaving(false);
      setError('Cross-border loads require both a pre-border staging stop and a border crossing stop.');
      return;
    }

    const payload = {
      load_number: form.load_number.trim(),
      carrier_id: form.carrier_id,
      truck_id: form.truck_id || null,
      driver_id: form.driver_id || null,
      broker_name: form.broker_name.trim() || null,
      broker_mc: form.broker_mc.trim() || null,
      broker_contact_email: form.broker_contact_email.trim() || null,
      broker_contact_phone: form.broker_contact_phone.trim() || null,
      corridor: form.corridor,
      currency: form.currency,
      gross_rate: grossRate,
      loaded_miles: loadedMiles,
      estimated_distance_miles: estimatedDistance,
      estimated_duration_minutes: estimatedDuration,
      eta_at: form.eta_at || null,
      pars_paps_number: form.pars_paps_number.trim() || null,
      customs_cleared: form.customs_cleared,
      commodity_description: form.commodity_description.trim() || null,
      commodity_category: form.commodity_category,
      customs_broker_name: form.customs_broker_name.trim() || null,
      customs_broker_email: form.customs_broker_email.trim() || null,
      customs_broker_phone: form.customs_broker_phone.trim() || null,
      port_of_entry: form.port_of_entry.trim() || null,
      border_delay_type: form.border_delay_type,
      border_delay_rate: borderDelayRate,
      border_delay_after_minutes: Number(form.border_delay_after_minutes) || 120,
      inspection_fee_payer: form.inspection_fee_payer,
    };

    const stopRows = stops.map((stop, index) => ({
      id: stop.id ?? null,
      stop_sequence: index + 1,
      stop_type: stop.stop_type,
      facility_name: stop.facility_name.trim() || null,
      city: stop.city.trim() || null,
      state_province: stop.state_province.trim() || null,
      appointment_time: stop.appointment_time || null,
      latitude: stop.latitude ? Number(stop.latitude) : null,
      longitude: stop.longitude ? Number(stop.longitude) : null,
    }));

    const { error: rpcError } = await supabase.rpc('save_load_with_stops_playbook', {
      p_load_id: load?.id ?? null,
      p_load: payload,
      p_stops: stopRows,
    });

    if (rpcError) {
      if (rpcError.code !== 'PGRST202') {
        setSaving(false);
        setError(rpcError.message || 'Could not save the load and stops.');
        return;
      }

      let loadId = load?.id ?? null;

      if (loadId) {
        const { error: updateError } = await supabase
          .from('loads')
          .update(payload)
          .eq('id', loadId);
        if (updateError) {
          setSaving(false);
          setError(updateError.message || 'Could not save the load.');
          return;
        }
      } else {
        const { data, error: insertError } = await supabase
          .from('loads')
          .insert(payload)
          .select('id')
          .maybeSingle();
        if (insertError || !data) {
          setSaving(false);
          setError(insertError?.message || 'Could not create the load.');
          return;
        }
        loadId = data.id;
      }

      const existingStopIds = existingStops.map((stop) => stop.id);
      const keepStopIds = stopRows
        .map((stop) => stop.id)
        .filter((id): id is string => Boolean(id));

      for (const stop of stopRows) {
        const stopPayload = {
          load_id: loadId,
          stop_sequence: stop.stop_sequence,
          stop_type: stop.stop_type,
          facility_name: stop.facility_name,
          city: stop.city,
          state_province: stop.state_province,
          appointment_time: stop.appointment_time || null,
          latitude: stop.latitude,
          longitude: stop.longitude,
        };

        const result = stop.id
          ? await supabase.from('load_stops').update(stopPayload).eq('id', stop.id).eq('load_id', loadId)
          : await supabase.from('load_stops').insert(stopPayload);

        if (result.error) {
          setSaving(false);
          setError(result.error.message || 'The load saved, but a stop could not be saved.');
          return;
        }
      }

      const removedStopIds = existingStopIds.filter((id) => !keepStopIds.includes(id));
      if (removedStopIds.length > 0) {
        const { error: deleteError } = await supabase
          .from('load_stops')
          .delete()
          .in('id', removedStopIds)
          .eq('load_id', loadId);
        if (deleteError) {
          setSaving(false);
          setError(deleteError.message || 'Could not remove deleted stops.');
          return;
        }
      }

      setSaving(false);
      onDone();
      return;
    }

    setSaving(false);
    onDone();
  }

  return (
    <form onSubmit={onSubmit}>
      <div className="max-h-[60vh] space-y-3 overflow-y-auto pr-1">
        <div className="grid grid-cols-2 gap-3">
          <Field label="Load number">
            <input
              type="text"
              required
              value={form.load_number}
              onChange={(e) => set('load_number', e.target.value)}
              className={inputCls}
              placeholder="e.g. L-24009"
            />
          </Field>
          <Field label="Current status">
            <input
              type="text"
              value={load?.status ?? 'Quoted'}
              readOnly
              className={`${inputCls} bg-gray-50 text-gray-500`}
            />
          </Field>
        </div>

        <div className="rounded-lg border border-gray-200 p-3">
          <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-gray-500">
            Commodity and restrictions
          </p>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Commodity category">
              <select
                value={form.commodity_category}
                onChange={(e) => set('commodity_category', e.target.value as LoadDraft['commodity_category'])}
                className={inputCls}
              >
                <option value="general">General</option>
                <option value="hazmat">Hazardous materials</option>
                <option value="agricultural">Agricultural</option>
                <option value="bonded">Bonded</option>
              </select>
            </Field>
            <Field label="Commodity description">
              <input
                value={form.commodity_description}
                onChange={(e) => set('commodity_description', e.target.value)}
                className={inputCls}
                placeholder="Describe freight"
              />
            </Field>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <Field label="Truck (available units first)">
            <select
              value={form.truck_id}
              onChange={(e) => set('truck_id', e.target.value)}
              className={inputCls}
            >
              <option value="">Unassigned</option>
              {trucks.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.unit_number} — {t.truck_type} {t.current_status === 'Available' ? '(Available)' : `(${t.current_status})`}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Driver">
            <select
              value={form.driver_id}
              onChange={(e) => set('driver_id', e.target.value)}
              className={inputCls}
            >
              <option value="">Unassigned</option>
              {drivers.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.full_name} {!d.fast_card_approved ? '— no FAST card' : ''}
                </option>
              ))}
            </select>
          </Field>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <Field label="Carrier">
            <select
              value={form.carrier_id}
              onChange={(e) => set('carrier_id', e.target.value)}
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
          <Field label="Corridor">
            <select
              value={form.corridor}
              onChange={(e) => set('corridor', e.target.value as Corridor)}
              className={inputCls}
            >
              <option>Domestic US</option>
              <option>Domestic CA</option>
              <option>CA -&gt; US</option>
              <option>US -&gt; CA</option>
            </select>
          </Field>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <Field label="Broker name">
            <input
              type="text"
              value={form.broker_name}
              onChange={(e) => set('broker_name', e.target.value)}
              className={inputCls}
            />
          </Field>
          <Field label="Broker MC">
            <input
              type="text"
              value={form.broker_mc}
              onChange={(e) => set('broker_mc', e.target.value)}
              className={inputCls}
            />
          </Field>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <Field label="Broker email (for invoice emails)">
            <input
              type="email"
              value={form.broker_contact_email}
              onChange={(e) => set('broker_contact_email', e.target.value)}
              className={inputCls}
              placeholder="accounting@broker.com"
            />
          </Field>
          <Field label="Broker phone">
            <input
              type="tel"
              value={form.broker_contact_phone}
              onChange={(e) => set('broker_contact_phone', e.target.value)}
              className={inputCls}
            />
          </Field>
        </div>

        <div className="grid grid-cols-3 gap-3">
          <Field label="Currency">
            <select
              value={form.currency}
              onChange={(e) => set('currency', e.target.value as Currency)}
              className={inputCls}
            >
              <option value="USD">USD</option>
              <option value="CAD">CAD</option>
            </select>
          </Field>
          <Field label="Gross rate">
            <input
              type="number"
              min={0.01}
              step="0.01"
              required
              value={form.gross_rate}
              onChange={(e) => set('gross_rate', e.target.value)}
              className={inputCls}
            />
          </Field>
          <Field label="Loaded miles">
            <input
              type="number"
              min={1}
              required
              value={form.loaded_miles}
              onChange={(e) => set('loaded_miles', e.target.value)}
              className={inputCls}
            />
          </Field>
        </div>

        <div className="rounded-lg border border-gray-200 bg-gray-50 p-3">
          <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-gray-500">
            Route planning
          </p>
          <div className="grid grid-cols-3 gap-3">
            <Field label="Estimated distance (mi)">
              <input
                type="number"
                min={0}
                step="0.1"
                value={form.estimated_distance_miles}
                onChange={(e) => set('estimated_distance_miles', e.target.value)}
                className={inputCls}
                placeholder="Optional"
              />
            </Field>
            <Field label="Estimated duration (min)">
              <input
                type="number"
                min={0}
                value={form.estimated_duration_minutes}
                onChange={(e) => set('estimated_duration_minutes', e.target.value)}
                className={inputCls}
                placeholder="Optional"
              />
            </Field>
            <Field label="ETA">
              <input
                type="datetime-local"
                value={form.eta_at}
                onChange={(e) => set('eta_at', e.target.value)}
                className={inputCls}
              />
            </Field>
          </div>
        </div>

        {crossBorder && (
          <div className="rounded-lg border border-amber-200 bg-amber-50 p-3">
            <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-amber-800">
              Cross-border booking requirements
            </p>
            <div className="grid grid-cols-2 gap-3">
              <Field label="PARS / PAPS number">
                <input
                  type="text"
                  value={form.pars_paps_number}
                  onChange={(e) => set('pars_paps_number', e.target.value)}
                  className={inputCls}
                  placeholder="PARS-… or PAPS-…"
                />
              </Field>
              <Field label="Customs broker">
                <input
                  required
                  value={form.customs_broker_name}
                  onChange={(e) => set('customs_broker_name', e.target.value)}
                  className={inputCls}
                  placeholder="Designated customs broker"
                />
              </Field>
              <Field label="Customs broker email">
                <input type="email" value={form.customs_broker_email} onChange={(e) => set('customs_broker_email', e.target.value)} className={inputCls} />
              </Field>
              <Field label="Customs broker phone">
                <input type="tel" value={form.customs_broker_phone} onChange={(e) => set('customs_broker_phone', e.target.value)} className={inputCls} />
              </Field>
              <Field label="Port of entry">
                <input required value={form.port_of_entry} onChange={(e) => set('port_of_entry', e.target.value)} className={inputCls} placeholder="e.g. Peace Bridge" />
              </Field>
              <Field label="Border delay terms">
                <select value={form.border_delay_type} onChange={(e) => set('border_delay_type', e.target.value as LoadDraft['border_delay_type'])} className={inputCls}>
                  <option value="hourly">Hourly detention rate</option>
                  <option value="flat">Flat delay rate</option>
                </select>
              </Field>
              <Field label="Delay rate">
                <input type="number" min="0.01" step="0.01" value={form.border_delay_rate} onChange={(e) => set('border_delay_rate', e.target.value)} className={inputCls} required />
              </Field>
              <Field label="Delay starts after (minutes)">
                <input type="number" min="0" value={form.border_delay_after_minutes} onChange={(e) => set('border_delay_after_minutes', e.target.value)} className={inputCls} />
              </Field>
              <Field label="Inspection fee paid by">
                <select value={form.inspection_fee_payer} onChange={(e) => set('inspection_fee_payer', e.target.value as LoadDraft['inspection_fee_payer'])} className={inputCls}>
                  <option value="broker">Broker</option>
                  <option value="shipper">Shipper</option>
                  <option value="carrier">Carrier</option>
                  <option value="other">Other (see notes)</option>
                </select>
              </Field>
            </div>
            <p className="mt-2 text-xs text-amber-700">
              Carrier readiness is checked before booking. Customs and eManifest clearance
              must be verified separately before the driver can record a border crossing.
            </p>
            {checkingReadiness && <p className="mt-2 text-xs text-gray-600">Checking carrier readiness…</p>}
            {!checkingReadiness && readiness && !readiness.approved && (
              <ul className="mt-2 list-inside list-disc text-xs text-red-700">
                {readiness.blockers.map((blocker) => <li key={blocker}>{blocker}</li>)}
              </ul>
            )}
            {readiness?.approved && (
              <p className="mt-2 text-xs font-medium text-green-700">Carrier readiness approved.</p>
            )}
          </div>
        )}

        <div className="rounded-lg border border-gray-200 p-3">
          <div className="mb-2 flex items-center justify-between">
            <p className="text-xs font-semibold uppercase tracking-wide text-gray-500">
              Stops
            </p>
            <button
              type="button"
              onClick={() => setStops((ss) => [...ss, emptyStop()])}
              className="inline-flex items-center gap-1 rounded-lg border border-gray-300 px-2 py-1 text-xs font-medium text-gray-700 hover:bg-gray-50"
            >
              <Plus className="h-3.5 w-3.5" /> Add stop
            </button>
          </div>
          {stops.length === 0 && (
            <p className="text-xs text-gray-400">
              No stops. Add at least a pickup and delivery.
            </p>
          )}
          <div className="space-y-2">
            {stops.map((s, i) => (
              <div key={s.key} className="rounded-lg bg-gray-50 p-2.5">
                <div className="mb-2 flex items-center justify-between">
                  <span className="text-xs font-medium text-gray-500">
                    Stop {i + 1}
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      setStops((ss) => ss.filter((x) => x.key !== s.key))
                    }
                    className="rounded p-1 text-gray-400 hover:bg-gray-200 hover:text-red-600"
                    title="Remove stop"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <select
                    value={s.stop_type}
                    onChange={(e) =>
                      updateStop(s.key, { stop_type: e.target.value as StopType })
                    }
                    className={inputCls}
                  >
                    <option>Pickup</option>
                    <option>Pre-Border Staging</option>
                    <option>Border Crossing</option>
                    <option>Delivery</option>
                  </select>
                  <input
                    type="text"
                    value={s.facility_name}
                    onChange={(e) =>
                      updateStop(s.key, { facility_name: e.target.value })
                    }
                    placeholder="Facility name"
                    className={inputCls}
                  />
                  <input
                    type="text"
                    value={s.city}
                    onChange={(e) => updateStop(s.key, { city: e.target.value })}
                    placeholder="City"
                    className={inputCls}
                  />
                  <input
                    type="text"
                    value={s.state_province}
                    onChange={(e) =>
                      updateStop(s.key, { state_province: e.target.value })
                    }
                    placeholder="State / Province"
                    className={inputCls}
                  />
                  <input
                    type="number"
                    step="any"
                    value={s.latitude}
                    onChange={(e) =>
                      updateStop(s.key, { latitude: e.target.value })
                    }
                    placeholder="Latitude"
                    className={inputCls}
                  />
                  <input
                    type="number"
                    step="any"
                    value={s.longitude}
                    onChange={(e) =>
                      updateStop(s.key, { longitude: e.target.value })
                    }
                    placeholder="Longitude"
                    className={inputCls}
                  />
                  <input
                    type="datetime-local"
                    value={s.appointment_time}
                    onChange={(e) =>
                      updateStop(s.key, { appointment_time: e.target.value })
                    }
                    className={`${inputCls} col-span-2`}
                  />
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      <FormFooter
        error={error}
        saving={saving}
        onCancel={onDone}
        submitLabel={load ? 'Save changes' : 'Create load'}
      />
    </form>
  );
}
