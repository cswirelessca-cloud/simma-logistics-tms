import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Eye,
  Kanban,
  Loader2,
  Table as TableIcon,
  Search,
  Plus,
  Pencil,
  ShieldCheck,
  ShieldAlert,
  MapPin,
  MessageSquare,
  Map as MapIcon,
  Upload,
} from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/lib/auth';
import {
  LOAD_STATUSES,
  customsStatus,
  ratePerMile,
  type Carrier,
  type Driver,
  type Load,
  type LoadDocument,
  type LoadStop,
  type LoadStatus,
  type Truck,
} from '@/lib/types';
import { loadStatusBadgeCls, loadStatusDotCls, formatMoney } from '@/components/loadBadges';
import { Field, inputCls, Modal } from '@/components/ui';
import LoadForm from '@/components/LoadForm';
import MessageThread from '@/components/MessageThread';
import DispatchMap from '@/components/DispatchMap';
import { getStorageObjectPath } from '@/lib/storageDocuments';

interface LoadBundle {
  load: Load;
  stops: LoadStop[];
  docs: LoadDocument[];
}

interface RouteSuggestion {
  id: string;
  load_id: string;
  truck_id: string | null;
  driver_id: string | null;
  score: number;
  reason: string;
  status: string;
}

type ViewMode = 'board' | 'table' | 'map';

const corridorBadgeCls: Record<string, string> = {
  'Domestic US': 'bg-blue-50 text-blue-700 ring-1 ring-inset ring-blue-600/20',
  'Domestic CA': 'bg-red-50 text-red-700 ring-1 ring-inset ring-red-600/20',
  'CA -> US': 'bg-amber-50 text-amber-800 ring-1 ring-inset ring-amber-600/25',
  'US -> CA': 'bg-amber-50 text-amber-800 ring-1 ring-inset ring-amber-600/25',
};

