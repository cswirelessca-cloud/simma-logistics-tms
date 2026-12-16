import { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, ShieldCheck, ShieldAlert, CalendarClock, FileText, Truck as TruckIcon, Users } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import {
  daysUntil,
  type Carrier,
  type Driver,
  type Truck,
} from '@/lib/types';
type Severity = 'expired' | 'critical' | 'warning' | 'ok';

interface ComplianceItem {
  key: string;
  type: 'Carrier' | 'Truck' | 'Driver';
  subject: string;
  detail: string;
  document: string;
  expiry: string;
  days: number;
  severity: Severity;
}

function severityFor(days: number | null): Severity {
  if (days === null) return 'ok';
  if (days < 0) return 'expired';
  if (days <= 30) return 'critical';
  if (days <= 60) return 'warning';
  return 'ok';
}

const severityStyles: Record<Severity, { row: string; badge: string; label: string }> = {
  expired: { row: 'bg-red-50', badge: 'bg-red-100 text-red-800', label: 'Expired' },
  critical: { row: 'bg-red-50', badge: 'bg-red-100 text-red-800', label: 'Due within 30 days' },
  warning: { row: 'bg-amber-50', badge: 'bg-amber-100 text-amber-800', label: 'Due within 60 days' },
  ok: { row: '', badge: 'bg-green-100 text-green-800', label: 'Current' },
};

