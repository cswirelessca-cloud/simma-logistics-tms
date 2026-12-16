import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  MapPin,
  Flag,
  Building2,
  Truck as TruckIcon,
  Clock,
  Upload,
  ShieldCheck,
  ShieldAlert,
  CheckCircle2,
  Circle,
  Loader2,
  Navigation,
  FileText,
} from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/lib/auth';
import MessageThread from '@/components/MessageThread';
import SignaturePad from '@/components/SignaturePad';
import TripExpenses from '@/components/TripExpenses';
import {
  customsStatus,
  ratePerMile,
  type Driver,
  type Load,
  type LoadDocument,
  type LoadClearance,
  type LoadStop,
  type LoadStatus,
  type StopType,
  type Truck,
  type DocType,
} from '@/lib/types';
import { loadStatusBadgeCls, formatMoney } from '@/components/loadBadges';
import { getStorageObjectPath } from '@/lib/storageDocuments';
import { queueOfflineAction } from '@/lib/offlineQueue';

interface LoadBundle {
  load: Load;
  stops: LoadStop[];
  docs: LoadDocument[];
  clearances: LoadClearance[];
}

type LocationTrackingStatus =
  | 'inactive'
  | 'requesting'
  | 'active'
  | 'sync_pending'
  | 'denied'
  | 'unavailable'
  | 'unsupported';

const GPS_TRACKING_STATUSES: LoadStatus[] = [
  'At Pickup',
  'In Transit',
  'At Pre-Border Stop',
  'At Border',
  'Crossed Border',
];

interface DriverViewProps {
  /** When set (admin preview mode), show this driver's data instead of the signed-in user's. */
  previewDriverId?: string;
  /** Admin preview mode: everything is view-only, no actions fire. */
  readOnly?: boolean;
}