export default function DispatchBoard() {
  const { profile } = useAuth();
  const role = profile?.role;
  const staff = role === 'admin' || role === 'dispatcher';

  const [view, setView] = useState<ViewMode>('board');
  const [bundles, setBundles] = useState<LoadBundle[]>([]);
  const [carriers, setCarriers] = useState<Carrier[]>([]);
  const [trucks, setTrucks] = useState<Truck[]>([]);
  const [drivers, setDrivers] = useState<Driver[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [corridorFilter, setCorridorFilter] = useState('all');
  const [editing, setEditing] = useState<Load | 'new' | null>(null);
  const [messagesFor, setMessagesFor] = useState<Load | null>(null);
  const [bookTarget, setBookTarget] = useState<LoadBundle | null>(null);
  const [podTarget, setPodTarget] = useState<LoadBundle | null>(null);
  const [routeSuggestions, setRouteSuggestions] = useState<RouteSuggestion[]>([]);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    const [loadsRes, stopsRes, docsRes, carriersRes, trucksRes, driversRes] =
      await Promise.all([
        supabase.from('loads').select('*').order('load_number'),
        supabase.from('load_stops').select('*').order('stop_sequence'),
        supabase.from('documents').select('*'),
        supabase.from('carriers').select('*').order('name'),
        supabase.from('trucks').select('*').order('unit_number'),
        supabase.from('drivers').select('*').order('full_name'),
      ]);
    if (
      loadsRes.error || stopsRes.error || docsRes.error ||
      carriersRes.error || trucksRes.error || driversRes.error
    ) {
      setLoadError('Could not load dispatch data. Please refresh.');
      setLoading(false);
      return;
    }
    const stops = stopsRes.data as LoadStop[];
    const docs = docsRes.data as LoadDocument[];
    setBundles(
      (loadsRes.data as Load[]).map((l) => ({
        load: l,
        stops: stops.filter((s) => s.load_id === l.id),
        docs: docs.filter((d) => d.load_id === l.id),
      }))
    );
    setCarriers(carriersRes.data as Carrier[]);
    setTrucks(trucksRes.data as Truck[]);
    setDrivers(driversRes.data as Driver[]);
    setLoading(false);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function generateSuggestions() {
    const { error } = await supabase.rpc('generate_route_suggestions');
    if (error) {
      setLoadError('Could not generate route suggestions.');
      return;
    }
    const { data } = await supabase
      .from('route_suggestions')
      .select('id,load_id,truck_id,driver_id,score,reason,status')
      .eq('status', 'suggested')
      .order('score', { ascending: false })
      .limit(30);
    setRouteSuggestions((data as RouteSuggestion[]) ?? []);
  }

  useEffect(() => {
    const channel = supabase
      .channel('dispatch-live')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'loads' }, load)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'load_stops' }, load)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'documents' }, load)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'drivers' }, load)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'trucks' }, load)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'carriers' }, load)
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [load]);

  const trucksById = useMemo(
    () => Object.fromEntries(trucks.map((t) => [t.id, t])),
    [trucks]
  );
  const driversById = useMemo(
    () => Object.fromEntries(drivers.map((d) => [d.id, d])),
    [drivers]
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return bundles.filter(({ load: l }) => {
      if (corridorFilter !== 'all' && l.corridor !== corridorFilter) return false;
      if (!q) return true;
      const truck = l.truck_id ? trucksById[l.truck_id] : undefined;
      const driver = l.driver_id ? driversById[l.driver_id] : undefined;
      return (
        l.load_number.toLowerCase().includes(q) ||
        (l.broker_name ?? '').toLowerCase().includes(q) ||
        (l.broker_mc ?? '').toLowerCase().includes(q) ||
        l.corridor.toLowerCase().includes(q) ||
        (truck?.unit_number ?? '').toLowerCase().includes(q) ||
        (driver?.full_name ?? '').toLowerCase().includes(q)
      );
    });
  }, [bundles, search, corridorFilter, trucksById, driversById]);

  const counts = useMemo(() => {
    const c: Partial<Record<LoadStatus, number>> = {};
    for (const { load: l } of filtered) c[l.status] = (c[l.status] ?? 0) + 1;
    return c;
  }, [filtered]);

  if (!staff) {
    return <DriverLoadsView bundles={bundles} trucksById={trucksById} loading={loading} />;
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="inline-flex rounded-lg border border-gray-200 bg-white p-1">
          <button
            onClick={() => setView('board')}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium ${
              view === 'board' ? 'bg-slate-900 text-white' : 'text-gray-600 hover:text-gray-900'
            }`}
          >
            <Kanban className="h-4 w-4" /> Board
          </button>
          <button
            onClick={() => setView('table')}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium ${
              view === 'table' ? 'bg-slate-900 text-white' : 'text-gray-600 hover:text-gray-900'
            }`}
          >
            <TableIcon className="h-4 w-4" /> Table
          </button>
          <button
            onClick={() => setView('map')}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium ${
              view === 'map' ? 'bg-slate-900 text-white' : 'text-gray-600 hover:text-gray-900'
            }`}
          >
            <MapIcon className="h-4 w-4" /> Map
          </button>
        </div>
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <select
            value={corridorFilter}
            onChange={(e) => setCorridorFilter(e.target.value)}
            className="rounded-lg border border-gray-300 px-3 py-2 text-sm text-gray-700 focus:border-slate-800 focus:outline-none"
          >
            <option value="all">All corridors</option>
            <option>Domestic US</option>
            <option>Domestic CA</option>
            <option>CA -&gt; US</option>
            <option>US -&gt; CA</option>
          </select>
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search load, broker, truck, driver…"
              className="w-full rounded-lg border border-gray-300 py-2 pl-9 pr-3 text-sm text-gray-900 placeholder-gray-400 focus:border-slate-800 focus:outline-none focus:ring-2 focus:ring-slate-800/20 sm:w-72"
            />
          </div>
          <button
            onClick={() => setEditing('new')}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800"
          >
            <Plus className="h-4 w-4" /> New Load
          </button>
          <button
            onClick={generateSuggestions}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-gray-300 bg-white px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50"
          >
            Route Suggestions
          </button>
        </div>
      </div>

      {loadError && (
        <div className="rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700">{loadError}</div>
      )}
      {routeSuggestions.length > 0 && (
        <div className="rounded-xl border border-blue-200 bg-blue-50 p-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-blue-900">
              Dispatcher route suggestions ({routeSuggestions.length})
            </h3>
            <button
              type="button"
              onClick={() => setRouteSuggestions([])}
              className="text-xs font-medium text-blue-700 hover:text-blue-900"
            >
              Hide
            </button>
          </div>
          <ul className="mt-2 grid gap-2 md:grid-cols-2">
            {routeSuggestions.slice(0, 8).map((suggestion) => {
              const loadRow = bundles.find((bundle) => bundle.load.id === suggestion.load_id)?.load;
              const truck = suggestion.truck_id ? trucksById[suggestion.truck_id] : undefined;
              const driver = suggestion.driver_id ? driversById[suggestion.driver_id] : undefined;
              return (
                <li key={suggestion.id} className="rounded-lg bg-white px-3 py-2 text-sm text-blue-950">
                  <span className="font-semibold">{loadRow?.load_number ?? 'Load'}</span>
                  <span className="ml-2 text-xs text-blue-700">Score {suggestion.score}</span>
                  <p className="mt-0.5 text-xs text-blue-800">
                    {truck?.unit_number ?? 'Any truck'} · {driver?.full_name ?? 'Any driver'} — {suggestion.reason}
                  </p>
                </li>
              );
            })}
          </ul>
        </div>
      )}
      {loading ? (
        <div className="rounded-xl border border-gray-200 bg-white p-8 text-center text-sm text-gray-500">
          Loading dispatch board…
        </div>
      ) : view === 'board' ? (
        <KanbanBoard
          bundles={filtered}
          counts={counts}
          trucksById={trucksById}
          driversById={driversById}
          onEdit={setEditing}
          onBook={setBookTarget}
          onReviewPod={setPodTarget}
          onOpenMessages={(l) => setMessagesFor(l)}
        />
      ) : view === 'map' ? (
        <DispatchMap
          bundles={filtered}
          carriers={carriers}
          drivers={drivers}
          trucks={trucks}
          onEditLoad={(load) => setEditing(load)}
        />
      ) : (
        <LoadTable
          bundles={filtered}
          trucksById={trucksById}
          driversById={driversById}
          onEdit={setEditing}
          onBook={setBookTarget}
          onReviewPod={setPodTarget}
        />
      )}

      <Modal
        open={messagesFor !== null}
        onClose={() => setMessagesFor(null)}
        title={messagesFor ? `Messages — ${messagesFor.load_number}` : 'Messages'}
      >
        {messagesFor && <MessageThread loadId={messagesFor.id} />}
      </Modal>

      <Modal
        open={editing !== null}
        onClose={() => setEditing(null)}
        title={editing === 'new' ? 'New Load' : 'Edit Load'}
      >
        {editing !== null && (
          <LoadForm
            load={editing === 'new' ? null : editing}
            existingStops={
              editing === 'new'
                ? []
                : bundles.find((bundle) => bundle.load.id === editing.id)?.stops ?? []
            }
            carriers={carriers}
            trucks={trucks}
            drivers={drivers}
            onDone={() => {
              setEditing(null);
              load();
            }}
          />
        )}
      </Modal>

      {bookTarget && (
        <BookLoadModal
          bundle={bookTarget}
          onClose={() => setBookTarget(null)}
          onBooked={() => {
            setBookTarget(null);
            load();
          }}
        />
      )}
      {podTarget && (
        <PodReviewModal
          bundle={podTarget}
          onClose={() => setPodTarget(null)}
          onVerified={() => {
            setPodTarget(null);
            load();
          }}
        />
      )}
    </div>
  );
}

function CustomsBadge({ bundle }: { bundle: LoadBundle }) {
  const cs = customsStatus(bundle.load, bundle.docs);
  if (!cs) return null;
  if (cs.level === 'ready')
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-green-50 px-2 py-0.5 text-xs font-medium text-green-700 ring-1 ring-inset ring-green-600/20">
        <ShieldCheck className="h-3.5 w-3.5" /> Customs Ready
      </span>
    );
  return (
    <span
      className="inline-flex items-center gap-1 rounded-full bg-red-50 px-2 py-0.5 text-xs font-medium text-red-700 ring-1 ring-inset ring-red-600/20"
      title={`Missing: ${cs.missing.join(', ')}`}
    >
      <ShieldAlert className="h-3.5 w-3.5" /> Missing: {cs.missing.join(', ')}
    </span>
  );
}

function StopsSummary({ stops }: { stops: LoadStop[] }) {
  if (stops.length === 0) return null;
  return (
    <div className="flex flex-wrap items-center gap-1 text-xs text-gray-500">
      <MapPin className="h-3.5 w-3.5 text-gray-400" />
      {stops.map((s, i) => (
        <span key={s.id} className="flex items-center gap-1">
          {i > 0 && <span className="text-gray-300">→</span>}
          <span
            className={
              s.stop_type === 'Border Crossing' ? 'font-medium text-amber-700' : ''
            }
          >
            {s.city || s.stop_type}
          </span>
        </span>
      ))}
    </div>
  );
}

function KanbanBoard({
  bundles,
  counts,
  trucksById,
  driversById,
  onEdit,
  onBook,
  onReviewPod,
  onOpenMessages,
}: {
  bundles: LoadBundle[];
  counts: Partial<Record<LoadStatus, number>>;
  trucksById: Record<string, Truck>;
  driversById: Record<string, Driver>;
  onEdit: (l: Load) => void;
  onBook: (bundle: LoadBundle) => void;
  onReviewPod: (bundle: LoadBundle) => void;
  onOpenMessages: (l: Load) => void;
}) {
  return (
    <div className="overflow-x-auto pb-2">
      <div className="flex gap-3" style={{ minWidth: 'max-content' }}>
        {LOAD_STATUSES.map((status) => {
          const items = bundles.filter((b) => b.load.status === status);
          return (
            <div key={status} className="w-72 shrink-0">
              <div className="mb-2 flex items-center justify-between px-1">
                <div className="flex items-center gap-2">
                  <span className={`h-2 w-2 rounded-full ${loadStatusDotCls(status)}`} />
                  <span className="text-sm font-semibold text-gray-900">{status}</span>
                </div>
                <span className="rounded-full bg-gray-200 px-2 py-0.5 text-xs font-medium text-gray-600">
                  {counts[status] ?? items.length}
                </span>
              </div>
              <div className="space-y-2 rounded-xl bg-gray-200/50 p-2">
                {items.length === 0 && (
                  <div className="rounded-lg border border-dashed border-gray-300 py-6 text-center text-xs text-gray-400">
                    No loads
                  </div>
                )}
                {items.map((b) => (
                  <LoadCard
                    key={b.load.id}
                    bundle={b}
                    trucksById={trucksById}
                    driversById={driversById}
                    onEdit={onEdit}
                    onBook={onBook}
                    onReviewPod={onReviewPod}
                    onOpenMessages={onOpenMessages}
                  />
                ))}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function LoadCard({
  bundle,
  trucksById,
  driversById,
  onEdit,
  onBook,
  onReviewPod,
  onOpenMessages,
}: {
  bundle: LoadBundle;
  trucksById: Record<string, Truck>;
  driversById: Record<string, Driver>;
  onEdit: (l: Load) => void;
  onBook: (bundle: LoadBundle) => void;
  onReviewPod: (bundle: LoadBundle) => void;
  onOpenMessages: (l: Load) => void;
}) {
  const { load: l, stops, docs } = bundle;
  const rpm = ratePerMile(l);
  const truck = l.truck_id ? trucksById[l.truck_id] : undefined;
  const driver = l.driver_id ? driversById[l.driver_id] : undefined;

  return (
    <div className="rounded-xl border border-gray-200 bg-white p-3 shadow-sm transition-shadow hover:shadow-md">
      <div className="flex items-start justify-between gap-2">
        <button
          onClick={() => onEdit(l)}
          className="text-sm font-semibold text-gray-900 hover:underline"
        >
          {l.load_number}
        </button>
        <span
          className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${corridorBadgeCls[l.corridor]}`}
        >
          {l.corridor}
        </span>
      </div>
      <p className="mt-1 truncate text-xs text-gray-500">
        {l.broker_name ?? 'No broker'} · {l.broker_mc ?? '—'}
      </p>
      <div className="mt-2 flex items-baseline gap-2">
        <span className="text-base font-semibold text-gray-900">
          {formatMoney(l.gross_rate, l.currency)}
        </span>
        <span className="text-xs text-gray-500">
          {l.loaded_miles} mi ·{' '}
          {rpm !== null ? `$${rpm.toFixed(2)}/mi` : '— rpm'}
        </span>
      </div>
      <div className="mt-2">
        <CustomsBadge bundle={{ load: l, stops, docs }} />
      </div>
      <div className="mt-2">
        <StopsSummary stops={stops} />
      </div>
      <div className="mt-2 flex items-center gap-2 text-xs text-gray-500">
        {truck && <span className="font-medium text-gray-700">{truck.unit_number}</span>}
        {driver && <span>· {driver.full_name}</span>}
        {!truck && !driver && <span>Unassigned</span>}
        <button
          onClick={() => onOpenMessages(l)}
          className="ml-auto inline-flex items-center gap-1 rounded-lg border border-gray-200 px-2 py-1 font-medium text-gray-600 hover:bg-gray-50"
          title="Open load messages"
        >
          <MessageSquare className="h-3.5 w-3.5" /> Chat
        </button>
      </div>
      {l.status === 'Quoted' && (
        <button
          onClick={() => onBook(bundle)}
          className="mt-3 inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-blue-700 px-3 py-2 text-xs font-semibold text-white hover:bg-blue-800"
        >
          <CheckCircle2 className="h-4 w-4" /> Mark Booked
        </button>
      )}
      {l.status === 'Delivered' && (
        <button
          onClick={() => onReviewPod(bundle)}
          className="mt-3 inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-green-700 px-3 py-2 text-xs font-semibold text-white hover:bg-green-800"
        >
          <ShieldCheck className="h-4 w-4" /> Review signed POD
        </button>
      )}
    </div>
  );
}

