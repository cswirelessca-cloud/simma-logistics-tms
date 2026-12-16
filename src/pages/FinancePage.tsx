import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  FileText,
  Truck as TruckIcon,
  Printer,
  CheckCircle2,
  Download,
  Plus,
  Undo2,
  DollarSign,
  Loader2,
  Search,
  Mail,
  History,
} from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/lib/auth';
import {
  dispatchFee,
  driverBasePay,
  downloadCsv,
  type CarrierInvoice,
  type DriverSettlement,
} from '@/lib/finance';
import type { Carrier, Driver, Load } from '@/lib/types';
import { formatMoney } from '@/components/loadBadges';
import { Modal, inputCls, Field } from '@/components/ui';
import EmailInvoiceModal from '@/components/EmailInvoiceModal';

type Tab = 'carriers' | 'drivers' | 'payments';

const money = (n: number, cur: 'USD' | 'CAD') =>
  `${cur === 'CAD' ? 'C' : ''}$${n.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;

const statusPill: Record<string, string> = {
  draft: 'bg-gray-100 text-gray-700 ring-1 ring-inset ring-gray-500/20',
  issued: 'bg-blue-50 text-blue-700 ring-1 ring-inset ring-blue-600/20',
  paid: 'bg-green-50 text-green-700 ring-1 ring-inset ring-green-600/20',
  void: 'bg-red-50 text-red-700 ring-1 ring-inset ring-red-600/20',
};

// Turns a database error into a short, safe sentence for the screen.
function describeRpcError(err: { message?: string } | null, fallback: string): string {
  const msg = err?.message ?? '';
  if (/already paid/i.test(msg)) return 'This record was already marked as paid.';
  if (/finalized/i.test(msg)) return 'This record is final and can no longer be changed.';
  if (/waiting to be billed|waiting to be billed for this carrier, currency and week/i.test(msg))
    return 'No completed loads are waiting to be billed for this carrier and currency.';
  if (/waiting to be settled/i.test(msg))
    return 'No completed loads are waiting to be settled for this driver and currency.';
  if (/not authorized/i.test(msg)) return 'You do not have permission for this action.';
  if (/cannot be voided/i.test(msg)) return 'Paid records cannot be voided.';
  if (/already void/i.test(msg)) return 'This record has already been voided.';
  if (/void reason/i.test(msg)) return 'Enter a clear void reason of at least 10 characters.';
  return fallback;
}

function currentWeekStart(): string {
  const date = new Date();
  date.setDate(date.getDate() - ((date.getDay() + 6) % 7));
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function weekEndDate(weekStart: string): string {
  if (!weekStart) return '';
  const date = new Date(`${weekStart}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return '';
  date.setUTCDate(date.getUTCDate() + 6);
  return date.toISOString().slice(0, 10);
}

function isMonday(weekStart: string): boolean {
  return Boolean(weekStart) && new Date(`${weekStart}T00:00:00Z`).getUTCDay() === 1;
}

function isValidWeekStart(weekStart: string): boolean {
  const today = new Date();
  const todayKey = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
  return isMonday(weekStart) && weekStart <= todayKey;
}

export default function FinancePage() {
  const { profile } = useAuth();
  const [tab, setTab] = useState<Tab>('carriers');

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-xl font-semibold text-gray-900">Finance &amp; Settlements</h2>
        <p className="mt-1 text-sm text-gray-500">
          Bill dispatch fees to third-party carriers and settle pay for internal fleet drivers.
        </p>
      </div>

      <div className="inline-flex rounded-lg border border-gray-200 bg-white p-1">
        {(
          [
            ['carriers', 'Carrier Billing', FileText],
            ['drivers', 'Driver Settlements', TruckIcon],
            ['payments', 'Payment Tracking', DollarSign],
          ] as [Tab, string, typeof FileText][]
        ).map(([id, label, Icon]) => (
          <button
            key={id}
            onClick={() => setTab(id)}
            className={`inline-flex items-center gap-1.5 rounded-md px-4 py-1.5 text-sm font-medium transition-colors ${
              tab === id ? 'bg-slate-900 text-white' : 'text-gray-600 hover:text-gray-900'
            }`}
          >
            <Icon className="h-4 w-4" /> {label}
          </button>
        ))}
      </div>

      {tab === 'carriers' ? (
        <CarrierBilling profileRole={profile?.role} />
      ) : tab === 'drivers' ? (
        <DriverSettlementsTab />
      ) : (
        <PaymentTracking />
      )}

      <AuditTrail />
    </div>
  );
}

// ===== Recent financial activity =====

interface AuditEntry {
  id: string;
  action: string;
  entity: string;
  created_at: string;
}