export default function DriverView({ previewDriverId, readOnly = false }: DriverViewProps) {
  const { profile } = useAuth();
  const [driver, setDriver] = useState<Driver | null>(null);
  const [trucks, setTrucks] = useState<Truck[]>([]);
  const [bundles, setBundles] = useState<LoadBundle[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [locationTrackingStatus, setLocationTrackingStatus] =
    useState<LocationTrackingStatus>('inactive');

  const fetchData = useCallback(async () => {
    setLoading(true);
    setError(null);

    let driverRow: Driver | null = null;
    if (previewDriverId) {
      const { data } = await supabase
        .from('drivers')
        .select('*')
        .eq('id', previewDriverId)
        .maybeSingle();
      driverRow = (data as Driver) ?? null;
    } else if (profile) {
      const { data } = await supabase
        .from('drivers')
        .select('*')
        .eq('user_id', profile.id)
        .maybeSingle();
      driverRow = (data as Driver) ?? null;
    }

    if (!driverRow) {
      setDriver(null);
      setBundles([]);
      setLoading(false);
      return;
    }

    // Staff previewing: query by driver_id directly (bypasses the user_id RLS path).
    // Signed-in drivers: RLS already scopes loads to their own driver_id.
    const loadsRes = previewDriverId
      ? await supabase.from('loads').select('*').eq('driver_id', driverRow.id).order('status')
      : await supabase.from('loads').select('*').order('status');
    const stopsRes = await supabase.from('load_stops').select('*').order('stop_sequence');
    const docsRes = await supabase.from('documents').select('*');
    const trucksRes = await supabase.from('trucks').select('*');
    const clearancesRes = await supabase.from('load_clearances').select('*');

    if (loadsRes.error || stopsRes.error || docsRes.error || trucksRes.error || clearancesRes.error) {
      setError('Could not load your assignments. Please refresh.');
      setLoading(false);
      return;
    }

    const stops = stopsRes.data as LoadStop[];
    const docs = docsRes.data as LoadDocument[];
    const clearances = clearancesRes.data as LoadClearance[];
    setDriver(driverRow);
    setTrucks(trucksRes.data as Truck[]);
    setBundles(
      (loadsRes.data as Load[])
        .map((l) => ({
          load: l,
          stops: stops.filter((s) => s.load_id === l.id),
          docs: docs.filter((d) => d.load_id === l.id),
          clearances: clearances.filter((c) => c.load_id === l.id),
        }))
    );
    setLoading(false);
  }, [profile, previewDriverId]);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  // Active load = the first load not yet fully delivered/invoiced
  const activeStatuses: LoadStatus[] = [
    'Quoted', 'Booked', 'At Pickup', 'In Transit', 'At Pre-Border Stop', 'At Border', 'Crossed Border',
  ];
  const activeLoads = bundles.filter((b) => activeStatuses.includes(b.load.status));
  const trackingLoad = activeLoads.find(({ load }) => GPS_TRACKING_STATUSES.includes(load.status));
  const trackingLoadId = trackingLoad?.load.id ?? null;
  const completed = bundles.filter((b) => !activeStatuses.includes(b.load.status));

  useEffect(() => {
    if (readOnly || !driver || !trackingLoadId) {
      setLocationTrackingStatus('inactive');
      return;
    }
    if (!navigator.geolocation) {
      setLocationTrackingStatus('unsupported');
      return;
    }

    setLocationTrackingStatus('requesting');

    let zones: Array<{
      id: string;
      name: string;
      latitude: number;
      longitude: number;
      radius_meters: number;
      active: boolean;
    }> = [];
    const insideZones = new Set<string>();

    supabase
      .from('geofence_zones')
      .select('id,name,latitude,longitude,radius_meters,active')
      .eq('active', true)
      .then(({ data }) => {
        zones = (data as typeof zones) ?? [];
      });

    function distanceMeters(
      lat1: number,
      lon1: number,
      lat2: number,
      lon2: number
    ): number {
      const earthRadius = 6371000;
      const toRadians = (value: number) => value * Math.PI / 180;
      const dLat = toRadians(lat2 - lat1);
      const dLon = toRadians(lon2 - lon1);
      const a =
        Math.sin(dLat / 2) * Math.sin(dLat / 2) +
        Math.cos(toRadians(lat1)) * Math.cos(toRadians(lat2)) *
        Math.sin(dLon / 2) * Math.sin(dLon / 2);
      return 2 * earthRadius * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    }

    const watchId = navigator.geolocation.watchPosition(
      async (position) => {
        const coords = position.coords;
        const positionPayload = {
          driver_id: driver.id,
          load_id: trackingLoadId,
          latitude: coords.latitude,
          longitude: coords.longitude,
          accuracy_meters: coords.accuracy,
          heading: coords.heading,
          speed_meters_per_second: coords.speed,
          recorded_at: new Date(position.timestamp).toISOString(),
        };
        if (!navigator.onLine) {
          queueOfflineAction({ kind: 'gps_position', payload: positionPayload });
          setLocationTrackingStatus('sync_pending');
        } else {
          const { error } = await supabase.from('gps_positions').insert(positionPayload);
          if (error) {
            queueOfflineAction({ kind: 'gps_position', payload: positionPayload });
            setLocationTrackingStatus('sync_pending');
          } else {
            setLocationTrackingStatus('active');
          }
        }

        for (const zone of zones) {
          const distance = distanceMeters(
            coords.latitude,
            coords.longitude,
            zone.latitude,
            zone.longitude
          );
          const wasInside = insideZones.has(zone.id);
          const isInside = distance <= zone.radius_meters;

          if (isInside && !wasInside) {
            insideZones.add(zone.id);
            await supabase.from('geofence_events').insert({
              zone_id: zone.id,
              driver_id: driver.id,
              load_id: trackingLoadId,
              event_type: 'entered',
            });
          } else if (!isInside && wasInside) {
            insideZones.delete(zone.id);
            await supabase.from('geofence_events').insert({
              zone_id: zone.id,
              driver_id: driver.id,
              load_id: trackingLoadId,
              event_type: 'exited',
            });
          }
        }
      },
      (positionError) => {
        setLocationTrackingStatus(
          positionError.code === 1 ? 'denied' : 'unavailable'
        );
      },
      {
        enableHighAccuracy: true,
        maximumAge: 15000,
        timeout: 30000,
      }
    );

    return () => navigator.geolocation.clearWatch(watchId);
  }, [driver, readOnly, trackingLoadId]);

  if (loading) {
    return (
      <div className="flex min-h-[60vh] items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-gray-400" />
      </div>
    );
  }

  if (error) {
    return (
      <div className="rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div>
    );
  }

  if (!driver) {
    return (
      <div className="rounded-xl border border-gray-200 bg-white p-8 text-center text-sm text-gray-500">
        No driver record is linked to your account yet. Ask dispatch to link it.
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-md space-y-4 pb-16">
      <div className="rounded-2xl bg-slate-900 p-5 text-white">
        <p className="text-xs uppercase tracking-wide text-slate-400">Driver</p>
        <h2 className="mt-0.5 text-xl font-semibold">{driver.full_name}</h2>
        <div className="mt-2 flex items-center gap-2 text-sm text-slate-300">
          <TruckIcon className="h-4 w-4" />
          {(() => {
            const truck = driver.assigned_truck_id
              ? trucks.find((t) => t.id === driver.assigned_truck_id)
              : undefined;
            return truck ? `${truck.unit_number} · ${truck.truck_type}` : 'No unit assigned';
          })()}
        </div>
        {!driver.fast_card_approved && (
          <div className="mt-3 flex items-center gap-1.5 rounded-lg bg-amber-500/20 px-3 py-2 text-xs text-amber-200">
            <ShieldAlert className="h-4 w-4 shrink-0" />
            No FAST card on file — border crossings may be restricted
          </div>
        )}
      </div>

      {!readOnly && (
        <div
          role="status"
          className={`rounded-xl px-4 py-3 text-sm ${
            locationTrackingStatus === 'active'
              ? 'bg-green-50 text-green-800'
              : locationTrackingStatus === 'sync_pending'
                ? 'bg-amber-50 text-amber-800'
                : locationTrackingStatus === 'denied' ||
                    locationTrackingStatus === 'unavailable' ||
                    locationTrackingStatus === 'unsupported'
                  ? 'bg-red-50 text-red-700'
                  : 'bg-slate-50 text-slate-600'
          }`}
        >
          {locationTrackingStatus === 'active' && trackingLoad
            ? `Location sharing is on for load ${trackingLoad.load.load_number}. Authorized dispatch staff can see your current location while this load is active.`
            : locationTrackingStatus === 'requesting'
              ? 'Requesting location access for your active trip.'
              : locationTrackingStatus === 'sync_pending'
                ? 'Your location was captured, but updates are waiting to sync. They will be sent when the connection is available.'
                : locationTrackingStatus === 'denied'
                  ? 'Location permission is off. Dispatch will not receive your current location; enable device location permission if tracking is required for this trip.'
                  : locationTrackingStatus === 'unsupported'
                    ? 'This browser does not support location sharing.'
                    : locationTrackingStatus === 'unavailable'
                      ? 'Your location is currently unavailable. Check your device location settings and connection.'
                      : trackingLoad
                        ? `Location sharing starts when your assigned load reaches ${GPS_TRACKING_STATUSES[0]}.`
                        : 'Location sharing is off because you do not have a load in an active trip status.'}
        </div>
      )}

      {activeLoads.length > 0 ? (
        activeLoads.map((bundle) => (
          <ActiveLoadCard
            key={bundle.load.id}
            bundle={bundle}
            onChanged={fetchData}
            readOnly={readOnly}
          />
        ))
      ) : (
        <div className="rounded-2xl border border-gray-200 bg-white p-6 text-center">
          <CheckCircle2 className="mx-auto h-8 w-8 text-green-500" />
          <p className="mt-2 text-sm font-medium text-gray-900">No active load</p>
          <p className="mt-1 text-sm text-gray-500">
            You're all caught up. Dispatch will assign your next load here.
          </p>
        </div>
      )}

      {completed.length > 0 && (
        <div className="rounded-2xl border border-gray-200 bg-white">
          <p className="border-b border-gray-100 px-4 py-3 text-xs font-semibold uppercase tracking-wide text-gray-400">
            Completed ({completed.length})
          </p>
          <ul className="divide-y divide-gray-100">
            {completed.map(({ load: l }) => (
              <li key={l.id} className="flex items-center justify-between px-4 py-3">
                <div>
                  <p className="text-sm font-medium text-gray-900">{l.load_number}</p>
                  <p className="text-xs text-gray-500">{l.corridor}</p>
                </div>
                <span className={loadStatusBadgeCls(l.status)}>{l.status}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

// ===== Active load card =====

function ActiveLoadCard({
  bundle,
  onChanged,
  readOnly = false,
}: {
  bundle: LoadBundle;
  onChanged: () => void;
  readOnly?: boolean;
}) {
  const { load: l, stops } = bundle;
  const pickup = stops.find((s) => s.stop_type === 'Pickup');
  const staging = stops.find((s) => s.stop_type === 'Pre-Border Staging');
  const border = stops.find((s) => s.stop_type === 'Border Crossing');
  const delivery = stops.find((s) => s.stop_type === 'Delivery');
  const cs = customsStatus(l, bundle.docs);

  return (
    <div className="rounded-2xl border border-gray-200 bg-white shadow-sm">
      <div className="flex items-center justify-between border-b border-gray-100 px-4 py-3">
        <div>
          <p className="text-xs uppercase tracking-wide text-gray-400">Active load</p>
          <h3 className="text-lg font-semibold text-gray-900">{l.load_number}</h3>
        </div>
        <span className={loadStatusBadgeCls(l.status)}>{l.status}</span>
      </div>

      <div className="space-y-0 px-4 py-4">
        <StopRow
          icon={<Building2 className="h-5 w-5" />}
          tint="text-blue-600 bg-blue-50"
          label="Pickup"
          stop={pickup}
        />
        <Spoke done={!!pickup?.actual_arrival_time} />
        {staging && (
          <>
            <StopRow
              icon={<Clock className="h-5 w-5" />}
              tint="text-amber-600 bg-amber-50"
              label="Pre-Border Staging — wait for clearance"
              stop={staging}
            />
            <Spoke done={!!staging.actual_arrival_time} />
          </>
        )}
        {border && (
          <>
            <StopRow
              icon={<Flag className="h-5 w-5" />}
              tint="text-amber-600 bg-amber-50"
              label="Border Crossing"
              stop={border}
            />
            <Spoke done={!!border.actual_arrival_time} />
          </>
        )}
        <StopRow
          icon={<MapPin className="h-5 w-5" />}
          tint="text-green-600 bg-green-50"
          label="Delivery"
          stop={delivery}
        />
      </div>

      <div className="grid grid-cols-3 gap-2 border-t border-gray-100 px-4 py-3 text-center">
        <div>
          <p className="text-xs text-gray-500">Gross</p>
          <p className="text-sm font-semibold text-gray-900">
            {formatMoney(l.gross_rate, l.currency)}
          </p>
        </div>
        <div>
          <p className="text-xs text-gray-500">Miles</p>
          <p className="text-sm font-semibold text-gray-900">{l.loaded_miles}</p>
        </div>
        <div>
          <p className="text-xs text-gray-500">RPM</p>
          <p className="text-sm font-semibold text-gray-900">
            {ratePerMile(l) !== null ? `$${ratePerMile(l)!.toFixed(2)}` : '—'}
          </p>
        </div>
      </div>

      {cs && (
        <div
          className={`mx-4 mb-3 flex items-center gap-2 rounded-lg px-3 py-2 text-xs font-medium ${
            cs.level === 'ready'
              ? 'bg-green-50 text-green-700'
              : 'bg-red-50 text-red-700'
          }`}
        >
          {cs.level === 'ready' ? (
            <ShieldCheck className="h-4 w-4 shrink-0" />
          ) : (
            <ShieldAlert className="h-4 w-4 shrink-0" />
          )}
          {cs.level === 'ready'
            ? `Customs ready${l.pars_paps_number ? ` · ${l.pars_paps_number}` : ''}`
            : `Missing: ${cs.missing.join(', ')}`}
        </div>
      )}
      {cs && l.pars_paps_number && (
        <div className="mx-4 mb-3 rounded-lg bg-gray-50 px-3 py-2 text-xs text-gray-600">
          PARS/PAPS: <span className="font-mono font-semibold">{l.pars_paps_number}</span>
        </div>
      )}
      {(l.corridor === 'CA -> US' || l.corridor === 'US -> CA') && (
        <div className="mx-4 mb-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
          Stop at the pre-border location and wait. Do not approach or cross until dispatch confirms both customs entry and eManifest are accepted.
          <div className="mt-1 grid grid-cols-2 gap-1">
            {(['customs_entry', 'emanifest'] as const).map((type) => {
              const status = bundle.clearances.find((c) => c.clearance_type === type)?.status ?? 'not_started';
              return (
                <span key={type}>
                  {type === 'customs_entry' ? 'Customs' : 'eManifest'}: {status.replace('_', ' ')}
                </span>
              );
            })}
          </div>
        </div>
      )}

      <div className="px-4 pb-4">
        <StatusButtons bundle={bundle} onChanged={onChanged} readOnly={readOnly} />
      </div>
      {!readOnly && (
        <div className="border-t border-gray-100 px-4 py-4">
          <MessageThread loadId={l.id} />
        </div>
      )}
      <div className="border-t border-gray-100 px-4 py-4">
        <TripExpenses loadId={l.id} onChanged={onChanged} readOnly={readOnly} />
      </div>
      <div className="border-t border-gray-100 px-4 py-4">
        <DocumentUploader bundle={bundle} onChanged={onChanged} readOnly={readOnly} />
      </div>
    </div>
  );
}

function StopRow({
  icon,
  tint,
  label,
  stop,
}: {
  icon: React.ReactNode;
  tint: string;
  label: string;
  stop?: LoadStop;
}) {
  const mapsUrl = stop
    ? `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(
        [stop.facility_name, stop.city, stop.state_province].filter(Boolean).join(', ')
      )}`
    : null;
  return (
    <div className="flex items-start gap-3">
      <div className={`rounded-full p-2 ${tint}`}>{icon}</div>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <p className="text-xs font-semibold uppercase tracking-wide text-gray-400">
            {label}
          </p>
          {stop?.actual_arrival_time && (
            <span className="inline-flex items-center gap-1 rounded-full bg-green-50 px-1.5 py-0.5 text-[10px] font-medium text-green-700">
              <CheckCircle2 className="h-3 w-3" />
              {new Date(stop.actual_arrival_time).toLocaleTimeString([], {
                hour: '2-digit',
                minute: '2-digit',
              })}
            </span>
          )}
        </div>
        {stop ? (
          <>
            <p className="truncate text-sm font-medium text-gray-900">
              {stop.facility_name ?? '—'}
            </p>
            <p className="text-xs text-gray-500">
              {stop.city}
              {stop.state_province ? `, ${stop.state_province}` : ''}
            </p>
            {stop.appointment_time && (
              <p className="mt-0.5 flex items-center gap-1 text-xs text-gray-500">
                <Clock className="h-3 w-3" />
                {new Date(stop.appointment_time).toLocaleString([], {
                  month: 'short',
                  day: 'numeric',
                  hour: '2-digit',
                  minute: '2-digit',
                })}
              </p>
            )}
            {mapsUrl && (
              <a
                href={mapsUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="mt-1.5 inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800"
              >
                <Navigation className="h-3.5 w-3.5" /> Open Route in Maps
              </a>
            )}
          </>
        ) : (
          <p className="text-sm text-gray-400">Not on route</p>
        )}
      </div>
    </div>
  );
}

function Spoke({ done }: { done: boolean }) {
  return (
    <div className="ml-[22px] h-5 w-0.5" style={{ backgroundColor: done ? '#22c55e' : '#e5e7eb' }} />
  );
}

// ===== Status buttons =====

const STATUS_FLOW: { status: LoadStatus; stopType: StopType; label: string }[] = [
  { status: 'At Pickup', stopType: 'Pickup', label: 'Arrived at Pickup' },
  { status: 'In Transit', stopType: 'Pickup', label: 'Loaded & Departed' },
  { status: 'At Pre-Border Stop', stopType: 'Pre-Border Staging', label: 'Arrived at Pre-Border Stop' },
  { status: 'At Border', stopType: 'Border Crossing', label: 'At Border' },
  { status: 'Crossed Border', stopType: 'Border Crossing', label: 'Confirm Border Crossing' },
  { status: 'Delivered', stopType: 'Delivery', label: 'Delivered' },
];

function StatusButtons({
  bundle,
  onChanged,
  readOnly = false,
}: {
  bundle: LoadBundle;
  onChanged: () => void;
  readOnly?: boolean;
}) {
  const { load: l, stops } = bundle;
  const [busy, setBusy] = useState<LoadStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [signing, setSigning] = useState(false);
  const crossBorder = l.corridor === 'CA -> US' || l.corridor === 'US -> CA';
  const flow = crossBorder
    ? STATUS_FLOW
    : STATUS_FLOW.filter((step) =>
        !['At Pre-Border Stop', 'At Border', 'Crossed Border'].includes(step.status)
      );

  const currentIdx = flow.findIndex((s) => s.status === l.status);
  const nextIdx =
    currentIdx === -1 ? (l.status === 'Booked' ? 0 : -1) : currentIdx + 1;
  const next = nextIdx >= 0 && nextIdx < flow.length ? flow[nextIdx] : null;
  const clearanceReady = !crossBorder || (
    Boolean(l.pars_paps_number) &&
    ['Rate Confirmation', 'BOL', 'Commercial Invoice', 'PARS/PAPS Barcode Photo'].every((type) =>
      bundle.docs.some((doc) => doc.doc_type === type && doc.verified)
    ) &&
    ['customs_entry', 'emanifest'].every((type) =>
      bundle.clearances.some((clearance) =>
        clearance.clearance_type === type && clearance.status === 'accepted'
      )
    )
  );

  async function tap(step: (typeof STATUS_FLOW)[number]) {
    // Delivery requires a receiver signature first
    if (step.status === 'Delivered') {
      setSigning(true);
      return;
    }
    await applyStep(step);
  }

  async function applyStep(step: (typeof STATUS_FLOW)[number]) {
    setBusy(step.status);
    setError(null);
    if (!navigator.onLine) {
      queueOfflineAction({
        kind: 'load_status',
        payload: { loadId: l.id, nextStatus: step.status },
      });
      setBusy(null);
      setError('Status saved offline. It will sync when your connection returns.');
      return;
    }
    const { error: err } = await supabase.rpc('advance_load_status', {
      p_load_id: l.id,
      p_new_status: step.status,
    });
    if (err) {
      setError(err.message || 'Could not update the status. Try again.');
      setBusy(null);
      return;
    }
    const { error: stopError } = await supabase.rpc('set_load_stop_actual_time', {
      p_load_id: l.id,
      p_stop_type: step.stopType,
    });
    if (stopError) {
      setError(stopError.message || 'Status updated but the stop time was not recorded.');
      setBusy(null);
      onChanged();
      return;
    }
    setBusy(null);
    onChanged();
  }

  async function saveSignature(dataUrl: string) {
    const deliverStep = flow.find((s) => s.status === 'Delivered');
    if (!deliverStep) return;
    try {
      const res = await fetch(dataUrl);
      const blob = await res.blob();
      const path = `${l.id}/Signed_POD_signature_${Date.now()}.png`;
      const { error: upErr } = await supabase.storage
        .from('load-documents')
        .upload(path, blob, { contentType: 'image/png' });
      if (upErr) {
        setError('Signature could not be saved. Try again.');
        return;
      }
      const { error: rpcErr } = await supabase.rpc('add_load_document', {
        p_load_id: l.id,
        p_doc_type: 'Signed POD',
        p_file_path: path,
      });
      if (rpcErr) {
        setError('Signature saved but could not be linked. Try again.');
        return;
      }
      setSigning(false);
      await applyStep(deliverStep);
    } catch {
      setError('Could not save the signature. Try again.');
    }
  }

  if (readOnly) {
    return (
      <p className="rounded-lg bg-blue-50 px-3 py-2 text-center text-xs font-medium text-blue-700">
        Read-only preview — actions are disabled
      </p>
    );
  }

  if (l.status === 'Quoted') {
    return (
      <p className="rounded-lg bg-amber-50 px-3 py-2 text-center text-xs font-medium text-amber-800">
        Waiting for dispatch to confirm broker acceptance and book this load.
      </p>
    );
  }

  if (l.status === 'Delivered') {
    return (
      <p className="rounded-lg bg-green-50 px-3 py-2 text-center text-sm font-medium text-green-800">
        Delivery recorded. Dispatch will verify the signed POD before billing.
      </p>
    );
  }

  if (l.status === 'POD Uploaded' || l.status === 'Invoiced') {
    return (
      <p className="rounded-lg bg-green-50 px-3 py-2 text-center text-sm font-medium text-green-700">
        Load complete — paperwork received.
      </p>
    );
  }

  return (
    <>
      {signing && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-gray-900/50 p-4">
          <div className="w-full max-w-md rounded-2xl bg-white p-4 shadow-2xl">
            <div className="mb-3 flex items-center justify-between">
              <h3 className="text-base font-semibold text-gray-900">Deliver {l.load_number}</h3>
              <button
                onClick={() => setSigning(false)}
                className="rounded-lg px-2 py-1 text-sm text-gray-500 hover:bg-gray-100"
              >
                Cancel
              </button>
            </div>
            <SignaturePad onConfirm={saveSignature} busy={busy !== null} />
          </div>
        </div>
      )}
      <div>
      <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-gray-400">
        {next ? 'Next action' : 'Waiting on dispatch'}
      </p>
      {next ? (
        <button
          onClick={() => tap(next)}
          disabled={busy !== null || (next.status === 'Crossed Border' && !clearanceReady)}
          className={`flex min-h-[56px] w-full items-center justify-center gap-2 rounded-xl text-base font-semibold shadow-sm disabled:opacity-60 ${
            next.status === 'Crossed Border' && !clearanceReady
              ? 'bg-gray-200 text-gray-600'
              : 'bg-green-600 text-white active:scale-[0.98] active:bg-green-700'
          }`}
        >
          {busy !== null && busy !== next.status ? (
            <>
              <Loader2 className="h-5 w-5 animate-spin" /> Updating…
            </>
          ) : busy === next.status ? (
            <>
              <Loader2 className="h-5 w-5 animate-spin" /> Recording…
            </>
          ) : (
            next.status === 'Crossed Border' && !clearanceReady
              ? 'Waiting for customs and eManifest clearance'
              : next.label
          )}
        </button>
      ) : (
        <div className="grid grid-cols-2 gap-2">
          {flow.map((s) => {
            const done = stops.some(
              (st) => st.stop_type === s.stopType && st.actual_arrival_time !== null
            );
            return (
              <button
                key={s.status}
                onClick={() => tap(s)}
                disabled={busy !== null}
                className={`flex min-h-[52px] items-center justify-center gap-2 rounded-xl px-3 text-sm font-semibold active:scale-[0.98] disabled:opacity-60 ${
                  done
                    ? 'bg-green-50 text-green-700 ring-1 ring-inset ring-green-600/20'
                    : 'bg-gray-100 text-gray-700'
                }`}
              >
                {busy === s.status ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : done ? (
                  <CheckCircle2 className="h-4 w-4" />
                ) : (
                  <Circle className="h-4 w-4" />
                )}
                {s.label}
              </button>
            );
          })}
        </div>
      )}
      {error && (
        <p className="mt-2 rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700">{error}</p>
      )}
      <p className="mt-2 text-center text-[11px] text-gray-400">
        Timestamps are recorded automatically when you tap.
      </p>
      </div>
    </>
  );
}

// ===== Document upload =====

const UPLOAD_TYPES: { type: DocType; label: string }[] = [
  { type: 'BOL', label: 'BOL' },
  { type: 'Commercial Invoice', label: 'Commercial invoice' },
  { type: 'PARS/PAPS Barcode Photo', label: 'PARS/PAPS barcode photo' },
  { type: 'Customs Clearance', label: 'Customs stamp' },
  { type: 'Signed POD', label: 'Signed POD' },
  { type: 'Detention/Lumper Receipt', label: 'Detention/lumper receipt' },
  { type: 'Inspection Evidence', label: 'Inspection evidence' },
];

function DocumentUploader({
  bundle,
  onChanged,
  readOnly = false,
}: {
  bundle: LoadBundle;
  onChanged: () => void;
  readOnly?: boolean;
}) {
  const { load: l, docs } = bundle;
  const [uploading, setUploading] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const mine = useMemo(() => docs, [docs]);

  if (readOnly) {
    return (
      <div>
        <p className="mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-gray-400">
          <Upload className="h-3.5 w-3.5" /> Paperwork (view only)
        </p>
        {mine.length === 0 ? (
          <p className="text-sm text-gray-400">No documents uploaded.</p>
        ) : (
          <ul className="space-y-1">
            {mine.map((d) => (
              <DocLinkRow key={d.id} doc={d} />
            ))}
          </ul>
        )}
      </div>
    );
  }

  async function onPick(docType: DocType, file: File) {
    setError(null);
    setUploading(docType);
    try {
      const ext = file.name.split('.').pop() || 'bin';
      const path = `${l.id}/${docType.replace(/ /g, '_')}_${Date.now()}.${ext}`;
      const { error: upErr } = await supabase.storage
        .from('load-documents')
        .upload(path, file, { upsert: false });
      if (upErr) {
        setError('Upload failed. Use a photo (JPG/PNG) or PDF up to 50 MB.');
        setUploading(null);
        return;
      }
      const { error: rpcErr } = await supabase.rpc('add_load_document', {
        p_load_id: l.id,
        p_doc_type: docType,
        p_file_path: path,
      });
      if (rpcErr) {
        setError('File uploaded but could not be linked to the load. Try again.');
        setUploading(null);
        return;
      }
      setUploading(null);
      onChanged();
    } catch {
      setError('Upload failed. Please try again.');
      setUploading(null);
    }
  }

  return (
    <div>
      <p className="mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-gray-400">
        <Upload className="h-3.5 w-3.5" /> Paperwork
      </p>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        {UPLOAD_TYPES.map(({ type, label }) => {
          const existing = mine.find((d) => d.doc_type === type);
          return (
            <label
              key={type}
              className={`flex min-h-[72px] cursor-pointer flex-col items-center justify-center gap-1 rounded-xl border-2 border-dashed px-2 py-2 text-center active:scale-[0.98] ${
                existing
                  ? 'border-green-300 bg-green-50'
                  : 'border-gray-300 bg-gray-50 hover:border-gray-400'
              }`}
            >
              {uploading === type ? (
                <Loader2 className="h-5 w-5 animate-spin text-gray-400" />
              ) : existing ? (
                <CheckCircle2 className="h-5 w-5 text-green-600" />
              ) : (
                <Upload className="h-5 w-5 text-gray-400" />
              )}
              <span
                className={`text-[11px] font-medium leading-tight ${
                  existing ? 'text-green-700' : 'text-gray-600'
                }`}
              >
                {existing ? label : `Upload ${label}`}
              </span>
              {existing && (
                <span className="text-[10px] text-green-600">
                  {new Date(existing.uploaded_at).toLocaleDateString()}
                </span>
              )}
              <input
                type="file"
                accept="image/jpeg,image/png,image/heic,image/webp,application/pdf"
                capture="environment"
                className="hidden"
                disabled={uploading !== null}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  if (file) onPick(type, file);
                }}
              />
            </label>
          );
        })}
      </div>
      {mine.some((d) => d.doc_type === 'Signed POD' && d.file_url) && (
        <ul className="mt-2 space-y-1">
          {mine.filter((d) => d.file_url).map((d) => (
            <li key={`view-${d.id}`}>
              <DocLinkRow doc={d} />
            </li>
          ))}
        </ul>
      )}
      {error && (
        <p className="mt-2 rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700">{error}</p>
      )}
      <p className="mt-2 text-[11px] text-gray-400">
        Photos and PDFs only, up to 50 MB. Dispatch verifies each document.
      </p>
    </div>
  );
}

// Tap-to-view link that mints a short-lived private URL on demand
function DocLinkRow({ doc }: { doc: LoadDocument }) {
  const [busy, setBusy] = useState(false);
  const storagePath = getStorageObjectPath(doc.file_url);

  async function open() {
    if (!storagePath) return;
    setBusy(true);
    const { data, error } = await supabase.storage
      .from('load-documents')
      .createSignedUrl(storagePath, 300);
    setBusy(false);
    if (error || !data) return;
    window.open(data.signedUrl, '_blank', 'noopener,noreferrer');
  }

  return (
    <button
      onClick={open}
      disabled={busy || !storagePath}
      title={!storagePath ? 'Document is not stored in private load storage.' : undefined}
      className="inline-flex items-center gap-1.5 rounded-lg bg-gray-100 px-2.5 py-1 text-xs font-medium text-gray-700 hover:bg-gray-200 disabled:opacity-50"
    >
      {busy ? <Loader2 className="h-3 w-3 animate-spin" /> : <FileText className="h-3 w-3" />}
      View {doc.doc_type}
    </button>
  );
}