export default function CompliancePage() {
  const [carriers, setCarriers] = useState<Carrier[]>([]);
  const [trucks, setTrucks] = useState<Truck[]>([]);
  const [drivers, setDrivers] = useState<Driver[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    const [c, t, d] = await Promise.all([
      supabase.from('carriers').select('*').order('name'),
      supabase.from('trucks').select('*').order('unit_number'),
      supabase.from('drivers').select('*').order('full_name'),
    ]);
    if (c.error || t.error || d.error) {
      setError('Could not load compliance data. Please refresh.');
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

  const carriersById = useMemo(() => Object.fromEntries(carriers.map((c) => [c.id, c])), [carriers]);
  const trucksById = useMemo(() => Object.fromEntries(trucks.map((t) => [t.id, t])), [trucks]);

  const items = useMemo<ComplianceItem[]>(() => {
    const out: ComplianceItem[] = [];
    const push = (
      key: string,
      type: ComplianceItem['type'],
      subject: string,
      detail: string,
      document: string,
      expiry: string | null
    ) => {
      if (!expiry) return;
      const days = daysUntil(expiry);
      out.push({ key, type, subject, detail, document, expiry, days, severity: severityFor(days) });
    };

    for (const c of carriers) {
      const flag = c.status === 'compliance_hold' ? ' — on compliance hold' : '';
      push(`c-ins-${c.id}`, 'Carrier', c.name, `${c.ownership_type === 'internal_fleet' ? 'Internal fleet' : 'Third-party'}${flag}`, 'Insurance policy', c.insurance_expiry_date);
      if (c.mc_number || c.dot_number) push(`c-mcdot-${c.id}`, 'Carrier', c.name, `MC ${c.mc_number ?? '—'} / DOT ${c.dot_number ?? '—'}`, 'MC/DOT authority renewal', c.mc_dot_expiry_date);
      if (c.cvor_number) push(`c-cvor-${c.id}`, 'Carrier', c.name, `CVOR ${c.cvor_number}`, 'CVOR renewal', c.cvor_expiry_date);
    }
    for (const t of trucks) {
      push(`t-insp-${t.id}`, 'Truck', t.unit_number, carriersById[t.carrier_id]?.name ?? '', 'Annual safety inspection', t.safety_inspection_expiry);
    }
    for (const d of drivers) {
      const truck = d.assigned_truck_id ? trucksById[d.assigned_truck_id] : undefined;
      const crossBorder = truck ? truck.home_country !== d.home_country : false;
      if (d.fast_card_approved || crossBorder || d.home_country === 'CA') {
        push(`d-fast-${d.id}`, 'Driver', d.full_name, `${carriersById[d.carrier_id]?.name ?? ''}${crossBorder ? ' — cross-border unit' : ''}`, 'FAST card', d.fast_card_expiry);
      }
      push(`d-med-${d.id}`, 'Driver', d.full_name, carriersById[d.carrier_id]?.name ?? '', 'Medical certificate', d.medical_expiry);
    }
    return out;
  }, [carriers, trucks, drivers, carriersById, trucksById]);

  const expired = items.filter((i) => i.severity === 'expired');
  const critical = items.filter((i) => i.severity === 'critical');
  const warning = items.filter((i) => i.severity === 'warning');

  const cards = [
    { label: 'Expired', value: expired.length, icon: ShieldAlert, tone: 'text-red-600 bg-red-50' },
    { label: 'Due within 30 days', value: critical.length, icon: AlertTriangle, tone: 'text-red-600 bg-red-50' },
    { label: 'Due within 60 days', value: warning.length, icon: CalendarClock, tone: 'text-amber-600 bg-amber-50' },
    { label: 'Tracked Items', value: items.length, icon: FileText, tone: 'text-slate-600 bg-slate-100' },
  ];

  const typeIcon = (t: ComplianceItem['type']) =>
    t === 'Truck' ? <TruckIcon className="h-4 w-4 text-gray-400" /> : t === 'Driver' ? <Users className="h-4 w-4 text-gray-400" /> : <FileText className="h-4 w-4 text-gray-400" />;

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-xl font-semibold text-gray-900">Compliance Dashboard</h2>
        <p className="mt-1 text-sm text-gray-500">
          Track insurance, MC/DOT/CVOR renewals, annual inspections, FAST cards and medical certificates.
        </p>
      </div>

      <div className="grid grid-cols-2 gap-4 xl:grid-cols-4">
        {cards.map((c) => (
          <div key={c.label} className="rounded-xl border border-gray-200 bg-white p-5">
            <div className={`inline-flex rounded-lg p-2 ${c.tone}`}><c.icon className="h-5 w-5" /></div>
            <p className="mt-3 text-2xl font-semibold text-gray-900">{c.value}</p>
            <p className="text-sm text-gray-500">{c.label}</p>
          </div>
        ))}
      </div>

      {error && <div className="rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div>}

      {!loading && expired.length + critical.length > 0 && (
        <div className="rounded-xl border border-red-200 bg-red-50 p-4">
          <div className="flex items-center gap-2">
            <ShieldAlert className="h-5 w-5 text-red-600" />
            <h3 className="text-sm font-semibold text-red-900">
              Immediate attention required ({expired.length + critical.length})
            </h3>
          </div>
          <ul className="mt-2 space-y-1 text-sm text-red-800">
            {[...expired, ...critical].map((i) => (
              <li key={i.key}>
                {i.subject} — {i.document} {i.severity === 'expired' ? `expired ${-i.days} day(s) ago` : `expires in ${i.days} day(s)`}
              </li>
            ))}
          </ul>
        </div>
      )}

      <section>
        <h3 className="mb-2 text-sm font-semibold text-gray-900">All tracked documents</h3>
        <div className="overflow-hidden rounded-xl border border-gray-200 bg-white">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[860px] text-left text-sm">
              <thead className="bg-gray-50 text-xs uppercase tracking-wide text-gray-500">
                <tr>
                  <th className="px-4 py-2.5 font-medium">Type</th>
                  <th className="px-4 py-2.5 font-medium">Subject</th>
                  <th className="px-4 py-2.5 font-medium">Detail</th>
                  <th className="px-4 py-2.5 font-medium">Document</th>
                  <th className="px-4 py-2.5 font-medium">Expiry</th>
                  <th className="px-4 py-2.5 font-medium">Days</th>
                  <th className="px-4 py-2.5 font-medium">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {loading && (
                  <tr><td colSpan={7} className="px-4 py-8 text-center text-gray-500">Loading…</td></tr>
                )}
                {!loading && items.length === 0 && (
                  <tr>
                    <td colSpan={7} className="px-4 py-8 text-center text-sm text-gray-500">
                      <ShieldCheck className="mx-auto mb-2 h-6 w-6 text-green-500" />
                      No expiration dates tracked yet. Add dates to carriers, trucks and drivers to see them here.
                    </td>
                  </tr>
                )}
                {items
                  .sort((a, b) => a.days - b.days)
                  .map((i) => {
                    const st = severityStyles[i.severity];
                    return (
                      <tr key={i.key} className={`hover:bg-gray-50 ${st.row}`}>
                        <td className="px-4 py-3">{typeIcon(i.type)}<span className="ml-2 text-gray-600">{i.type}</span></td>
                        <td className="px-4 py-3 font-medium text-gray-900">{i.subject}</td>
                        <td className="px-4 py-3 text-gray-600">{i.detail}</td>
                        <td className="px-4 py-3 text-gray-900">{i.document}</td>
                        <td className="px-4 py-3 text-gray-600">{i.expiry}</td>
                        <td className="px-4 py-3 text-gray-600">{i.days < 0 ? `${-i.days}d ago` : `${i.days}d`}</td>
                        <td className="px-4 py-3">
                          <span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-medium ${st.badge}`}>{st.label}</span>
                        </td>
                      </tr>
                    );
                  })}
              </tbody>
            </table>
          </div>
        </div>
      </section>
    </div>
  );
}
