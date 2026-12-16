import { useEffect, useMemo, useState } from 'react';
import { MapContainer, TileLayer, Marker, Popup, Polyline } from 'react-leaflet';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import type { Carrier, Driver, Load, LoadStatus, LoadStop, StopType, Truck } from '@/lib/types';
import { LOAD_STATUSES } from '@/lib/types';
import { supabase } from '@/lib/supabase';

interface LoadBundle {
  load: Load;
  stops: LoadStop[];
}

interface DispatchMapProps {
  bundles: LoadBundle[];
  carriers: Carrier[];
  drivers: Driver[];
  trucks: Truck[];
  onEditLoad: (load: Load) => void;
}

interface Pin {
  loadId: string;
  loadNumber: string;
  stopType: StopType;
  label: string;
  lat: number;
  lng: number;
}

interface LivePosition {
  id: number;
  driver_id: string;
  load_id: string | null;
  latitude: number;
  longitude: number;
  recorded_at: string;
  accuracy_meters: number | null;
}

interface MappedPosition {
  position: LivePosition;
  bundle: LoadBundle;
  stale: boolean;
  futureTimestamp: boolean;
}

const ACTIVE_STATUSES: LoadStatus[] = [
  'Quoted',
  'Booked',
  'At Pickup',
  'In Transit',
  'At Pre-Border Stop',
  'At Border',
  'Crossed Border',
];
const STALE_AFTER_MS = 5 * 60 * 1000;

const stopColors: Record<StopType, string> = {
  Pickup: '#16a34a',
  Delivery: '#dc2626',
  'Pre-Border Staging': '#d97706',
  'Border Crossing': '#7c3aed',
};

const stopPinIcon = (stopType: StopType) =>
  L.divIcon({
    className: '',
    html: `<span style="display:block;width:14px;height:14px;border-radius:50%;background:${stopColors[stopType]};border:3px solid white;box-shadow:0 1px 4px rgba(0,0,0,.4)"></span>`,
    iconSize: [14, 14],
    iconAnchor: [7, 7],
  });

const livePinIcon = (stale: boolean) =>
  L.divIcon({
    className: '',
    html: `<span style="display:block;width:16px;height:16px;border-radius:50%;background:${stale ? '#6b7280' : '#2563eb'};border:3px solid white;box-shadow:0 0 0 4px ${stale ? 'rgba(107,114,128,.18)' : 'rgba(37,99,235,.18)'},0 1px 4px rgba(0,0,0,.35)"></span>`,
    iconSize: [16, 16],
    iconAnchor: [8, 8],
  });

function stopDescription(stop: LoadStop): string {
  const place = [stop.city, stop.state_province].filter(Boolean).join(', ');
  return [stop.facility_name, place].filter(Boolean).join(' · ') || 'Location not specified';
}

function formatTime(value: string | null | undefined): string {
  if (!value) return 'Not available';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 'Not available' : date.toLocaleString();
}

