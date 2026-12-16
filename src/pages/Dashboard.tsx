import { useEffect, useState } from 'react';
import { Truck as TruckIcon, Building2, AlertTriangle, Users, DollarSign, Route } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/lib/auth';
import {
  daysUntil,
  insuranceLevel,
  type Carrier,
  type Driver,
  type Truck,
} from '@/lib/types';

interface Stats {
  trucks: number;
  availableTrucks: number;
  activeCarriers: number;
  driversNeedingAttention: number;
  activeLoads: number;
  grossUsd: number;
  grossCad: number;
}

export default function Dashboard() {
  const { profile } = useAuth();
  const [stats, setStats] = useState<Stats | null>(null);
  const [alerts, setAlerts] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [driverName, setDriverName] = useState<string | null>(null);

  useEffect(() => {
    (async () => {
      const [carriersRes, trucksRes, driversRes, loadsRes, biRes] = await Promise.all([
        supabase.from('carriers').select('*'),
        supabase.from('trucks').select('*'),
        supabase.from('drivers').select('*'),
        supabase.from('loads').select('id,status,gross_rate,currency'),
        supabase.from('load_bi_summary').select('*').maybeSingle(),
      ]);
      if (carriersRes.error || trucksRes.error || driversRes.error || loadsRes.error || biRes.error) {
        setError('Could not load dashboard data. Please refresh.');
        return;
      }
      const carriers = carriersRes.data as Carrier[];
      const trucks = trucksRes.data as Truck[];
      const drivers = driversRes.data as Driver[];

      const driversWithTrucks = new Map(
        trucks.map((t) => [t.id, t.home_country])
      );
      const attention: string[] = [];
      for (const c of carriers) {
        const lvl = insuranceLevel(c.insurance_expiry_date);
        const days = c.insurance_expiry_date ? daysUntil(c.insurance_expiry_date) : null;
        if (lvl === 'expired') {
          attention.push(`${c.name}: insurance expired ${days !== null ? `${-days} days ago` : ''}`.trim());
        } else if (lvl === 'expiring') {
          attention.push(`${c.name}: insurance expires in ${days} days`);
        }
        if (c.status === 'compliance_hold') {
          attention.push(`${c.name}: on compliance hold`);
        }
      }
      for (const d of drivers) {
        const truckCountry = d.assigned_truck_id
          ? driversWithTrucks.get(d.assigned_truck_id)
          : undefined;
        const crossBorder = truckCountry !== undefined && truckCountry !== d.home_country;
        if (!d.fast_card_approved && (crossBorder || d.home_country === 'CA')) {
          // Canada-based drivers routinely cross the border; flag missing FAST.
          attention.push(`${d.full_name}: no FAST card approved${crossBorder ? ' (cross-border unit)' : ''}`);
        }
      }

      setAlerts(attention);
      const bi = biRes.data as {
        active_loads: number;
        gross_usd: number;
        gross_cad: number;
      } | null;
      setStats({
        trucks: trucks.length,
        availableTrucks: trucks.filter((t) => t.current_status === 'Available').length,
        activeCarriers: carriers.filter((c) => c.status === 'active').length,
        driversNeedingAttention: attention.length,
        activeLoads: bi?.active_loads ?? 0,
        grossUsd: bi?.gross_usd ?? 0,
        grossCad: bi?.gross_cad ?? 0,
      });
    })();
  }, []);

  useEffect(() => {
    if (profile?.role !== 'driver') return;
    (async () => {
      const { data } = await supabase
        .from('drivers')
        .select('full_name')
        .eq('user_id', profile.id)
        .maybeSingle();
      if (data) setDriverName((data as { full_name: string }).full_name);
    })();
  }, [profile]);

  if (error) {
    return (
      <div className="rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div>
    );
  }

  const cards = [
    { label: 'Total Trucks', value: stats?.trucks, icon: TruckIcon, tone: 'text-blue-600 bg-blue-50' },
    { label: 'Available Now', value: stats?.availableTrucks, icon: TruckIcon, tone: 'text-green-600 bg-green-50' },
    { label: 'Active Carriers', value: stats?.activeCarriers, icon: Building2, tone: 'text-slate-600 bg-slate-100' },
    {
      label: 'Drivers Needing Attention',
      value: stats?.driversNeedingAttention,
      icon: AlertTriangle,
      tone: 'text-amber-600 bg-amber-50',
    },
    { label: 'Active Loads', value: stats?.activeLoads, icon: Route, tone: 'text-blue-600 bg-blue-50' },
    {
      label: 'Gross USD',
      value: stats ? `$${stats.grossUsd.toLocaleString('en-US', { maximumFractionDigits: 0 })}` : undefined,
      icon: DollarSign,
      tone: 'text-green-600 bg-green-50',
    },
    {
      label: 'Gross CAD',
      value: stats ? `C$${stats.grossCad.toLocaleString('en-US', { maximumFractionDigits: 0 })}` : undefined,
      icon: DollarSign,
      tone: 'text-emerald-600 bg-emerald-50',
    },
  ];

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-semibold text-gray-900">
          Welcome back{profile ? `, ${profile.full_name.split(' ')[0]}` : ''}
        </h2>
        <p className="mt-1 text-sm text-gray-500">
          {profile?.role === 'driver'
            ? driverName
              ? `Viewing assignments for ${driverName}.`
              : 'Loading your assignments…'
            : 'Here is the current state of your cross-border operation.'}
        </p>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {cards.map((c) => (
          <div
            key={c.label}
            className="rounded-xl border border-gray-200 bg-white p-5"
          >
            <div className={`inline-flex rounded-lg p-2 ${c.tone}`}>
              <c.icon className="h-5 w-5" />
            </div>
            <p className="mt-3 text-2xl font-semibold text-gray-900">
              {c.value ?? '—'}
            </p>
            <p className="text-sm text-gray-500">{c.label}</p>
          </div>
        ))}
      </div>

      {profile?.role !== 'driver' && alerts.length > 0 && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-5">
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-5 w-5 text-amber-600" />
            <h3 className="text-sm font-semibold text-amber-900">
              Compliance Alerts ({alerts.length})
            </h3>
          </div>
          <ul className="mt-3 space-y-1.5">
            {alerts.map((a) => (
              <li key={a} className="text-sm text-amber-900">
                {a}
              </li>
            ))}
          </ul>
        </div>
      )}

      {profile?.role === 'driver' && (
        <div className="rounded-xl border border-gray-200 bg-white p-5">
          <div className="flex items-center gap-2">
            <Users className="h-5 w-5 text-gray-400" />
            <h3 className="text-sm font-semibold text-gray-900">My Assignment</h3>
          </div>
          <p className="mt-2 text-sm text-gray-500">
            Your assigned truck and personal details are shown under Fleet &
            Carriers. Dispatch staff manage loads and routes from the sidebar.
          </p>
        </div>
      )}

    </div>
  );
}
