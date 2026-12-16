import { useCallback, useEffect, useMemo, useState } from 'react';
import { Search, ClipboardList, DollarSign, Route, Truck as TruckIcon } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import {
  ratePerMile,
  type Carrier,
  type Driver,
  type Load,
  type LoadStatus,
  type Truck,
} from '@/lib/types';
import { loadStatusBadgeCls, loadStatusDotCls, formatMoney } from '@/components/loadBadges';
import { CountryTag } from '@/components/badges';

const ACTIVE_STATUSES: LoadStatus[] = [
  'Quoted', 'Booked', 'At Pickup', 'In Transit', 'At Pre-Border Stop', 'At Border', 'Crossed Border',
];

export default function LoadsPage() {
  const [loads, setLoads] = useState<Load[]>([]);
  const [trucks, setTrucks] = useState<Truck[]>([]);
  const [drivers, setDrivers] = useState<Driver[]>([]);
  const [carriers, setCarriers] = useState<Carrier[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    const [loadsRes, trucksRes, driversRes, carriersRes] = await Promise.all([
      supabase.from('loads').select('*').order('load_number'),
      supabase.from('trucks').select('*'),
      supabase.from('drivers').select('*'),
      supabase.from('carriers').select('*'),
    ]);
    if (loadsRes.error || trucksRes.error || driversRes.error || carriersRes.error) {
      setError('Could not load loads. Please refresh.');
      setLoading(false);
      return;
    }
    setLoads(loadsRes.data as Load[]);
    setTrucks(trucksRes.data as Truck[]);
    setDrivers(driversRes.data as Driver[]);
    setCarriers(carriersRes.data as Carrier[]);
    setLoading(false);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const trucksById = useMemo(() => Object.fromEntries(trucks.map((t) => [t.id, t])), [trucks]);
  const driversById = useMemo(() => Object.fromEntries(drivers.map((d) => [d.id, d])), [drivers]);
  const carriersById = useMemo(() => Object.fromEntries(carriers.map((c) => [c.id, c])), [carriers]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return loads.filter((l) => {
      if (statusFilter !== 'all') {
        if (statusFilter === 'active' && !ACTIVE_STATUSES.includes(l.status)) return false;
        if (statusFilter === 'completed' && ACTIVE_STATUSES.includes(l.status)) return false;
        if (!['all', 'active', 'completed'].includes(statusFilter) && l.status !== statusFilter) return false;
      }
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
  }, [loads, search, statusFilter, trucksById, driversById]);

  const active = filtered.filter((l) => ACTIVE_STATUSES.includes(l.status));
  const history = filtered.filter((l) => !ACTIVE_STATUSES.includes(l.status));

  const totalRevenue = filtered.reduce((s, l) => s + l.gross_rate, 0);

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div className="rounded-xl border border-gray-200 bg-white p-5">
          <div className="inline-flex rounded-lg p-2 bg-blue-50 text-blue-600"><Route className="h-5 w-5" /></div>
          <p className="mt-3 text-2xl font-semibold text-gray-900">{active.length}</p>
          <p className="text-sm text-gray-500">Active Loads</p>
        </div>
        <div className="rounded-xl border border-gray-200 bg-white p-5">
          <div className="inline-flex rounded-lg p-2 bg-green-50 text-green-600"><ClipboardList className="h-5 w-5" /></div>
          <p className="mt-3 text-2xl font-semibold text-gray-900">{history.length}</p>
          <p className="text-sm text-gray-500">Completed Loads</p>
        </div>
        <div className="rounded-xl border border-gray-200 bg-white p-5">
          <div className="inline-flex rounded-lg p-2 bg-slate-100 text-slate-600"><DollarSign className="h-5 w-5" /></div>
          <p className="mt-3 text-2xl font-semibold text-gray-900">{formatMoney(totalRevenue, 'USD')}+</p>
          <p className="text-sm text-gray-500">Total Gross (mixed currencies)</p>
        </div>
      </div>

      <div className="flex flex-col gap-2 sm:flex-row">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search load number, broker, truck, driver…"
            className="w-full rounded-lg border border-gray-300 py-2 pl-9 pr-3 text-sm text-gray-900 placeholder-gray-400 focus:border-slate-800 focus:outline-none focus:ring-2 focus:ring-slate-800/20"
          />
        </div>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="rounded-lg border border-gray-300 px-3 py-2 text-sm text-gray-700 focus:border-slate-800 focus:outline-none"
        >
          <option value="all">All statuses</option>
          <option value="active">Active only</option>
          <option value="completed">Completed only</option>
          {['Quoted', 'Booked', 'At Pickup', 'In Transit', 'At Pre-Border Stop', 'At Border', 'Crossed Border', 'Delivered', 'POD Uploaded', 'Invoiced'].map((s) => (
            <option key={s} value={s}>{s}</option>
          ))}
        </select>
      </div>

      {error && <div className="rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div>}

      {loading ? (
        <div className="rounded-xl border border-gray-200 bg-white p-8 text-center text-sm text-gray-500">Loading loads…</div>
      ) : (
        <>
          <LoadSection title={`Active Loads (${active.length})`} loads={active} trucksById={trucksById} driversById={driversById} carriersById={carriersById} />
          <LoadSection title={`Load History (${history.length})`} loads={history} trucksById={trucksById} driversById={driversById} carriersById={carriersById} />
        </>
      )}
    </div>
  );
}

function LoadSection({
  title,
  loads,
  trucksById,
  driversById,
  carriersById,
}: {
  title: string;
  loads: Load[];
  trucksById: Record<string, Truck>;
  driversById: Record<string, Driver>;
  carriersById: Record<string, Carrier>;
}) {
  return (
    <section>
      <h3 className="mb-2 text-sm font-semibold text-gray-900">{title}</h3>
      <div className="overflow-hidden rounded-xl border border-gray-200 bg-white">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[960px] text-left text-sm">
            <thead className="bg-gray-50 text-xs uppercase tracking-wide text-gray-500">
              <tr>
                <th className="px-4 py-2.5 font-medium">Load #</th>
                <th className="px-4 py-2.5 font-medium">Carrier</th>
                <th className="px-4 py-2.5 font-medium">Broker</th>
                <th className="px-4 py-2.5 font-medium">Corridor</th>
                <th className="px-4 py-2.5 font-medium">Truck / Driver</th>
                <th className="px-4 py-2.5 font-medium">Gross</th>
                <th className="px-4 py-2.5 font-medium">Miles</th>
                <th className="px-4 py-2.5 font-medium">RPM</th>
                <th className="px-4 py-2.5 font-medium">Payment</th>
                <th className="px-4 py-2.5 font-medium">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {loads.length === 0 && (
                <tr><td colSpan={10} className="px-4 py-8 text-center text-sm text-gray-500">No loads.</td></tr>
              )}
              {loads.map((l) => {
                const truck = l.truck_id ? trucksById[l.truck_id] : undefined;
                const driver = l.driver_id ? driversById[l.driver_id] : undefined;
                const rpm = ratePerMile(l);
                return (
                  <tr key={l.id} className="hover:bg-gray-50">
                    <td className="px-4 py-3 font-medium text-gray-900">{l.load_number}</td>
                    <td className="px-4 py-3 text-gray-600">{carriersById[l.carrier_id]?.name ?? '—'}</td>
                    <td className="px-4 py-3 text-gray-600">
                      {l.broker_name ?? '—'}
                      {l.broker_mc && <span className="ml-1 text-xs text-gray-400">{l.broker_mc}</span>}
                    </td>
                    <td className="px-4 py-3"><CountryTag country={l.corridor.includes('CA') ? 'CA' : 'US'} /></td>
                    <td className="px-4 py-3 text-gray-600">
                      {truck ? (
                        <span className="inline-flex items-center gap-1"><TruckIcon className="h-3.5 w-3.5 text-gray-400" />{truck.unit_number}</span>
                      ) : '—'}
                      {driver && <span className="block text-xs text-gray-400">{driver.full_name}</span>}
                    </td>
                    <td className="px-4 py-3 font-medium text-gray-900">{formatMoney(l.gross_rate, l.currency)}</td>
                    <td className="px-4 py-3 text-gray-600">{l.loaded_miles}</td>
                    <td className="px-4 py-3 text-gray-900">{rpm !== null ? `$${rpm.toFixed(2)}` : '—'}</td>
                    <td className="px-4 py-3">
                      <span className={`inline-flex rounded-full px-2 py-0.5 text-xs font-medium ${
                        l.broker_payment_status === 'Paid' ? 'bg-green-50 text-green-700'
                        : l.broker_payment_status === 'Factored' ? 'bg-blue-50 text-blue-700'
                        : 'bg-gray-100 text-gray-600'
                      }`}>
                        {l.broker_payment_status}
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium ${loadStatusBadgeCls(l.status)}`}>
                        <span className={`h-1.5 w-1.5 rounded-full ${loadStatusDotCls(l.status)}`} />
                        {l.status}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
}
