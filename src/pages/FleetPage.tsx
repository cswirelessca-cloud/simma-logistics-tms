import { useCallback, useEffect, useMemo, useState } from 'react';
import { Search, Plus, Pencil, ShieldAlert, AlertTriangle } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/lib/auth';
import {
  daysUntil,
  insuranceLevel,
  type Carrier,
  type Driver,
  type Truck,
} from '@/lib/types';
import {
  CarrierStatusBadge,
  CountryTag,
  FastCardBadge,
  InsuranceBadge,
  TruckStatusBadge,
} from '@/components/badges';
import {
  Modal,
  inputCls,
} from '@/components/ui';
import CarrierForm from '@/components/CarrierForm';
import TruckForm from '@/components/TruckForm';
import DriverForm from '@/components/DriverForm';
import VehicleOperations from '@/components/VehicleOperations';

type Tab = 'internal' | 'third_party' | 'operations';

const isStaff = (role: string | undefined) =>
  role === 'admin' || role === 'dispatcher';

export default function FleetPage() {
  const { profile } = useAuth();
  const role = profile?.role;
  const staff = isStaff(role);

  const [tab, setTab] = useState<Tab>('internal');
  const [search, setSearch] = useState('');
  const [carriers, setCarriers] = useState<Carrier[]>([]);
  const [trucks, setTrucks] = useState<Truck[]>([]);
  const [drivers, setDrivers] = useState<Driver[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [editingCarrier, setEditingCarrier] = useState<Carrier | 'new' | null>(null);
  const [editingTruck, setEditingTruck] = useState<Truck | 'new' | null>(null);
  const [editingDriver, setEditingDriver] = useState<Driver | 'new' | null>(null);

  const isDriverRole = role === 'driver';

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    const [c, t, d] = await Promise.all([
      supabase.from('carriers').select('*').order('name'),
      supabase.from('trucks').select('*').order('unit_number'),
      supabase.from('drivers').select('*').order('full_name'),
    ]);
    if (c.error || t.error || d.error) {
      setLoadError('Could not load fleet data. Please refresh.');
      setLoading(false);
      return;
    }
    setCarriers(c.data as Carrier[]);
    setTrucks(t.data as Truck[]);
    setDrivers(d.data as Driver[]);
    setLoading(false);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const visibleCarriers = useMemo(
    () =>
      carriers.filter((c) =>
        tab === 'internal'
          ? c.ownership_type === 'internal_fleet'
          : c.ownership_type === 'third_party_carrier'
      ),
    [carriers, tab]
  );

  const filteredCarriers = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return visibleCarriers;
    return visibleCarriers.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        (c.mc_number ?? '').toLowerCase().includes(q) ||
        (c.dot_number ?? '').toLowerCase().includes(q) ||
        (c.cvor_number ?? '').toLowerCase().includes(q)
    );
  }, [visibleCarriers, search]);

  const carriersById = useMemo(
    () => Object.fromEntries(carriers.map((c) => [c.id, c])),
    [carriers]
  );
  const trucksById = useMemo(
    () => Object.fromEntries(trucks.map((t) => [t.id, t])),
    [trucks]
  );

  const visibleTrucks = useMemo(() => {
    if (!isDriverRole) return trucks;
    const mine = drivers.find((d) => d.user_id === profile?.id);
    return mine?.assigned_truck_id
      ? trucks.filter((t) => t.id === mine.assigned_truck_id)
      : [];
  }, [trucks, drivers, isDriverRole, profile]);

  const visibleDrivers = useMemo(() => {
    if (!isDriverRole) return drivers;
    return drivers.filter((d) => d.user_id === profile?.id);
  }, [drivers, isDriverRole, profile]);

  const complianceAlerts = useMemo(() => {
    const items: { level: 'red' | 'amber'; text: string }[] = [];
    for (const c of carriers) {
      const lvl = insuranceLevel(c.insurance_expiry_date);
      const days = c.insurance_expiry_date ? daysUntil(c.insurance_expiry_date) : null;
      if (lvl === 'expired')
        items.push({
          level: 'red',
          text: `${c.name} — insurance expired ${days !== null ? `${-days} day(s) ago` : ''}`.trim(),
        });
      else if (lvl === 'expiring')
        items.push({ level: 'red', text: `${c.name} — insurance expires in ${days} day(s)` });
      else if (lvl === 'warning')
        items.push({ level: 'amber', text: `${c.name} — insurance renews in ${days} day(s)` });
      if (c.status === 'compliance_hold')
        items.push({ level: 'red', text: `${c.name} — carrier on compliance hold` });
    }
    for (const d of drivers) {
      const truck = d.assigned_truck_id ? trucksById[d.assigned_truck_id] : undefined;
      const crossBorder = truck ? truck.home_country !== d.home_country : false;
      if (!d.fast_card_approved && (crossBorder || d.home_country === 'CA')) {
        items.push({
          level: crossBorder ? 'red' : 'amber',
          text: `${d.full_name} — no FAST card${crossBorder ? ' (assigned to cross-border unit)' : ''}`,
        });
      }
    }
    return items;
  }, [carriers, drivers, trucksById]);

  if (isDriverRole) {
    return <DriverPersonalView trucks={visibleTrucks} drivers={visibleDrivers} carriersById={carriersById} loading={loading} />;
  }

  return (
    <div className="space-y-5">
      {complianceAlerts.length > 0 && (
        <div
          className={`rounded-xl border p-4 ${
            complianceAlerts.some((a) => a.level === 'red')
              ? 'border-red-200 bg-red-50'
              : 'border-amber-200 bg-amber-50'
          }`}
        >
          <div className="flex items-center gap-2">
            {complianceAlerts.some((a) => a.level === 'red') ? (
              <ShieldAlert className="h-5 w-5 text-red-600" />
            ) : (
              <AlertTriangle className="h-5 w-5 text-amber-600" />
            )}
            <h3 className="text-sm font-semibold text-gray-900">
              Compliance Alerts ({complianceAlerts.length})
            </h3>
          </div>
          <ul className="mt-2 grid gap-1 sm:grid-cols-2">
            {complianceAlerts.map((a, i) => (
              <li
                key={i}
                className={`flex items-center gap-2 text-sm ${
                  a.level === 'red' ? 'text-red-800' : 'text-amber-800'
                }`}
              >
                <span
                  className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                    a.level === 'red' ? 'bg-red-500' : 'bg-amber-500'
                  }`}
                />
                {a.text}
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="inline-flex rounded-lg border border-gray-200 bg-white p-1">
          {(
            [
              ['internal', 'Internal Fleet'],
              ['third_party', 'Third-Party Carriers'],
              ['operations', 'Vehicle Operations'],
            ] as [Tab, string][]
          ).map(([id, label]) => (
            <button
              key={id}
              onClick={() => setTab(id)}
              className={`rounded-md px-4 py-1.5 text-sm font-medium transition-colors ${
                tab === id
                  ? 'bg-slate-900 text-white'
                  : 'text-gray-600 hover:text-gray-900'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {tab !== 'operations' && <div className="flex items-center gap-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search name or MC/DOT number…"
              className={`${inputCls} w-64 pl-9`}
            />
          </div>
        </div>}
      </div>

      {loadError && (
        <div className="rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700">
          {loadError}
        </div>
      )}
      {tab === 'operations' ? (
        <VehicleOperations />
      ) : loading ? (
        <div className="rounded-xl border border-gray-200 bg-white p-8 text-center text-sm text-gray-500">
          Loading fleet data…
        </div>
      ) : (
        <>
          <CarrierTable
            carriers={filteredCarriers}
            trucks={trucks}
            drivers={drivers}
            canEdit={role === 'admin'}
            onNew={() => setEditingCarrier('new')}
            onEdit={setEditingCarrier}
          />

          <TruckTable
            title={tab === 'internal' ? 'Internal Fleet Units' : 'Third-Party Units'}
            trucks={visibleTrucks.filter((t) =>
              tab === 'internal'
                ? carriersById[t.carrier_id]?.ownership_type === 'internal_fleet'
                : carriersById[t.carrier_id]?.ownership_type === 'third_party_carrier'
            )}
            carriers={carriers}
            canEdit={staff}
            onNew={() => setEditingTruck('new')}
            onEdit={setEditingTruck}
          />

          <DriverTable
            drivers={visibleDrivers.filter((d) =>
              tab === 'internal'
                ? carriersById[d.carrier_id]?.ownership_type === 'internal_fleet'
                : carriersById[d.carrier_id]?.ownership_type === 'third_party_carrier'
            )}
            trucksById={trucksById}
            carriers={carriers}
            canEdit={staff}
            onNew={() => setEditingDriver('new')}
            onEdit={setEditingDriver}
          />
        </>
      )}

      <Modal
        open={editingCarrier !== null}
        onClose={() => setEditingCarrier(null)}
        title={editingCarrier === 'new' ? 'Add Carrier' : 'Edit Carrier'}
      >
        {editingCarrier !== null && (
          <CarrierForm
            carrier={editingCarrier === 'new' ? null : editingCarrier}
            onDone={() => {
              setEditingCarrier(null);
              load();
            }}
          />
        )}
      </Modal>

      <Modal
        open={editingTruck !== null}
        onClose={() => setEditingTruck(null)}
        title={editingTruck === 'new' ? 'Add Truck' : 'Edit Truck'}
      >
        {editingTruck !== null && (
          <TruckForm
            truck={editingTruck === 'new' ? null : editingTruck}
            carriers={carriers}
            onDone={() => {
              setEditingTruck(null);
              load();
            }}
          />
        )}
      </Modal>

      <Modal
        open={editingDriver !== null}
        onClose={() => setEditingDriver(null)}
        title={editingDriver === 'new' ? 'Add Driver' : 'Edit Driver'}
      >
        {editingDriver !== null && (
          <DriverForm
            driver={editingDriver === 'new' ? null : editingDriver}
            carriers={carriers}
            trucks={trucks}
            onDone={() => {
              setEditingDriver(null);
              load();
            }}
          />
        )}
      </Modal>
    </div>
  );
}

function SectionCard({
  title,
  action,
  children,
}: {
  title: string;
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div className="overflow-hidden rounded-xl border border-gray-200 bg-white">
      <div className="flex items-center justify-between border-b border-gray-200 px-4 py-3">
        <h3 className="text-sm font-semibold text-gray-900">{title}</h3>
        {action}
      </div>
      {children}
    </div>
  );
}

function AddButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800"
    >
      <Plus className="h-3.5 w-3.5" />
      {label}
    </button>
  );
}

function EmptyRow({ colSpan }: { colSpan: number }) {
  return (
    <tr>
      <td colSpan={colSpan} className="px-4 py-8 text-center text-sm text-gray-500">
        No records match.
      </td>
    </tr>
  );
}

function CarrierTable({
  carriers,
  trucks,
  drivers,
  canEdit,
  onNew,
  onEdit,
}: {
  carriers: Carrier[];
  trucks: Truck[];
  drivers: Driver[];
  canEdit: boolean;
  onNew: () => void;
  onEdit: (c: Carrier) => void;
}) {
  return (
    <SectionCard
      title={canEdit ? 'Carriers' : 'Carriers (read-only)'}
      action={canEdit ? <AddButton label="Add Carrier" onClick={onNew} /> : undefined}
    >
      <div className="overflow-x-auto">
        <table className="w-full min-w-[860px] text-left text-sm">
          <thead className="sticky top-0 bg-gray-50 text-xs uppercase tracking-wide text-gray-500">
            <tr>
              <th className="px-4 py-2.5 font-medium">Name</th>
              <th className="px-4 py-2.5 font-medium">MC / DOT / CVOR</th>
              <th className="px-4 py-2.5 font-medium">Dispatch Fee</th>
              <th className="px-4 py-2.5 font-medium">Insurance Expiry</th>
              <th className="px-4 py-2.5 font-medium">Units</th>
              <th className="px-4 py-2.5 font-medium">Drivers</th>
              <th className="px-4 py-2.5 font-medium">Status</th>
              {canEdit && <th className="px-4 py-2.5 font-medium" />}
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {carriers.length === 0 && <EmptyRow colSpan={canEdit ? 8 : 7} />}
            {carriers.map((c) => {
              const lvl = insuranceLevel(c.insurance_expiry_date);
              const days = c.insurance_expiry_date
                ? daysUntil(c.insurance_expiry_date)
                : null;
              return (
                <tr key={c.id} className="hover:bg-gray-50">
                  <td className="px-4 py-3 font-medium text-gray-900">{c.name}</td>
                  <td className="px-4 py-3 text-gray-600">
                    {[c.mc_number, c.dot_number, c.cvor_number]
                      .filter(Boolean)
                      .join(' · ') || '—'}
                  </td>
                  <td className="px-4 py-3 text-gray-600">
                    {c.dispatch_fee_percent}%
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-2">
                      <span className="text-gray-600">
                        {c.insurance_expiry_date ?? '—'}
                      </span>
                      <InsuranceBadge level={lvl} days={days} />
                    </div>
                  </td>
                  <td className="px-4 py-3 text-gray-600">
                    {trucks.filter((t) => t.carrier_id === c.id).length}
                  </td>
                  <td className="px-4 py-3 text-gray-600">
                    {drivers.filter((d) => d.carrier_id === c.id).length}
                  </td>
                  <td className="px-4 py-3">
                    <CarrierStatusBadge status={c.status} />
                  </td>
                  {canEdit && (
                    <td className="px-4 py-3 text-right">
                      <button
                        onClick={() => onEdit(c)}
                        className="rounded-lg p-1.5 text-gray-400 hover:bg-gray-100 hover:text-gray-600"
                        title="Edit carrier"
                      >
                        <Pencil className="h-4 w-4" />
                      </button>
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </SectionCard>
  );
}

function TruckTable({
  title,
  trucks,
  carriers,
  canEdit,
  onNew,
  onEdit,
}: {
  title: string;
  trucks: Truck[];
  carriers: Carrier[];
  canEdit: boolean;
  onNew: () => void;
  onEdit: (t: Truck) => void;
}) {
  const carrierName = (id: string) =>
    carriers.find((c) => c.id === id)?.name ?? '—';
  return (
    <SectionCard
      title={title}
      action={canEdit ? <AddButton label="Add Truck" onClick={onNew} /> : undefined}
    >
      <div className="overflow-x-auto">
        <table className="w-full min-w-[760px] text-left text-sm">
          <thead className="sticky top-0 bg-gray-50 text-xs uppercase tracking-wide text-gray-500">
            <tr>
              <th className="px-4 py-2.5 font-medium">Unit</th>
              <th className="px-4 py-2.5 font-medium">Carrier</th>
              <th className="px-4 py-2.5 font-medium">Type</th>
              <th className="px-4 py-2.5 font-medium">Plate</th>
              <th className="px-4 py-2.5 font-medium">Home</th>
              <th className="px-4 py-2.5 font-medium">Status</th>
              {canEdit && <th className="px-4 py-2.5 font-medium" />}
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {trucks.length === 0 && <EmptyRow colSpan={canEdit ? 7 : 6} />}
            {trucks.map((t) => (
              <tr key={t.id} className="hover:bg-gray-50">
                <td className="px-4 py-3 font-medium text-gray-900">
                  {t.unit_number}
                </td>
                <td className="px-4 py-3 text-gray-600">
                  {carrierName(t.carrier_id)}
                </td>
                <td className="px-4 py-3 text-gray-600">{t.truck_type}</td>
                <td className="px-4 py-3 text-gray-600">{t.plate_number ?? '—'}</td>
                <td className="px-4 py-3">
                  <CountryTag country={t.home_country} />
                </td>
                <td className="px-4 py-3">
                  <TruckStatusBadge status={t.current_status} />
                </td>
                {canEdit && (
                  <td className="px-4 py-3 text-right">
                    <button
                      onClick={() => onEdit(t)}
                      className="rounded-lg p-1.5 text-gray-400 hover:bg-gray-100 hover:text-gray-600"
                      title="Edit truck"
                    >
                      <Pencil className="h-4 w-4" />
                    </button>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </SectionCard>
  );
}

function DriverTable({
  drivers,
  trucksById,
  carriers,
  canEdit,
  onNew,
  onEdit,
}: {
  drivers: Driver[];
  trucksById: Record<string, Truck>;
  carriers: Carrier[];
  canEdit: boolean;
  onNew: () => void;
  onEdit: (d: Driver) => void;
}) {
  const carrierName = (id: string) =>
    carriers.find((c) => c.id === id)?.name ?? '—';
  return (
    <SectionCard
      title="Drivers"
      action={canEdit ? <AddButton label="Add Driver" onClick={onNew} /> : undefined}
    >
      <div className="overflow-x-auto">
        <table className="w-full min-w-[900px] text-left text-sm">
          <thead className="sticky top-0 bg-gray-50 text-xs uppercase tracking-wide text-gray-500">
            <tr>
              <th className="px-4 py-2.5 font-medium">Name</th>
              <th className="px-4 py-2.5 font-medium">Carrier</th>
              <th className="px-4 py-2.5 font-medium">Truck</th>
              <th className="px-4 py-2.5 font-medium">Home</th>
              <th className="px-4 py-2.5 font-medium">Phone</th>
              <th className="px-4 py-2.5 font-medium">FAST Card</th>
              <th className="px-4 py-2.5 font-medium">Pay</th>
              {canEdit && <th className="px-4 py-2.5 font-medium" />}
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {drivers.length === 0 && <EmptyRow colSpan={canEdit ? 8 : 7} />}
            {drivers.map((d) => {
              const truck = d.assigned_truck_id ? trucksById[d.assigned_truck_id] : undefined;
              const crossBorder = truck ? truck.home_country !== d.home_country : false;
              return (
                <tr key={d.id} className="hover:bg-gray-50">
                  <td className="px-4 py-3 font-medium text-gray-900">
                    <span className="flex items-center gap-2">
                      {d.full_name}
                      {!d.fast_card_approved && (crossBorder || d.home_country === 'CA') && (
                        <ShieldAlert
                          className={`h-4 w-4 ${crossBorder ? 'text-red-500' : 'text-amber-500'}`}
                        />
                      )}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-gray-600">
                    {carrierName(d.carrier_id)}
                  </td>
                  <td className="px-4 py-3 text-gray-600">
                    {truck ? truck.unit_number : 'Unassigned'}
                  </td>
                  <td className="px-4 py-3">
                    <CountryTag country={d.home_country} />
                  </td>
                  <td className="px-4 py-3 text-gray-600">{d.phone ?? '—'}</td>
                  <td className="px-4 py-3">
                    <FastCardBadge approved={d.fast_card_approved} />
                    {crossBorder && (
                      <span className="ml-1.5 text-xs text-gray-400">cross-border</span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-gray-600">
                    {d.pay_type === 'per_mile'
                      ? `$${d.pay_rate}/mi`
                      : `${d.pay_rate}% gross`}
                  </td>
                  {canEdit && (
                    <td className="px-4 py-3 text-right">
                      <button
                        onClick={() => onEdit(d)}
                        className="rounded-lg p-1.5 text-gray-400 hover:bg-gray-100 hover:text-gray-600"
                        title="Edit driver"
                      >
                        <Pencil className="h-4 w-4" />
                      </button>
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </SectionCard>
  );
}

function DriverPersonalView({
  trucks,
  drivers,
  carriersById,
  loading,
}: {
  trucks: Truck[];
  drivers: Driver[];
  carriersById: Record<string, Carrier>;
  loading: boolean;
}) {
  if (loading) {
    return (
      <div className="rounded-xl border border-gray-200 bg-white p-8 text-center text-sm text-gray-500">
        Loading your assignment…
      </div>
    );
  }
  const driver = drivers[0];
  if (!driver) {
    return (
      <div className="rounded-xl border border-gray-200 bg-white p-8 text-center text-sm text-gray-500">
        No driver record is linked to your account yet. Ask dispatch to link it.
      </div>
    );
  }
  const truck = driver.assigned_truck_id
    ? trucks.find((t) => t.id === driver.assigned_truck_id)
    : undefined;

  return (
    <div className="space-y-5">
      <div className="rounded-xl border border-gray-200 bg-white p-6">
        <h3 className="text-base font-semibold text-gray-900">{driver.full_name}</h3>
        <p className="mt-0.5 text-sm text-gray-500">
          {carriersById[driver.carrier_id]?.name ?? ''}
        </p>
        <dl className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <dt className="text-xs font-medium text-gray-500">Phone</dt>
            <dd className="mt-0.5 text-sm text-gray-900">{driver.phone ?? '—'}</dd>
          </div>
          <div>
            <dt className="text-xs font-medium text-gray-500">Home Country</dt>
            <dd className="mt-0.5">
              <CountryTag country={driver.home_country} />
            </dd>
          </div>
          <div>
            <dt className="text-xs font-medium text-gray-500">FAST Card</dt>
            <dd className="mt-0.5">
              <FastCardBadge approved={driver.fast_card_approved} />
            </dd>
          </div>
          <div>
            <dt className="text-xs font-medium text-gray-500">Pay</dt>
            <dd className="mt-0.5 text-sm text-gray-900">
              {driver.pay_type === 'per_mile'
                ? `$${driver.pay_rate}/mile`
                : `${driver.pay_rate}% of gross`}
            </dd>
          </div>
        </dl>
      </div>

      <SectionCard title="My Truck">
        {truck ? (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[600px] text-left text-sm">
              <thead className="bg-gray-50 text-xs uppercase tracking-wide text-gray-500">
                <tr>
                  <th className="px-4 py-2.5 font-medium">Unit</th>
                  <th className="px-4 py-2.5 font-medium">Type</th>
                  <th className="px-4 py-2.5 font-medium">Plate</th>
                  <th className="px-4 py-2.5 font-medium">Home</th>
                  <th className="px-4 py-2.5 font-medium">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                <tr>
                  <td className="px-4 py-3 font-medium text-gray-900">
                    {truck.unit_number}
                  </td>
                  <td className="px-4 py-3 text-gray-600">{truck.truck_type}</td>
                  <td className="px-4 py-3 text-gray-600">{truck.plate_number ?? '—'}</td>
                  <td className="px-4 py-3">
                    <CountryTag country={truck.home_country} />
                  </td>
                  <td className="px-4 py-3">
                    <TruckStatusBadge status={truck.current_status} />
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        ) : (
          <p className="px-4 py-6 text-sm text-gray-500">
            No truck assigned yet. Contact dispatch.
          </p>
        )}
      </SectionCard>
    </div>
  );
}