function AuditTrail() {
  const [open, setOpen] = useState(false);
  const [entries, setEntries] = useState<AuditEntry[]>([]);
  const [error, setError] = useState(false);

  const fetchTrail = useCallback(async () => {
    const { data, error: err } = await supabase
      .from('audit_log')
      .select('id, action, entity, created_at')
      .order('created_at', { ascending: false })
      .limit(25);
    if (err) {
      setError(true);
      return;
    }
    setEntries((data as AuditEntry[]) ?? []);
  }, []);

  useEffect(() => {
    if (open) fetchTrail();
  }, [open, fetchTrail]);

  return (
    <section className="rounded-xl border border-gray-200 bg-white">
      <button
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center gap-2 px-4 py-3 text-left"
      >
        <History className="h-4 w-4 text-gray-400" />
        <span className="text-sm font-semibold text-gray-900">Financial activity log</span>
        <span className="ml-auto text-xs text-gray-400">{open ? 'Hide' : 'Show recent changes'}</span>
      </button>
      {open && (
        <div className="border-t border-gray-100 px-4 py-3">
          {error && <p className="text-sm text-gray-500">History is not available right now.</p>}
          {!error && entries.length === 0 && (
            <p className="text-sm text-gray-500">No financial activity recorded yet.</p>
          )}
          <ul className="divide-y divide-gray-100">
            {entries.map((e) => (
              <li key={e.id} className="flex flex-wrap items-center gap-2 py-2 text-sm">
                <span className="font-medium text-gray-900 capitalize">
                  {e.action.replace(/_/g, ' ')}
                </span>
                <span className="text-xs text-gray-400">{e.entity.replace(/_/g, ' ')}</span>
                <span className="ml-auto text-xs text-gray-500">
                  {new Date(e.created_at).toLocaleString([], {
                    month: 'short',
                    day: 'numeric',
                    hour: '2-digit',
                    minute: '2-digit',
                  })}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

// ===== Tab 1: Third-party carrier dispatch fee invoicing =====

function CarrierBilling({ profileRole }: { profileRole?: 'admin' | 'dispatcher' | 'driver' }) {
  const [invoices, setInvoices] = useState<CarrierInvoice[]>([]);
  const [loads, setLoads] = useState<Load[]>([]);
  const [carriers, setCarriers] = useState<Carrier[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<CarrierInvoice | null>(null);
  const [emailing, setEmailing] = useState<CarrierInvoice | null>(null);
  const [confirmVoid, setConfirmVoid] = useState<CarrierInvoice | null>(null);
  const [voidReason, setVoidReason] = useState('');
  const [weekStart, setWeekStart] = useState(currentWeekStart);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    const [invRes, loadsRes, carriersRes] = await Promise.all([
      supabase.from('carrier_invoices').select('*').order('created_at', { ascending: false }),
      supabase
        .from('loads')
        .select('*')
        .in('status', ['POD Uploaded', 'Invoiced'])
        .order('load_number'),
      supabase.from('carriers').select('*').order('name'),
    ]);
    if (invRes.error || loadsRes.error || carriersRes.error) {
      setError('Could not load finance data. Please refresh.');
      setLoading(false);
      return;
    }
    setInvoices(invRes.data as CarrierInvoice[]);
    setLoads(loadsRes.data as Load[]);
    setCarriers(carriersRes.data as Carrier[]);
    setLoading(false);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  // Completed loads on third-party carriers, grouped per carrier and currency
  const billable = useMemo(() => {
    const byId = Object.fromEntries(carriers.map((c) => [c.id, c]));
    const groups = new Map<string, { carrier: Carrier; currency: 'USD' | 'CAD'; loads: Load[]; total: number }>();
    for (const l of loads) {
      const c = byId[l.carrier_id];
      if (!c || c.ownership_type !== 'third_party_carrier') continue;
      if (c.dispatch_fee_percent <= 0) continue;
      if (l.status !== 'POD Uploaded') continue;
      if (!isValidWeekStart(weekStart)) continue;
      const deliveryDate = l.delivered_at?.slice(0, 10);
      if (!deliveryDate || deliveryDate < weekStart || deliveryDate > weekEndDate(weekStart)) continue;
      const key = `${c.id}:${l.currency}`;
      const g = groups.get(key) ?? { carrier: c, currency: l.currency, loads: [], total: 0 };
      g.loads.push(l);
      g.total += dispatchFee(l, c);
      groups.set(key, g);
    }
    return Array.from(groups.values()).sort((a, b) => a.carrier.name.localeCompare(b.carrier.name));
  }, [loads, carriers, weekStart]);

  async function generate(g: (typeof billable)[number]) {
    if (!isValidWeekStart(weekStart)) {
      setError('Choose a Monday on or before today to generate a weekly invoice.');
      return;
    }
    setBusy(true);
    setError(null);
    const { data, error: err } = await supabase
      .rpc('generate_weekly_carrier_invoice', {
        p_carrier_id: g.carrier.id,
        p_currency: g.currency,
        p_week_start: weekStart,
      })
      .maybeSingle();
    if (err) {
      setError(describeRpcError(err as { message?: string }, 'Could not create the invoice. Try again.'));
      setBusy(false);
      return;
    }
    setBusy(false);
    if (data) setPreview(data as CarrierInvoice);
    load();
  }

  async function markPaid(inv: CarrierInvoice) {
    setBusy(true);
    setError(null);
    const { error: err } = await supabase.rpc('mark_invoice_paid', { p_invoice_id: inv.id });
    if (err) {
      setError(describeRpcError(err as { message?: string }, 'Could not record the payment. Try again.'));
      setBusy(false);
      return;
    }
    setBusy(false);
    setPreview(null);
    load();
  }

  async function voidInvoice(inv: CarrierInvoice) {
    const reason = voidReason.trim();
    if (reason.length < 10 || reason.length > 500) {
      setError('Enter a clear void reason between 10 and 500 characters.');
      return;
    }
    setBusy(true);
    setError(null);
    const { error: err } = await supabase.rpc('void_carrier_invoice', {
      p_invoice_id: inv.id,
      p_reason: reason,
    });
    if (err) {
      setError(describeRpcError(err as { message?: string }, 'Could not void the invoice. Try again.'));
      setBusy(false);
      setConfirmVoid(null);
      return;
    }
    setBusy(false);
    setConfirmVoid(null);
    setVoidReason('');
    load();
  }

  const canEdit = profileRole === 'admin' || profileRole === 'dispatcher';
  const totalOutstanding = invoices
    .filter((i) => i.status !== 'paid' && i.status !== 'void')
    .reduce((s, i) => s + i.total_dispatch_fee, 0);

  return (
    <div className="space-y-5">
      {error && <div className="rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div>}

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <SummaryCard label="Outstanding Fees" value={money(totalOutstanding, 'USD')} icon={DollarSign} tone="text-amber-600 bg-amber-50" />
        <SummaryCard label="Invoices" value={invoices.length} icon={FileText} tone="text-blue-600 bg-blue-50" />
        <SummaryCard label="Awaiting Billing" value={billable.length} icon={TruckIcon} tone="text-slate-600 bg-slate-100" />
      </div>

      <section>
        <h3 className="mb-2 text-sm font-semibold text-gray-900">Completed loads ready to bill</h3>
        <div className="mb-3 flex flex-wrap items-end gap-3">
          <Field label="Invoice week starts (Monday)">
            <input
              type="date"
              value={weekStart}
              onChange={(event) => setWeekStart(event.target.value)}
              required
              className={inputCls}
            />
          </Field>
          <p className="pb-2 text-xs text-gray-500">
            {isValidWeekStart(weekStart)
              ? `Grouping by delivery date: ${weekStart} through ${weekEndDate(weekStart)}.`
              : 'Choose a Monday on or before today for the start of the invoice week.'}
          </p>
        </div>
        <div className="overflow-hidden rounded-xl border border-gray-200 bg-white">
          <table className="w-full text-left text-sm">
            <thead className="bg-gray-50 text-xs uppercase tracking-wide text-gray-500">
              <tr>
                <th className="px-4 py-2.5 font-medium">Carrier</th>
                <th className="px-4 py-2.5 font-medium">Fee %</th>
                <th className="px-4 py-2.5 font-medium">Loads</th>
                <th className="px-4 py-2.5 font-medium">Dispatch Fee Owed</th>
                <th className="px-4 py-2.5 font-medium" />
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {loading && (
                <tr><td colSpan={5} className="px-4 py-8 text-center text-gray-500">Loading…</td></tr>
              )}
              {!loading && billable.length === 0 && (
                <tr><td colSpan={5} className="px-4 py-8 text-center text-gray-500">No completed third-party loads to bill.</td></tr>
              )}
              {billable.map((g) => (
                <tr key={`${g.carrier.id}:${g.currency}`} className="hover:bg-gray-50">
                  <td className="px-4 py-3 font-medium text-gray-900">{g.carrier.name}</td>
                  <td className="px-4 py-3 text-gray-600">{g.carrier.dispatch_fee_percent}%</td>
                  <td className="px-4 py-3 text-gray-600">{g.loads.length}</td>
                  <td className="px-4 py-3 font-medium text-gray-900">{money(g.total, g.currency)}</td>
                  <td className="px-4 py-3 text-right">
                    {canEdit && (
                      <button
                        onClick={() => generate(g)}
                        disabled={busy}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-40"
                      >
                        {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
                        Generate Weekly Invoice
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section>
        <div className="mb-2 flex items-center justify-between">
          <h3 className="text-sm font-semibold text-gray-900">Generated invoices</h3>
          <button
            onClick={() =>
              downloadCsv('carrier-invoices.csv', [
                ['Invoice Number', 'Carrier', 'Currency', 'Total Dispatch Fee', 'Loads', 'Load Numbers', 'Period Start', 'Period End', 'Status', 'Paid At'],
                ...invoices.map((i) => [
                  i.invoice_number,
                  carriers.find((c) => c.id === i.carrier_id)?.name ?? '',
                  i.currency,
                  i.total_dispatch_fee,
                  i.load_count,
                  i.load_numbers,
                  i.period_start ?? '',
                  i.period_end ?? '',
                  i.status,
                  i.paid_at ?? '',
                ]),
              ])
            }
            disabled={invoices.length === 0}
            className="inline-flex items-center gap-1.5 rounded-lg border border-gray-300 px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-40"
          >
            <Download className="h-3.5 w-3.5" /> Export to CSV
          </button>
        </div>
        <div className="overflow-hidden rounded-xl border border-gray-200 bg-white">
          <table className="w-full text-left text-sm">
            <thead className="bg-gray-50 text-xs uppercase tracking-wide text-gray-500">
              <tr>
                <th className="px-4 py-2.5 font-medium">Invoice #</th>
                <th className="px-4 py-2.5 font-medium">Carrier</th>
                <th className="px-4 py-2.5 font-medium">Loads</th>
                <th className="px-4 py-2.5 font-medium">Fee Owed</th>
                <th className="px-4 py-2.5 font-medium">Status</th>
                <th className="px-4 py-2.5 font-medium" />
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {!loading && invoices.length === 0 && (
                <tr><td colSpan={6} className="px-4 py-8 text-center text-gray-500">No invoices generated yet.</td></tr>
              )}
              {invoices.map((inv) => (
                <tr key={inv.id} className="hover:bg-gray-50">
                  <td className="px-4 py-3 font-mono text-xs font-medium text-gray-900">
                    {inv.invoice_number}
                    {inv.period_start && inv.period_end && (
                      <p className="mt-1 font-sans text-[10px] font-normal text-gray-500">
                        {inv.period_start} to {inv.period_end}
                      </p>
                    )}
                  </td>
                  <td className="px-4 py-3 text-gray-600">{carriers.find((c) => c.id === inv.carrier_id)?.name ?? '—'}</td>
                  <td className="px-4 py-3 text-gray-600">{inv.load_count}</td>
                  <td className="px-4 py-3 font-medium text-gray-900">{money(inv.total_dispatch_fee, inv.currency)}</td>
                  <td className="px-4 py-3">
                    <span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-medium capitalize ${statusPill[inv.status]}`}>
                      {inv.status === 'void' ? 'voided' : inv.status}
                    </span>
                    {inv.status === 'void' && inv.void_reason && (
                      <p className="mt-1 max-w-xs text-xs text-gray-500" title={inv.void_reason}>
                        Reason: {inv.void_reason}
                      </p>
                    )}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <div className="flex items-center justify-end gap-1.5">
                      <button
                        onClick={() => setPreview(inv)}
                        className="rounded-lg p-1.5 text-gray-400 hover:bg-gray-100 hover:text-gray-600"
                        title="View / print invoice"
                      >
                        <Printer className="h-4 w-4" />
                      </button>
                      {inv.status !== 'paid' && inv.status !== 'void' && canEdit && (
                        <button
                          onClick={() => markPaid(inv)}
                          disabled={busy}
                          className="rounded-lg p-1.5 text-green-600 hover:bg-green-50"
                          title="Mark as paid"
                        >
                          <CheckCircle2 className="h-4 w-4" />
                        </button>
                      )}
                      {inv.status !== 'paid' && inv.status !== 'void' && canEdit && (
                        <button
                          onClick={() => {
                            setVoidReason('');
                            setConfirmVoid(inv);
                          }}
                          className="rounded-lg p-1.5 text-red-500 hover:bg-red-50"
                          title="Void invoice (correction)"
                        >
                          <Undo2 className="h-4 w-4" />
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {preview && (
        <InvoicePrintView
          invoice={preview}
          carrier={carriers.find((c) => c.id === preview.carrier_id)}
          onClose={() => setPreview(null)}
          onMarkPaid={markPaid}
          onEmail={() => setEmailing(preview)}
          busy={busy}
        />
      )}
      {emailing && (
        <EmailInvoiceModal
          invoiceNumber={emailing.invoice_number}
          to={carriers.find((c) => c.id === emailing.carrier_id)?.contact_email ?? ''}
          currency={emailing.currency}
          lineItems={[
            {
              label: `Dispatch fee — ${emailing.load_count} load${emailing.load_count === 1 ? '' : 's'} (${emailing.load_numbers})`,
              amount: `${emailing.currency === 'CAD' ? 'C' : ''}${emailing.total_dispatch_fee.toFixed(2)}`,
            },
          ]}
          total={`${emailing.currency === 'CAD' ? 'C' : ''}${emailing.total_dispatch_fee.toFixed(2)}`}
          notes={`Loads covered: ${emailing.load_numbers}`}
          onClose={() => setEmailing(null)}
        />
      )}
      {confirmVoid && (
        <Modal open onClose={() => {
          setConfirmVoid(null);
          setVoidReason('');
        }} title="Void invoice">
          <p className="text-sm text-gray-600">
            Void invoice <span className="font-mono font-semibold">{confirmVoid.invoice_number}</span>? Its
            loads return to “POD Uploaded” so they can be billed again. Paid invoices cannot be voided.
          </p>
          <Field label="Reason for voiding (required)">
            <textarea
              value={voidReason}
              onChange={(event) => setVoidReason(event.target.value)}
              className={inputCls}
              rows={3}
              minLength={10}
              maxLength={500}
              required
            />
          </Field>
          <div className="mt-4 flex justify-end gap-2">
            <button onClick={() => {
              setConfirmVoid(null);
              setVoidReason('');
            }} className="rounded-lg border border-gray-300 px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50">
              Cancel
            </button>
            <button onClick={() => voidInvoice(confirmVoid)} disabled={busy || voidReason.trim().length < 10} className="rounded-lg bg-red-600 px-4 py-2 text-sm font-medium text-white hover:bg-red-700 disabled:opacity-50">
              Void Invoice
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}

// ===== Tab 2: Internal fleet driver settlements =====

function DriverSettlementsTab() {
  const [settlements, setSettlements] = useState<DriverSettlement[]>([]);
  const [loads, setLoads] = useState<Load[]>([]);
  const [drivers, setDrivers] = useState<Driver[]>([]);
  const [carriers, setCarriers] = useState<Carrier[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [editAdditions, setEditAdditions] = useState<{ settlement: DriverSettlement; field: 'additions' | 'deductions' } | null>(null);
  const [confirmVoid, setConfirmVoid] = useState<DriverSettlement | null>(null);
  const [voidReason, setVoidReason] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    const [setRes, loadsRes, driversRes, carriersRes] = await Promise.all([
      supabase.from('driver_settlements').select('*').order('created_at', { ascending: false }),
      supabase
        .from('loads')
        .select('*')
        .in('status', ['POD Uploaded', 'Invoiced'])
        .order('load_number'),
      supabase.from('drivers').select('*').order('full_name'),
      supabase.from('carriers').select('*'),
    ]);
    if (setRes.error || loadsRes.error || driversRes.error || carriersRes.error) {
      setError('Could not load settlements. Please refresh.');
      setLoading(false);
      return;
    }
    setSettlements(setRes.data as DriverSettlement[]);
    setLoads(loadsRes.data as Load[]);
    setDrivers(driversRes.data as Driver[]);
    setCarriers(carriersRes.data as Carrier[]);
    setLoading(false);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  // Completed loads for internal fleet drivers, grouped per driver and currency
  const payable = useMemo(() => {
    const byId = Object.fromEntries(drivers.map((d) => [d.id, d]));
    const carriersById = Object.fromEntries(carriers.map((c) => [c.id, c]));
    const groups = new Map<string, { driver: Driver; currency: 'USD' | 'CAD'; loads: Load[]; base: number }>();
    for (const l of loads) {
      const d = l.driver_id ? byId[l.driver_id] : undefined;
      if (!d) continue;
      const carrier = carriersById[d.carrier_id];
      if (carrier?.ownership_type !== 'internal_fleet') continue;
      if (l.status !== 'POD Uploaded') continue;
      const key = `${d.id}:${l.currency}`;
      const g = groups.get(key) ?? { driver: d, currency: l.currency, loads: [], base: 0 };
      g.loads.push(l);
      g.base += driverBasePay(l, d);
      groups.set(key, g);
    }
    return Array.from(groups.values()).sort((a, b) => a.driver.full_name.localeCompare(b.driver.full_name));
  }, [loads, drivers, carriers]);

  async function generate(g: (typeof payable)[number]) {
    setBusy(true);
    setError(null);
    const { error: err } = await supabase
      .rpc('create_driver_settlement', { p_driver_id: g.driver.id, p_currency: g.currency });
    if (err) {
      setError(describeRpcError(err as { message?: string }, 'Could not create the settlement. Try again.'));
      setBusy(false);
      return;
    }
    setBusy(false);
    load();
  }

  async function saveAdjustments(
    s: DriverSettlement,
    field: 'additions' | 'deductions',
    value: number,
    note: string
  ) {
    setBusy(true);
    const { error: err } = await supabase.rpc('update_settlement_adjustments', {
      p_settlement_id: s.id,
      p_field: field,
      p_value: value,
      p_note: note,
    });
    if (err) {
      setError(describeRpcError(err as { message?: string }, 'Could not save the change. Try again.'));
      setBusy(false);
      return;
    }
    setBusy(false);
    setEditAdditions(null);
    load();
  }

  async function markPaid(s: DriverSettlement) {
    setBusy(true);
    const { error: err } = await supabase.rpc('mark_settlement_paid', { p_settlement_id: s.id });
    if (err) {
      setError(describeRpcError(err as { message?: string }, 'Could not record the payment. Try again.'));
      setBusy(false);
      return;
    }
    setBusy(false);
    load();
  }

  async function voidSettlement(s: DriverSettlement) {
    const reason = voidReason.trim();
    if (reason.length < 10 || reason.length > 500) {
      setError('Enter a clear void reason between 10 and 500 characters.');
      return;
    }
    setBusy(true);
    setError(null);
    const { error: err } = await supabase.rpc('void_driver_settlement', {
      p_settlement_id: s.id,
      p_reason: reason,
    });
    if (err) {
      setError(describeRpcError(err as { message?: string }, 'Could not void the settlement. Try again.'));
      setBusy(false);
      setConfirmVoid(null);
      return;
    }
    setBusy(false);
    setConfirmVoid(null);
    setVoidReason('');
    load();
  }

  const totalNet = settlements
    .filter((s) => s.status !== 'paid' && s.status !== 'void')
    .reduce((sum, s) => sum + s.net_pay, 0);

  return (
    <div className="space-y-5">
      {error && <div className="rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div>}

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <SummaryCard label="Unpaid Net Pay" value={money(totalNet, 'USD')} icon={DollarSign} tone="text-amber-600 bg-amber-50" />
        <SummaryCard label="Settlements" value={settlements.length} icon={FileText} tone="text-blue-600 bg-blue-50" />
        <SummaryCard label="Drivers With Completed Loads" value={payable.length} icon={TruckIcon} tone="text-slate-600 bg-slate-100" />
      </div>

      <section>
        <h3 className="mb-2 text-sm font-semibold text-gray-900">Completed loads ready to settle</h3>
        <div className="overflow-hidden rounded-xl border border-gray-200 bg-white">
          <table className="w-full text-left text-sm">
            <thead className="bg-gray-50 text-xs uppercase tracking-wide text-gray-500">
              <tr>
                <th className="px-4 py-2.5 font-medium">Driver</th>
                <th className="px-4 py-2.5 font-medium">Pay Basis</th>
                <th className="px-4 py-2.5 font-medium">Loads</th>
                <th className="px-4 py-2.5 font-medium">Base Pay</th>
                <th className="px-4 py-2.5 font-medium" />
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {loading && (
                <tr><td colSpan={5} className="px-4 py-8 text-center text-gray-500">Loading…</td></tr>
              )}
              {!loading && payable.length === 0 && (
                <tr><td colSpan={5} className="px-4 py-8 text-center text-gray-500">No completed internal fleet loads to settle.</td></tr>
              )}
              {payable.map((g) => (
                <tr key={`${g.driver.id}:${g.currency}`} className="hover:bg-gray-50">
                  <td className="px-4 py-3 font-medium text-gray-900">{g.driver.full_name}</td>
                  <td className="px-4 py-3 text-gray-600">
                    {g.driver.pay_type === 'per_mile' ? `$${g.driver.pay_rate}/mi` : `${g.driver.pay_rate}% gross`}
                  </td>
                  <td className="px-4 py-3 text-gray-600">{g.loads.length}</td>
                  <td className="px-4 py-3 font-medium text-gray-900">{money(g.base, g.currency)}</td>
                  <td className="px-4 py-3 text-right">
                    <button
                      onClick={() => generate(g)}
                      disabled={busy}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-40"
                    >
                      {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
                      Create Settlement
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section>
        <div className="mb-2 flex items-center justify-between">
          <h3 className="text-sm font-semibold text-gray-900">Settlements</h3>
          <button
            onClick={() =>
              downloadCsv('driver-settlements.csv', [
                ['Settlement Number', 'Driver', 'Currency', 'Base Pay', 'Additions', 'Deductions', 'Net Pay', 'Loads', 'Load Numbers', 'Status', 'Paid At'],
                ...settlements.map((s) => [
                  s.settlement_number,
                  drivers.find((d) => d.id === s.driver_id)?.full_name ?? '',
                  s.currency,
                  s.base_pay,
                  s.additions,
                  s.deductions,
                  s.net_pay,
                  s.load_count,
                  s.load_numbers,
                  s.status,
                  s.paid_at ?? '',
                ]),
              ])
            }
            disabled={settlements.length === 0}
            className="inline-flex items-center gap-1.5 rounded-lg border border-gray-300 px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-40"
          >
            <Download className="h-3.5 w-3.5" /> Export to CSV
          </button>
        </div>
        <div className="overflow-hidden rounded-xl border border-gray-200 bg-white">
          <table className="w-full text-left text-sm">
            <thead className="bg-gray-50 text-xs uppercase tracking-wide text-gray-500">
              <tr>
                <th className="px-4 py-2.5 font-medium">Settlement #</th>
                <th className="px-4 py-2.5 font-medium">Driver</th>
                <th className="px-4 py-2.5 font-medium">Base Pay</th>
                <th className="px-4 py-2.5 font-medium">Additions</th>
                <th className="px-4 py-2.5 font-medium">Deductions</th>
                <th className="px-4 py-2.5 font-medium">Net Pay</th>
                <th className="px-4 py-2.5 font-medium">Status</th>
                <th className="px-4 py-2.5 font-medium" />
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {!loading && settlements.length === 0 && (
                <tr><td colSpan={8} className="px-4 py-8 text-center text-gray-500">No settlements created yet.</td></tr>
              )}
              {settlements.map((s) => (
                <tr key={s.id} className="hover:bg-gray-50">
                  <td className="px-4 py-3 font-mono text-xs font-medium text-gray-900">{s.settlement_number}</td>
                  <td className="px-4 py-3 text-gray-600">{drivers.find((d) => d.id === s.driver_id)?.full_name ?? '—'}</td>
                  <td className="px-4 py-3 text-gray-900">{money(s.base_pay, s.currency)}</td>
                  <td className="px-4 py-3">
                    {s.status !== 'paid' && s.status !== 'void' ? (
                      <button
                        onClick={() => setEditAdditions({ settlement: s, field: 'additions' })}
                        className="text-green-700 hover:underline"
                        title="Edit additions"
                      >
                        +{money(s.additions, s.currency)}
                      </button>
                    ) : (
                      <span className="text-gray-900">+{money(s.additions, s.currency)}</span>
                    )}
                    {s.additions_note && <p className="text-xs text-gray-400">{s.additions_note}</p>}
                  </td>
                  <td className="px-4 py-3">
                    {s.status !== 'paid' && s.status !== 'void' ? (
                      <button
                        onClick={() => setEditAdditions({ settlement: s, field: 'deductions' })}
                        className="text-red-700 hover:underline"
                        title="Edit deductions"
                      >
                        −{money(s.deductions, s.currency)}
                      </button>
                    ) : (
                      <span className="text-gray-900">−{money(s.deductions, s.currency)}</span>
                    )}
                    {s.deductions_note && <p className="text-xs text-gray-400">{s.deductions_note}</p>}
                  </td>
                  <td className="px-4 py-3 font-semibold text-gray-900">{money(s.net_pay, s.currency)}</td>
                  <td className="px-4 py-3">
                    <span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-medium capitalize ${statusPill[s.status]}`}>
                      {s.status === 'void' ? 'voided' : s.status}
                    </span>
                    {s.status === 'void' && s.void_reason && (
                      <p className="mt-1 max-w-xs text-xs text-gray-500" title={s.void_reason}>
                        Reason: {s.void_reason}
                      </p>
                    )}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <div className="flex items-center justify-end gap-1.5">
                      {s.status !== 'paid' && s.status !== 'void' && (
                        <button
                          onClick={() => markPaid(s)}
                          disabled={busy}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-green-200 bg-green-50 px-3 py-1.5 text-xs font-medium text-green-700 hover:bg-green-100 disabled:opacity-40"
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" /> Mark Paid
                        </button>
                      )}
                      {s.status !== 'paid' && s.status !== 'void' && (
                        <button
                          onClick={() => {
                            setVoidReason('');
                            setConfirmVoid(s);
                          }}
                          className="rounded-lg p-1.5 text-red-500 hover:bg-red-50"
                          title="Void settlement (correction)"
                        >
                          <Undo2 className="h-4 w-4" />
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {editAdditions && (
        <AdjustmentModal
          settlement={editAdditions.settlement}
          field={editAdditions.field}
          onSave={(v, n) => saveAdjustments(editAdditions.settlement, editAdditions.field, v, n)}
          onClose={() => setEditAdditions(null)}
          busy={busy}
        />
      )}
      {confirmVoid && (
        <Modal open onClose={() => {
          setConfirmVoid(null);
          setVoidReason('');
        }} title="Void settlement">
          <p className="text-sm text-gray-600">
            Void settlement <span className="font-mono font-semibold">{confirmVoid.settlement_number}</span>? Its
            loads return to “POD Uploaded” so they can be settled again. Paid settlements cannot be voided.
          </p>
          <Field label="Reason for voiding (required)">
            <textarea
              value={voidReason}
              onChange={(event) => setVoidReason(event.target.value)}
              className={inputCls}
              rows={3}
              minLength={10}
              maxLength={500}
              required
            />
          </Field>
          <div className="mt-4 flex justify-end gap-2">
            <button onClick={() => {
              setConfirmVoid(null);
              setVoidReason('');
            }} className="rounded-lg border border-gray-300 px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50">
              Cancel
            </button>
            <button onClick={() => voidSettlement(confirmVoid)} disabled={busy || voidReason.trim().length < 10} className="rounded-lg bg-red-600 px-4 py-2 text-sm font-medium text-white hover:bg-red-700 disabled:opacity-50">
              Void Settlement
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}

// ===== Shared pieces =====

function SummaryCard({
  label,
  value,
  icon: Icon,
  tone,
}: {
  label: string;
  value: string | number;
  icon: typeof DollarSign;
  tone: string;
}) {
  return (
    <div className="rounded-xl border border-gray-200 bg-white p-5">
      <div className={`inline-flex rounded-lg p-2 ${tone}`}>
        <Icon className="h-5 w-5" />
      </div>
      <p className="mt-3 text-2xl font-semibold text-gray-900">{value}</p>
      <p className="text-sm text-gray-500">{label}</p>
    </div>
  );
}

function AdjustmentModal({
  settlement,
  field,
  onSave,
  onClose,
  busy,
}: {
  settlement: DriverSettlement;
  field: 'additions' | 'deductions';
  onSave: (value: number, note: string) => void;
  onClose: () => void;
  busy: boolean;
}) {
  const isAdd = field === 'additions';
  const [value, setValue] = useState(String(isAdd ? settlement.additions : settlement.deductions));
  const [note, setNote] = useState(
    (isAdd ? settlement.additions_note : settlement.deductions_note) ?? ''
  );
  const [err, setErr] = useState<string | null>(null);

  return (
    <Modal open onClose={onClose} title={isAdd ? 'Additions (layover / detention)' : 'Deductions (fuel / advances)'}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const n = Number(value);
          if (Number.isNaN(n) || n < 0) {
            setErr('Enter a valid non-negative amount.');
            return;
          }
          onSave(Math.round(n * 100) / 100, note.trim());
        }}
      >
        <div className="space-y-3">
          <Field label={`Amount (${settlement.currency})`}>
            <input
              type="number"
              min={0}
              step="0.01"
              required
              value={value}
              onChange={(e) => setValue(e.target.value)}
              className={inputCls}
            />
          </Field>
          <Field label="Note (e.g. Layover – Toronto, Fuel advance)">
            <input
              type="text"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              className={inputCls}
              placeholder={isAdd ? 'Layover – Toronto' : 'Fuel advance'}
            />
          </Field>
        </div>
        {err && <p className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{err}</p>}
        <div className="mt-4 flex justify-end gap-2">
          <button type="button" onClick={onClose} className="rounded-lg border border-gray-300 px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50">
            Cancel
          </button>
          <button type="submit" disabled={busy} className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-50">
            Save
          </button>
        </div>
      </form>
    </Modal>
  );
}

function InvoicePrintView({
  invoice,
  carrier,
  onClose,
  onMarkPaid,
  onEmail,
  busy,
}: {
  invoice: CarrierInvoice;
  carrier?: Carrier;
  onClose: () => void;
  onMarkPaid: (inv: CarrierInvoice) => void;
  onEmail: () => void;
  busy: boolean;
}) {
  const today = new Date().toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' });

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-gray-900/50 p-4">
      <div className="mx-auto w-full max-w-2xl rounded-xl bg-white shadow-2xl">
        <div className="no-print flex items-center justify-between border-b border-gray-200 px-5 py-4">
          <h2 className="text-base font-semibold text-gray-900">Dispatch Fee Invoice</h2>
          <div className="flex items-center gap-2">
            <button
              onClick={onEmail}
              className="inline-flex items-center gap-1.5 rounded-lg border border-gray-300 px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50"
            >
              <Mail className="h-3.5 w-3.5" /> Send via Email
            </button>
            {invoice.status !== 'paid' && invoice.status !== 'void' && (
              <button
                onClick={() => onMarkPaid(invoice)}
                disabled={busy}
                className="rounded-lg bg-green-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-green-700 disabled:opacity-50"
              >
                Mark as Paid
              </button>
            )}
            <button onClick={onClose} className="rounded-lg border border-gray-300 px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50">
              Close
            </button>
          </div>
        </div>

        <div id="invoice-print-area" className="p-8">
          <div className="flex items-start justify-between">
            <div>
              <h1 className="text-2xl font-bold text-gray-900">Simma Logistics</h1>
              <p className="text-sm text-gray-500">Dispatch Fee Invoice</p>
            </div>
            <div className="text-right text-sm text-gray-600">
              <p className="font-mono font-semibold text-gray-900">{invoice.invoice_number}</p>
              <p>Date: {today}</p>
              {invoice.period_start && invoice.period_end && (
                <p>Week: {invoice.period_start} to {invoice.period_end}</p>
              )}
              {invoice.status === 'paid' && <p className="font-medium text-green-700">PAID</p>}
            </div>
          </div>

          <div className="mt-6 border-t border-gray-200 pt-4">
            <p className="text-xs font-semibold uppercase tracking-wide text-gray-400">Bill To</p>
            <p className="mt-1 font-medium text-gray-900">{carrier?.name ?? '—'}</p>
            {carrier?.mc_number && <p className="text-sm text-gray-600">MC {carrier.mc_number}</p>}
            {carrier?.contact_email && <p className="text-sm text-gray-600">{carrier.contact_email}</p>}
          </div>

          <table className="mt-6 w-full text-left text-sm">
            <thead className="border-b border-gray-200 text-xs uppercase tracking-wide text-gray-500">
              <tr>
                <th className="py-2 font-medium">Description</th>
                <th className="py-2 text-right font-medium">Amount</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              <tr>
                <td className="py-3 text-gray-900">
                  Dispatch fee — {invoice.load_count} load{invoice.load_count === 1 ? '' : 's'} ({invoice.load_numbers})
                </td>
                <td className="py-3 text-right font-medium text-gray-900">
                  {money(invoice.total_dispatch_fee, invoice.currency)}
                </td>
              </tr>
            </tbody>
            <tfoot>
              <tr className="border-t-2 border-gray-300">
                <td className="pt-3 font-semibold text-gray-900">Total Due</td>
                <td className="pt-3 text-right text-lg font-bold text-gray-900">
                  {money(invoice.total_dispatch_fee, invoice.currency)}
                </td>
              </tr>
            </tfoot>
          </table>

          <p className="mt-8 text-xs text-gray-400">
            Payment due upon receipt. Please reference invoice {invoice.invoice_number} with your remittance.
          </p>
        </div>

        <div className="no-print border-t border-gray-200 px-5 py-4">
          <button
            onClick={() => window.print()}
            className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-medium text-white hover:bg-slate-800"
          >
            <Printer className="h-4 w-4" /> Print / Save as PDF
          </button>
        </div>
      </div>
    </div>
  );
}

// ===== Tab 3: Broker payment tracking =====

const PAYMENT_METHODS = ['ACH', 'EFT', 'Check', 'Zelle', 'Wire'] as const;

function PaymentTracking() {
  const [loads, setLoads] = useState<Load[]>([]);
  const [carriers, setCarriers] = useState<Carrier[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [editing, setEditing] = useState<Load | null>(null);
  const [emailBroker, setEmailBroker] = useState<Load | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    const [l, c] = await Promise.all([
      supabase.from('loads').select('*').order('load_number'),
      supabase.from('carriers').select('*').order('name'),
    ]);
    if (l.error || c.error) {
      setError('Could not load payments. Please refresh.');
      setLoading(false);
      return;
    }
    setLoads(l.data as Load[]);
    setCarriers(c.data as Carrier[]);
    setLoading(false);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const carriersById = useMemo(() => Object.fromEntries(carriers.map((c) => [c.id, c])), [carriers]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return loads.filter((l) => {
      if (statusFilter !== 'all' && l.broker_payment_status !== statusFilter) return false;
      if (!q) return true;
      return (
        l.load_number.toLowerCase().includes(q) ||
        (l.broker_name ?? '').toLowerCase().includes(q) ||
        (l.reference_number ?? '').toLowerCase().includes(q)
      );
    });
  }, [loads, search, statusFilter]);

  const counts = useMemo(() => {
    const c = { Unpaid: 0, Factored: 0, Paid: 0 };
    for (const l of loads) c[l.broker_payment_status] += 1;
    return c;
  }, [loads]);

  const outstanding = loads
    .filter((l) => l.broker_payment_status !== 'Paid')
    .reduce((s, l) => s + l.gross_rate, 0);

  return (
    <div className="space-y-5">
      {error && <div className="rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div>}

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-4">
        <SummaryCard label="Unpaid" value={counts.Unpaid} icon={DollarSign} tone="text-amber-600 bg-amber-50" />
        <SummaryCard label="Factored" value={counts.Factored} icon={FileText} tone="text-blue-600 bg-blue-50" />
        <SummaryCard label="Paid" value={counts.Paid} icon={CheckCircle2} tone="text-green-600 bg-green-50" />
        <SummaryCard label="Outstanding Gross" value={money(outstanding, 'USD')} icon={DollarSign} tone="text-slate-600 bg-slate-100" />
      </div>

      <div className="flex flex-col gap-2 sm:flex-row">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search load number, broker, reference…"
            className="w-full rounded-lg border border-gray-300 py-2 pl-9 pr-3 text-sm text-gray-900 placeholder-gray-400 focus:border-slate-800 focus:outline-none focus:ring-2 focus:ring-slate-800/20"
          />
        </div>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="rounded-lg border border-gray-300 px-3 py-2 text-sm text-gray-700 focus:border-slate-800 focus:outline-none"
        >
          <option value="all">All payment statuses</option>
          <option>Unpaid</option>
          <option>Factored</option>
          <option>Paid</option>
        </select>
        <button
          onClick={() =>
            downloadCsv('broker-payments.csv', [
              ['Load Number', 'Broker', 'Carrier', 'Gross', 'Currency', 'Payment Status', 'Payment Date', 'Method', 'Reference #'],
              ...filtered.map((l) => [
                l.load_number,
                l.broker_name ?? '',
                carriersById[l.carrier_id]?.name ?? '',
                l.gross_rate,
                l.currency,
                l.broker_payment_status,
                l.payment_date ?? '',
                l.payment_method ?? '',
                l.reference_number ?? '',
              ]),
            ])
          }
          disabled={filtered.length === 0}
          className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-gray-300 px-3 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-40"
        >
          <Download className="h-4 w-4" /> Export to CSV
        </button>
      </div>

      <div className="overflow-hidden rounded-xl border border-gray-200 bg-white">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[960px] text-left text-sm">
            <thead className="bg-gray-50 text-xs uppercase tracking-wide text-gray-500">
              <tr>
                <th className="px-4 py-2.5 font-medium">Load #</th>
                <th className="px-4 py-2.5 font-medium">Broker</th>
                <th className="px-4 py-2.5 font-medium">Carrier</th>
                <th className="px-4 py-2.5 font-medium">Gross</th>
                <th className="px-4 py-2.5 font-medium">Status</th>
                <th className="px-4 py-2.5 font-medium">Paid On</th>
                <th className="px-4 py-2.5 font-medium">Method</th>
                <th className="px-4 py-2.5 font-medium">Reference #</th>
                <th className="px-4 py-2.5 font-medium" />
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {loading && (
                <tr><td colSpan={9} className="px-4 py-8 text-center text-gray-500">Loading…</td></tr>
              )}
              {!loading && filtered.length === 0 && (
                <tr><td colSpan={9} className="px-4 py-8 text-center text-gray-500">No loads match.</td></tr>
              )}
              {filtered.map((l) => (
                <tr key={l.id} className="hover:bg-gray-50">
                  <td className="px-4 py-3 font-medium text-gray-900">{l.load_number}</td>
                  <td className="px-4 py-3 text-gray-600">{l.broker_name ?? '—'}</td>
                  <td className="px-4 py-3 text-gray-600">{carriersById[l.carrier_id]?.name ?? '—'}</td>
                  <td className="px-4 py-3 font-medium text-gray-900">{formatMoney(l.gross_rate, l.currency)}</td>
                  <td className="px-4 py-3">
                    <span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-medium ${
                      l.broker_payment_status === 'Paid' ? 'bg-green-50 text-green-700'
                      : l.broker_payment_status === 'Factored' ? 'bg-blue-50 text-blue-700'
                      : 'bg-gray-100 text-gray-600'
                    }`}>
                      {l.broker_payment_status}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-gray-600">{l.payment_date ?? '—'}</td>
                  <td className="px-4 py-3 text-gray-600">{l.payment_method ?? '—'}</td>
                  <td className="px-4 py-3 font-mono text-xs text-gray-600">{l.reference_number ?? '—'}</td>
                  <td className="px-4 py-3 text-right">
                    <div className="flex items-center justify-end gap-1.5">
                      <button
                        onClick={() => setEmailBroker(l)}
                        className="rounded-lg p-1.5 text-gray-400 hover:bg-gray-100 hover:text-gray-600"
                        title="Email broker invoice"
                      >
                        <Mail className="h-4 w-4" />
                      </button>
                      <button
                        onClick={() => setEditing(l)}
                        className="rounded-lg border border-gray-300 px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50"
                      >
                        Record Payment
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {editing && (
        <PaymentModal
          load={editing}
          busy={busy}
          onClose={() => setEditing(null)}
          onSave={async (vals) => {
            setBusy(true);
            const { error: err } = await supabase.from('loads').update(vals).eq('id', editing.id);
            setBusy(false);
            if (err) {
              setError('Could not save the payment. Try again.');
              return;
            }
            setEditing(null);
            load();
          }}
        />
      )}

      {emailBroker && (
        <EmailInvoiceModal
          invoiceNumber={`${emailBroker.load_number} / ${emailBroker.broker_name ?? 'Broker'}`}
          to={emailBroker.broker_contact_email ?? ''}
          currency={emailBroker.currency}
          lineItems={[
            {
              label: `Freight charges — load ${emailBroker.load_number} (${emailBroker.corridor}, ${emailBroker.loaded_miles} mi)`,
              amount: formatMoney(emailBroker.gross_rate, emailBroker.currency),
            },
          ]}
          total={formatMoney(emailBroker.gross_rate, emailBroker.currency)}
          notes={
            emailBroker.reference_number
              ? `Payment reference: ${emailBroker.reference_number}`
              : undefined
          }
          onClose={() => setEmailBroker(null)}
        />
      )}
    </div>
  );
}

function PaymentModal({
  load,
  onSave,
  onClose,
  busy,
}: {
  load: Load;
  onSave: (vals: Partial<Load>) => void;
  onClose: () => void;
  busy: boolean;
}) {
  const [status, setStatus] = useState(load.broker_payment_status);
  const [paymentDate, setPaymentDate] = useState(load.payment_date ?? '');
  const [method, setMethod] = useState<string>(load.payment_method ?? '');
  const [reference, setReference] = useState(load.reference_number ?? '');

  return (
    <Modal open onClose={onClose} title={`Record Payment — ${load.load_number}`}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          onSave({
            broker_payment_status: status,
            payment_date: paymentDate || null,
            payment_method: (method || null) as Load['payment_method'],
            reference_number: reference.trim() || null,
          });
        }}
      >
        <div className="space-y-3">
          <Field label="Payment status">
            <select value={status} onChange={(e) => setStatus(e.target.value as Load['broker_payment_status'])} className={inputCls}>
              <option>Unpaid</option>
              <option>Factored</option>
              <option>Paid</option>
            </select>
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Payment date">
              <input type="date" value={paymentDate} onChange={(e) => setPaymentDate(e.target.value)} className={inputCls} />
            </Field>
            <Field label="Payment method">
              <select value={method} onChange={(e) => setMethod(e.target.value)} className={inputCls}>
                <option value="">—</option>
                {PAYMENT_METHODS.map((m) => <option key={m}>{m}</option>)}
              </select>
            </Field>
          </div>
          <Field label="Reference number">
            <input
              type="text"
              value={reference}
              onChange={(e) => setReference(e.target.value)}
              className={inputCls}
              placeholder="Transaction / check number"
            />
          </Field>
        </div>
        <div className="mt-4 flex justify-end gap-2">
          <button type="button" onClick={onClose} className="rounded-lg border border-gray-300 px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50">
            Cancel
          </button>
          <button type="submit" disabled={busy} className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-50">
            Save
          </button>
        </div>
      </form>
    </Modal>
  );
}