export default function DispatchMap({
  bundles,
  carriers,
  drivers,
  trucks,
  onEditLoad,
}: DispatchMapProps) {
  const [pins, setPins] = useState<Pin[]>([]);
  const [lines, setLines] = useState<{ loadId: string; points: [number, number][] }[]>([]);
  const [livePositions, setLivePositions] = useState<LivePosition[]>([]);
  const [status, setStatus] = useState<'loading' | 'ready' | 'empty'>('loading');
  const [gpsLoading, setGpsLoading] = useState(true);
  const [gpsError, setGpsError] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState('all');
  const [carrierFilter, setCarrierFilter] = useState('all');
  const [driverFilter, setDriverFilter] = useState('all');
  const [showStale, setShowStale] = useState(true);
  const [now, setNow] = useState(Date.now());

  const activeLoads = useMemo(
    () => bundles.filter(({ load }) => ACTIVE_STATUSES.includes(load.status)),
    [bundles]
  );

  const visibleLoads = useMemo(
    () =>
      activeLoads.filter(({ load }) => {
        if (statusFilter !== 'all' && load.status !== statusFilter) return false;
        if (carrierFilter !== 'all' && load.carrier_id !== carrierFilter) return false;
        if (driverFilter === 'unassigned') return !load.driver_id;
        if (driverFilter !== 'all' && load.driver_id !== driverFilter) return false;
        return true;
      }),
    [activeLoads, carrierFilter, driverFilter, statusFilter]
  );

  const driverIds = useMemo(
    () =>
      Array.from(
        new Set(
          visibleLoads
            .map(({ load }) => load.driver_id)
            .filter((driverId): driverId is string => Boolean(driverId))
        )
      ).sort(),
    [visibleLoads]
  );

  const carriersById = useMemo(
    () => new Map(carriers.map((carrier) => [carrier.id, carrier])),
    [carriers]
  );
  const driversById = useMemo(
    () => new Map(drivers.map((driver) => [driver.id, driver])),
    [drivers]
  );
  const trucksById = useMemo(
    () => new Map(trucks.map((truck) => [truck.id, truck])),
    [trucks]
  );

  useEffect(() => {
    let cancelled = false;

    (async () => {
      setStatus('loading');
      const newPins: Pin[] = [];
      const newLines: { loadId: string; points: [number, number][] }[] = [];

      for (const { load, stops } of visibleLoads) {
        const route: [number, number][] = [];
        const orderedStops = [...stops].sort((a, b) => a.stop_sequence - b.stop_sequence);

        for (const stop of orderedStops) {
          const coords =
            stop.latitude != null && stop.longitude != null
              ? { lat: stop.latitude, lng: stop.longitude }
              : null;
          if (!coords) continue;

          newPins.push({
            loadId: load.id,
            loadNumber: load.load_number,
            stopType: stop.stop_type,
            label: stopDescription(stop),
            lat: coords.lat,
            lng: coords.lng,
          });
          route.push([coords.lat, coords.lng]);
        }

        if (route.length > 1) newLines.push({ loadId: load.id, points: route });
      }

      if (cancelled) return;
      setPins(newPins);
      setLines(newLines);
      setStatus(newPins.length ? 'ready' : 'empty');
    })();

    return () => {
      cancelled = true;
    };
  }, [visibleLoads]);

  useEffect(() => {
    let cancelled = false;
    const driverIdSet = new Set(driverIds);

    async function loadLatestPositions() {
      setGpsLoading(true);
      setGpsError(null);
      if (driverIds.length === 0) {
        setLivePositions([]);
        setGpsLoading(false);
        return;
      }

      const { data, error } = await supabase.rpc('get_latest_driver_positions', {
        p_driver_ids: driverIds,
      });
      if (cancelled) return;
      if (error) {
        setGpsError('Could not load live driver locations. Refresh the dispatch map to retry.');
        setLivePositions([]);
      } else {
        setLivePositions((data ?? []) as LivePosition[]);
      }
      setGpsLoading(false);
    }

    void loadLatestPositions();

    const channel = supabase
      .channel('dispatch-live-positions')
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'gps_positions' },
        (payload) => {
          const position = payload.new as LivePosition;
          if (!driverIdSet.has(position.driver_id)) return;
          setLivePositions((current) => {
            const previous = current.find((item) => item.driver_id === position.driver_id);
            if (
              previous &&
              new Date(previous.recorded_at).getTime() >=
                new Date(position.recorded_at).getTime()
            ) {
              return current;
            }
            return [
              position,
              ...current.filter((item) => item.driver_id !== position.driver_id),
            ];
          });
        }
      )
      .subscribe((channelStatus) => {
        if (channelStatus === 'CHANNEL_ERROR' || channelStatus === 'TIMED_OUT') {
          setGpsError('Live location updates are disconnected. Refresh the map to reconnect.');
        }
      });

    return () => {
      cancelled = true;
      supabase.removeChannel(channel);
    };
  }, [driverIds]);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  const mappedPositions = useMemo(() => {
    const loadById = new Map(visibleLoads.map((bundle) => [bundle.load.id, bundle]));
    const loadByDriver = new Map<string, LoadBundle>();
    for (const bundle of visibleLoads) {
      if (bundle.load.driver_id && !loadByDriver.has(bundle.load.driver_id)) {
        loadByDriver.set(bundle.load.driver_id, bundle);
      }
    }

    return livePositions.flatMap((position): MappedPosition[] => {
      const bundle = position.load_id
        ? loadById.get(position.load_id)
        : loadByDriver.get(position.driver_id);
      if (!bundle || bundle.load.driver_id !== position.driver_id) return [];
      const recordedAt = new Date(position.recorded_at).getTime();
      const futureTimestamp = Number.isFinite(recordedAt) && recordedAt > now + 60_000;
      return [{
        position,
        bundle,
        stale:
          !Number.isFinite(recordedAt) ||
          futureTimestamp ||
          now - recordedAt > STALE_AFTER_MS,
        futureTimestamp,
      }];
    });
  }, [livePositions, now, visibleLoads]);

  const visiblePositions = useMemo(
    () => mappedPositions.filter((item) => showStale || !item.stale),
    [mappedPositions, showStale]
  );

  const loadsWithoutPosition = useMemo(
    () =>
      visibleLoads.filter(
        ({ load }) =>
          load.driver_id &&
          !mappedPositions.some((item) => item.bundle.load.id === load.id)
      ),
    [mappedPositions, visibleLoads]
  );

  const loadsWithUnmappedStops = useMemo(
    () =>
      visibleLoads.flatMap(({ load, stops }) => {
        const missingStops = stops
          .filter((stop) => stop.latitude == null || stop.longitude == null)
          .map((stop) => stop.stop_type);
        return missingStops.length ? [{ load, missingStops }] : [];
      }),
    [visibleLoads]
  );

  const currentPin = pins[0];
  const currentPosition = visiblePositions[0]?.position;
  const center: [number, number] | null = currentPin
    ? [currentPin.lat, currentPin.lng]
    : currentPosition
      ? [currentPosition.latitude, currentPosition.longitude]
      : null;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-3 rounded-xl border border-gray-200 bg-white p-3">
        <label className="grid gap-1 text-xs font-medium text-gray-600">
          Load status
          <select
            aria-label="Filter map by load status"
            value={statusFilter}
            onChange={(event) => setStatusFilter(event.target.value)}
            className="rounded-lg border border-gray-300 px-2.5 py-2 text-sm text-gray-800"
          >
            <option value="all">All active statuses</option>
            {LOAD_STATUSES.filter((item) => ACTIVE_STATUSES.includes(item)).map((item) => (
              <option key={item} value={item}>{item}</option>
            ))}
          </select>
        </label>
        <label className="grid gap-1 text-xs font-medium text-gray-600">
          Carrier
          <select
            aria-label="Filter map by carrier"
            value={carrierFilter}
            onChange={(event) => setCarrierFilter(event.target.value)}
            className="rounded-lg border border-gray-300 px-2.5 py-2 text-sm text-gray-800"
          >
            <option value="all">All carriers</option>
            {carriers.map((carrier) => (
              <option key={carrier.id} value={carrier.id}>{carrier.name}</option>
            ))}
          </select>
        </label>
        <label className="grid gap-1 text-xs font-medium text-gray-600">
          Driver
          <select
            aria-label="Filter map by driver"
            value={driverFilter}
            onChange={(event) => setDriverFilter(event.target.value)}
            className="rounded-lg border border-gray-300 px-2.5 py-2 text-sm text-gray-800"
          >
            <option value="all">All drivers</option>
            <option value="unassigned">Unassigned</option>
            {drivers
              .filter((driver) => activeLoads.some(({ load }) => load.driver_id === driver.id))
              .map((driver) => (
                <option key={driver.id} value={driver.id}>{driver.full_name}</option>
              ))}
          </select>
        </label>
        <label className="inline-flex items-center gap-2 pb-2 text-sm text-gray-700">
          <input
            type="checkbox"
            checked={showStale}
            onChange={(event) => setShowStale(event.target.checked)}
            className="rounded border-gray-300"
          />
          Show last-known locations
        </label>
        <span className="ml-auto pb-2 text-xs text-gray-500">
          {visibleLoads.length} active load(s) · {visiblePositions.length} driver marker(s)
        </span>
      </div>

      {gpsError && (
        <div role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
          {gpsError}
        </div>
      )}

      <div className="overflow-hidden rounded-xl border border-gray-200">
        {center ? (
          <MapContainer center={center} zoom={5} style={{ height: 480, width: '100%' }} scrollWheelZoom>
            <TileLayer
              attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
              url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
            />
            {lines.map(({ loadId, points }) => (
              <Polyline
                key={loadId}
                positions={points}
                pathOptions={{ color: '#0f172a', weight: 2, dashArray: '6 6' }}
              />
            ))}
            {pins.map((pin, index) => {
              const bundle = visibleLoads.find((item) => item.load.id === pin.loadId);
              const load = bundle?.load;
              const driver = load?.driver_id ? driversById.get(load.driver_id) : undefined;
              const truck = load?.truck_id
                ? trucksById.get(load.truck_id)
                : driver?.assigned_truck_id
                  ? trucksById.get(driver.assigned_truck_id)
                  : undefined;
              return (
                <Marker
                  key={`${pin.loadId}-${pin.stopType}-${index}`}
                  position={[pin.lat, pin.lng]}
                  icon={stopPinIcon(pin.stopType)}
                >
                  <Popup>
                    <strong>{pin.loadNumber}</strong>
                    <br />
                    {pin.stopType}: {pin.label}
                    <br />
                    Status: {load?.status ?? 'Unknown'}
                    <br />
                    Driver: {driver?.full_name ?? 'Unassigned'}
                    {truck && <><br />Unit: {truck.unit_number}</>}
                    {load && (
                      <button
                        type="button"
                        onClick={() => onEditLoad(load)}
                        className="mt-2 block rounded bg-slate-900 px-2 py-1 text-xs font-medium text-white"
                      >
                        Open load
                      </button>
                    )}
                  </Popup>
                </Marker>
              );
            })}
            {visiblePositions.map(({ position, bundle, stale, futureTimestamp }) => {
              const driver = driversById.get(position.driver_id);
              const truck = bundle.load.truck_id
                ? trucksById.get(bundle.load.truck_id)
                : driver?.assigned_truck_id
                  ? trucksById.get(driver.assigned_truck_id)
                  : undefined;
              const pickup = bundle.stops.find((stop) => stop.stop_type === 'Pickup');
              const delivery = bundle.stops.find((stop) => stop.stop_type === 'Delivery');
              const deliveryEta =
                delivery?.projected_arrival_at ?? bundle.load.eta_at;
              return (
                <Marker
                  key={position.driver_id}
                  position={[position.latitude, position.longitude]}
                  icon={livePinIcon(stale)}
                >
                  <Popup>
                    <strong>{driver?.full_name ?? 'Driver'}</strong>
                    <br />
                    {truck ? `Unit ${truck.unit_number} · ${truck.truck_type}` : 'No truck assigned'}
                    <hr className="my-1" />
                    <strong>Load {bundle.load.load_number}</strong>
                    <br />
                    {bundle.load.status} · {bundle.load.corridor}
                    <br />
                    Route: {pickup ? stopDescription(pickup) : 'Pickup not set'} →{' '}
                    {delivery ? stopDescription(delivery) : 'Delivery not set'}
                    <br />
                    ETA: {formatTime(deliveryEta)}
                    <br />
                    {futureTimestamp
                      ? 'Timestamp is ahead of device time — verify device clock'
                      : stale
                        ? 'STALE — last known location'
                        : 'Recent location'}
                    <br />
                    Updated: {formatTime(position.recorded_at)}
                    <br />
                    Accuracy:{' '}
                    {position.accuracy_meters != null
                      ? `${Math.round(position.accuracy_meters)} m`
                      : 'Not reported'}
                    <button
                      type="button"
                      onClick={() => onEditLoad(bundle.load)}
                      className="mt-2 block rounded bg-slate-900 px-2 py-1 text-xs font-medium text-white"
                    >
                      Open load
                    </button>
                  </Popup>
                </Marker>
              );
            })}
          </MapContainer>
        ) : (
          <div className="flex h-[480px] items-center justify-center bg-white px-6 text-center text-sm text-gray-500">
            {status === 'loading' || gpsLoading
              ? 'Loading saved stop coordinates and driver locations…'
              : status === 'empty'
                ? 'No active loads have saved stop coordinates or driver locations matching these map filters.'
                : 'No mappable active loads or driver locations.'}
          </div>
        )}
        <div className="flex flex-wrap items-center gap-4 bg-white px-4 py-2 text-xs text-gray-600">
          {(Object.keys(stopColors) as StopType[]).map((stopType) => (
            <span key={stopType} className="inline-flex items-center gap-1.5">
              <span
                className="h-2.5 w-2.5 rounded-full"
                style={{ backgroundColor: stopColors[stopType] }}
              />
              {stopType}
            </span>
          ))}
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-blue-600" /> Recent driver
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-gray-500" /> Stale last known
          </span>
          <span className="ml-auto text-gray-400">
            {gpsLoading ? 'Refreshing GPS…' : `Stale after ${STALE_AFTER_MS / 60_000} min`}
          </span>
        </div>
      </div>

      {loadsWithoutPosition.length > 0 && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-3">
          <p className="text-sm font-semibold text-amber-900">
            No GPS location received for {loadsWithoutPosition.length} assigned load(s)
          </p>
          <ul className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-xs text-amber-800">
            {loadsWithoutPosition.map(({ load }) => (
              <li key={load.id}>
                {load.load_number} · {driversById.get(load.driver_id!)?.full_name ?? 'Driver'} ·{' '}
                {carriersById.get(load.carrier_id)?.name ?? 'Carrier'}
              </li>
            ))}
          </ul>
        </div>
      )}

      {loadsWithUnmappedStops.length > 0 && (
        <div className="rounded-xl border border-blue-200 bg-blue-50 p-3">
          <p className="text-sm font-semibold text-blue-900">
            Stop coordinates needed for {loadsWithUnmappedStops.length} load(s)
          </p>
          <ul className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-xs text-blue-800">
            {loadsWithUnmappedStops.map(({ load, missingStops }) => (
              <li key={load.id} className="inline-flex items-center gap-2">
                {load.load_number} · Missing: {[...new Set(missingStops)].join(', ')}
                <button
                  type="button"
                  onClick={() => onEditLoad(load)}
                  className="font-semibold underline"
                >
                  Add coordinates
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