function LoadTable({
  bundles,
  trucksById,
  driversById,
  onEdit,
  onBook,
  onReviewPod,
}: {
  bundles: LoadBundle[];
  trucksById: Record<string, Truck>;
  driversById: Record<string, Driver>;
  onEdit: (l: Load) => void;
  onBook: (bundle: LoadBundle) => void;
  onReviewPod: (bundle: LoadBundle) => void;
}) {
  return (
    <div className="overflow-hidden rounded-xl border border-gray-200 bg-white">
      <div className="overflow-x-auto">
        <table className="w-full min-w-[1080px] text-left text-sm">
          <thead className="sticky top-0 bg-gray-50 text-xs uppercase tracking-wide text-gray-500">
            <tr>
              <th className="px-4 py-2.5 font-medium">Load #</th>
              <th className="px-4 py-2.5 font-medium">Broker</th>
              <th className="px-4 py-2.5 font-medium">Corridor</th>
              <th className="px-4 py-2.5 font-medium">Truck / Driver</th>
              <th className="px-4 py-2.5 font-medium">Gross</th>
              <th className="px-4 py-2.5 font-medium">Miles</th>
              <th className="px-4 py-2.5 font-medium">RPM</th>
              <th className="px-4 py-2.5 font-medium">Customs</th>
              <th className="px-4 py-2.5 font-medium">Stops</th>
              <th className="px-4 py-2.5 font-medium">Status</th>
              <th className="px-4 py-2.5 font-medium" />
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {bundles.length === 0 && (
              <tr>
                <td colSpan={11} className="px-4 py-8 text-center text-sm text-gray-500">
                  No loads match.
                </td>
              </tr>
            )}
            {bundles.map((b) => {
              const { load: l, stops } = b;
              const rpm = ratePerMile(l);
              const truck = l.truck_id ? trucksById[l.truck_id] : undefined;
              const driver = l.driver_id ? driversById[l.driver_id] : undefined;
              return (
                <tr key={l.id} className="hover:bg-gray-50">
                  <td className="px-4 py-3 font-medium text-gray-900">{l.load_number}</td>
                  <td className="px-4 py-3 text-gray-600">
                    {l.broker_name ?? '—'}
                    {l.broker_mc && (
                      <span className="ml-1 text-xs text-gray-400">{l.broker_mc}</span>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    <span className={`rounded px-1.5 py-0.5 text-xs font-bold ${corridorBadgeCls[l.corridor]}`}>
                      {l.corridor}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-gray-600">
                    {truck?.unit_number ?? '—'}
                    {driver && <span className="block text-xs text-gray-400">{driver.full_name}</span>}
                  </td>
                  <td className="px-4 py-3 font-medium text-gray-900">
                    {formatMoney(l.gross_rate, l.currency)}
                  </td>
                  <td className="px-4 py-3 text-gray-600">{l.loaded_miles}</td>
                  <td className="px-4 py-3 font-medium text-gray-900">
                    {rpm !== null ? `$${rpm.toFixed(2)}` : '—'}
                  </td>
                  <td className="px-4 py-3"><CustomsBadge bundle={b} /></td>
                  <td className="px-4 py-3 text-xs text-gray-600">
                    {stops.length > 0
                      ? stops.map((s) => s.city || s.stop_type).join(' → ')
                      : '—'}
                  </td>
                  <td className="px-4 py-3">
                    <span className={loadStatusBadgeCls(l.status)}>{l.status}</span>
                  </td>
                  <td className="px-4 py-3 text-right">
                    {l.status === 'Delivered' && (
                      <button
                        onClick={() => onReviewPod(b)}
                        className="mr-1 rounded-lg p-1.5 text-green-700 hover:bg-green-50"
                        title="Review signed POD"
                        aria-label={`Review signed POD for ${l.load_number}`}
                      >
                        <ShieldCheck className="h-4 w-4" />
                      </button>
                    )}
                    {l.status === 'Quoted' && (
                      <button
                        onClick={() => onBook(b)}
                        className="mr-1 rounded-lg p-1.5 text-blue-700 hover:bg-blue-50"
                        title="Mark load booked"
                        aria-label={`Mark ${l.load_number} booked`}
                      >
                        <CheckCircle2 className="h-4 w-4" />
                      </button>
                    )}
                    <button
                      onClick={() => onEdit(l)}
                      className="rounded-lg p-1.5 text-gray-400 hover:bg-gray-100 hover:text-gray-600"
                      title="Edit load"
                    >
                      <Pencil className="h-4 w-4" />
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function hasVerifiedRateConfirmation(bundle: LoadBundle): boolean {
  return bundle.docs.some((document) => {
    const path = getStorageObjectPath(document.file_url);
    return document.doc_type === 'Rate Confirmation'
      && document.verified
      && path?.split('/')[0] === bundle.load.id;
  });
}

function BookLoadModal({
  bundle,
  onClose,
  onBooked,
}: {
  bundle: LoadBundle;
  onClose: () => void;
  onBooked: () => void;
}) {
  const { load: currentLoad } = bundle;
  const [brokerAccepted, setBrokerAccepted] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmationOnFile, setConfirmationOnFile] = useState(
    () => hasVerifiedRateConfirmation(bundle)
  );

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    if (!brokerAccepted) {
      setError('Confirm broker acceptance before booking.');
      return;
    }

    if (!confirmationOnFile && !file) {
      setError('Upload the agreed rate confirmation before booking.');
      return;
    }
    if (file && !['application/pdf', 'image/jpeg', 'image/png'].includes(file.type)) {
      setError('Rate confirmations must be PDF, JPG, or PNG files.');
      return;
    }
    if (file && file.size > 50 * 1024 * 1024) {
      setError('Rate confirmations must be 50 MB or smaller.');
      return;
    }

    setBusy(true);
    if (!confirmationOnFile && file) {
      const extension = file.name.split('.').pop()?.replace(/[^a-z0-9]/gi, '').toLowerCase() || 'pdf';
      const path = `${currentLoad.id}/Rate_Confirmation_${Date.now()}.${extension}`;
      const { error: uploadError } = await supabase.storage
        .from('load-documents')
        .upload(path, file, { contentType: file.type });
      if (uploadError) {
        setError(uploadError.message);
        setBusy(false);
        return;
      }

      const { data: document, error: insertError } = await supabase
        .from('documents')
        .insert({
          load_id: currentLoad.id,
          doc_type: 'Rate Confirmation',
          file_url: path,
          verified: false,
        })
        .select('id')
        .single();
      if (insertError || !document) {
        const { error: cleanupError } = await supabase.storage
          .from('load-documents')
          .remove([path]);
        setError(cleanupError
          ? `${insertError?.message ?? 'Could not record the rate confirmation'}; uploaded file cleanup failed: ${cleanupError.message}`
          : insertError?.message ?? 'Could not record the rate confirmation.');
        setBusy(false);
        return;
      }

      const { error: verifyError } = await supabase.rpc('verify_load_document', {
        p_document_id: document.id,
        p_verified: true,
      });
      if (verifyError) {
        setError(`Rate confirmation uploaded but could not be verified: ${verifyError.message}`);
        setBusy(false);
        return;
      }
      setConfirmationOnFile(true);
    }

    const { error: bookingError } = await supabase.rpc('book_load', {
      p_load_id: currentLoad.id,
      p_broker_accepted: true,
    });
    if (bookingError) {
      setError(bookingError.message);
      setBusy(false);
      return;
    }
    setBusy(false);
    onBooked();
  }

  return (
    <Modal open onClose={onClose} title={`Book load — ${currentLoad.load_number}`}>
      <form onSubmit={submit} className="space-y-4">
        <p className="text-sm text-gray-600">
          Confirm the broker accepted the agreed rate. Booking records the accepting dispatcher and time.
        </p>
        <Field label="Rate confirmation">
          {confirmationOnFile ? (
            <p className="flex items-center gap-2 rounded-lg bg-green-50 px-3 py-2 text-sm text-green-800">
              <CheckCircle2 className="h-4 w-4" /> Verified rate confirmation on file
            </p>
          ) : (
            <input
              type="file"
              accept="application/pdf,image/jpeg,image/png"
              onChange={(event) => setFile(event.target.files?.[0] ?? null)}
              className={`${inputCls} file:mr-2 file:border-0 file:bg-white file:text-xs`}
            />
          )}
        </Field>
        <label className="flex items-start gap-2 text-sm text-gray-700">
          <input
            type="checkbox"
            checked={brokerAccepted}
            onChange={(event) => setBrokerAccepted(event.target.checked)}
            className="mt-0.5"
          />
          Broker acceptance and the agreed rate have been confirmed.
        </label>
        {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            className="rounded-lg border border-gray-300 px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={busy || !brokerAccepted}
            className="inline-flex items-center gap-2 rounded-lg bg-blue-700 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-50"
          >
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
            {busy ? 'Booking…' : 'Confirm booking'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

function PodReviewModal({
  bundle,
  onClose,
  onVerified,
}: {
  bundle: LoadBundle;
  onClose: () => void;
  onVerified: () => void;
}) {
  const signedPods = bundle.docs.filter((document) => document.doc_type === 'Signed POD');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function viewDocument(document: LoadDocument) {
    const path = getStorageObjectPath(document.file_url);
    if (!path || path.split('/')[0] !== bundle.load.id) {
      setError('This POD has no private load-storage file and cannot be opened.');
      return;
    }
    const { data, error: linkError } = await supabase.storage
      .from('load-documents')
      .createSignedUrl(path, 300);
    if (linkError || !data) {
      setError(linkError?.message || 'Could not open this POD.');
      return;
    }
    window.open(data.signedUrl, '_blank', 'noopener,noreferrer');
  }

  async function verifyDocument(document: LoadDocument) {
    const path = getStorageObjectPath(document.file_url);
    if (!path || path.split('/')[0] !== bundle.load.id) {
      setError('This POD has no private load-storage file and cannot be verified.');
      return;
    }
    setBusyId(document.id);
    setError(null);
    const { error: verifyError } = await supabase.rpc('verify_load_document', {
      p_document_id: document.id,
      p_verified: true,
    });
    setBusyId(null);
    if (verifyError) {
      setError(verifyError.message);
      return;
    }
    onVerified();
  }

  return (
    <Modal open onClose={onClose} title={`Signed POD — ${bundle.load.load_number}`}>
      <div className="space-y-3">
        <p className="text-sm text-gray-600">
          Verify the receiver-signed proof of delivery. Verification moves the load to POD Uploaded for billing.
        </p>
        {signedPods.length === 0 && (
          <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">
            No signed POD has been uploaded yet.
          </p>
        )}
        {signedPods.map((document) => {
          const path = getStorageObjectPath(document.file_url);
          const canOpen = Boolean(path && path.split('/')[0] === bundle.load.id);
          return (
            <div key={document.id} className="flex items-center gap-2 rounded-lg border border-gray-200 p-3">
              <span className="min-w-0 flex-1 text-sm text-gray-700">
                Uploaded {new Date(document.uploaded_at).toLocaleString()}
              </span>
              <button
                type="button"
                onClick={() => viewDocument(document)}
                disabled={!canOpen}
                className="inline-flex items-center gap-1 rounded-lg border border-gray-300 px-2.5 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50"
              >
                <Eye className="h-3.5 w-3.5" /> View
              </button>
              {document.verified ? (
                <span className="text-xs font-semibold text-green-700">Verified</span>
              ) : (
                <button
                  type="button"
                  onClick={() => verifyDocument(document)}
                  disabled={!canOpen || busyId !== null}
                  className="inline-flex items-center gap-1 rounded-lg bg-green-700 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-green-800 disabled:opacity-50"
                >
                  {busyId === document.id
                    ? <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    : <ShieldCheck className="h-3.5 w-3.5" />}
                  Verify
                </button>
              )}
            </div>
          );
        })}
        {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
        <div className="flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-gray-300 px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50"
          >
            Close
          </button>
        </div>
      </div>
    </Modal>
  );
}

function DriverLoadsView({
  bundles,
  trucksById,
  loading,
}: {
  bundles: LoadBundle[];
  trucksById: Record<string, Truck>;
  loading: boolean;
}) {
  if (loading) {
    return (
      <div className="rounded-xl border border-gray-200 bg-white p-8 text-center text-sm text-gray-500">
        Loading your loads…
      </div>
    );
  }
  if (bundles.length === 0) {
    return (
      <div className="rounded-xl border border-gray-200 bg-white p-8 text-center text-sm text-gray-500">
        No loads are assigned to you yet.
      </div>
    );
  }
  return (
    <div className="space-y-4">
      {bundles.map(({ load: l, stops, docs }) => {
        const truck = l.truck_id ? trucksById[l.truck_id] : undefined;
        return (
          <div key={l.id} className="rounded-xl border border-gray-200 bg-white p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-base font-semibold text-gray-900">
                  {l.load_number}
                  {truck && (
                    <span className="ml-2 text-sm font-normal text-gray-500">
                      · Unit {truck.unit_number}
                    </span>
                  )}
                </h3>
                <p className="text-sm text-gray-500">
                  {l.broker_name ?? 'No broker'} · {l.corridor}
                </p>
              </div>
              <span className={loadStatusBadgeCls(l.status)}>{l.status}</span>
            </div>
            <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div>
                <p className="text-xs text-gray-500">Gross rate</p>
                <p className="text-sm font-medium text-gray-900">
                  {formatMoney(l.gross_rate, l.currency)}
                </p>
              </div>
              <div>
                <p className="text-xs text-gray-500">Loaded miles</p>
                <p className="text-sm font-medium text-gray-900">{l.loaded_miles}</p>
              </div>
              <div>
                <p className="text-xs text-gray-500">Rate per mile</p>
                <p className="text-sm font-medium text-gray-900">
                  {ratePerMile(l) !== null ? `$${ratePerMile(l)!.toFixed(2)}` : '—'}
                </p>
              </div>
              <div>
                <p className="text-xs text-gray-500">Customs</p>
                <div className="mt-0.5"><CustomsBadge bundle={{ load: l, stops, docs }} /></div>
              </div>
            </div>
            {stops.length > 0 && (
              <div className="mt-3 border-t border-gray-100 pt-3">
                <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-gray-400">
                  My stops
                </p>
                <ol className="space-y-1.5">
                  {stops.map((s) => (
                    <li key={s.id} className="flex flex-wrap items-center gap-2 text-sm text-gray-700">
                      <span className="rounded bg-gray-100 px-1.5 py-0.5 text-xs font-medium text-gray-600">
                        {s.stop_sequence}. {s.stop_type}
                      </span>
                      {s.facility_name && <span>{s.facility_name}</span>}
                      <span className="text-gray-500">
                        {s.city}{s.state_province ? `, ${s.state_province}` : ''}
                      </span>
                      {s.appointment_time && (
                        <span className="text-xs text-gray-400">
                          Appt: {new Date(s.appointment_time).toLocaleString()}
                        </span>
                      )}
                    </li>
                  ))}
                </ol>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
