import { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, Download, FileText, Loader2, Mail, ShieldCheck, Upload } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/lib/auth';
import { Field, inputCls } from '@/components/ui';
import { buildBillingPacket, type BillingPacketExpense } from '@/lib/billingPacket';
import { getStorageObjectPath } from '@/lib/storageDocuments';
import type {
  BorderIncident,
  Carrier,
  CarrierComplianceDocument,
  CarrierComplianceDocumentType,
  ClearanceStatus,
  Load,
  LoadClearance,
  LoadDocument,
} from '@/lib/types';

type CarrierReadiness = {
  approved: boolean;
  blockers: string[];
  override_reason: string | null;
  approved_at: string | null;
};

interface Communication {
  id: string;
  load_id: string;
  recipient: string;
  subject: string;
  body: string;
  communication_type: string;
  status: 'drafted' | 'sending' | 'sent' | 'failed';
  error_message: string | null;
  attempts: number;
  billing_packet_id: string | null;
  created_at: string;
}

interface CarrierInvoiceSummary {
  id: string;
  carrier_id: string;
  invoice_number: string;
  currency: 'USD' | 'CAD';
  load_numbers: string;
  status: string;
}

interface LoadPacket {
  id: string;
  load_id: string;
  carrier_id: string;
  carrier_invoice_id: string | null;
  packet_path: string;
  recipient: string | null;
  created_at: string;
}

interface LoadExpenseRow extends Omit<BillingPacketExpense, 'currency'> {
  id: string;
  load_id: string;
}

const CARRIER_DOC_TYPES: CarrierComplianceDocumentType[] = [
  'Dispatch Agreement',
  'Limited POA',
  'US Authority',
  'Canadian Authority',
  'Insurance Certificate',
  'Other',
];

const CLEARANCE_TYPES = [
  { value: 'customs_entry', label: 'Customs entry' },
  { value: 'emanifest', label: 'ACE / ACI eManifest' },
] as const;

const templates = {
  shipper: {
    label: 'At shipper',
    subject: 'Pickup documents required — {{load}}',
    body: 'Send clear photos of the signed BOL, Commercial Invoice, and PARS/PAPS barcode sticker on the page. Do not depart until dispatch confirms receipt.',
  },
  pre_border: {
    label: 'Pre-border staging',
    subject: 'Pre-border staging — {{load}}',
    body: 'Stop at {{truck_stop}} about 30–60 miles before the border. Stay parked. Do not approach or cross until dispatch sends CLEARED TO CROSS.',
  },
  cleared: {
    label: 'Cleared to cross',
    subject: 'CLEARED TO CROSS — {{load}}',
    body: 'Customs entry and eManifest are accepted. You are cleared to proceed to {{port}}. Text dispatch once you clear the booth.',
  },
  secondary: {
    label: 'Secondary inspection',
    subject: 'Border inspection / delay — {{load}}',
    body: 'The driver entered secondary inspection at {{time}} at {{port}}. Please confirm the agreed border detention terms and inspection-fee responsibility.',
  },
  customs_broker: {
    label: 'Customs broker documents',
    subject: 'Customs documents — {{load}}',
    body: 'Please find the verified BOL, Commercial Invoice, and PARS/PAPS barcode photo for load {{load}}. Confirm the designated customs entry and port of entry.\n\nPort of entry: {{port}}\nETA: [enter verified ETA]\nDriver name/citizenship (only if required): [enter]\nTruck/trailer plates: [enter]\nPARS/PAPS number: [enter verified barcode number]',
  },
};

function borderDelayEstimate(load: Load, incident: BorderIncident): string {
  const endTime = incident.ended_at ? new Date(incident.ended_at).getTime() : Date.now();
  const elapsedMinutes = Math.max(
    0,
    Math.floor((endTime - new Date(incident.started_at).getTime()) / 60000)
  );
  const billableMinutes = Math.max(0, elapsedMinutes - load.border_delay_after_minutes);
  const amount = load.border_delay_type === 'flat'
    ? (billableMinutes > 0 ? load.border_delay_rate : 0)
    : billableMinutes / 60 * load.border_delay_rate;
  const hours = Math.floor(elapsedMinutes / 60);
  const minutes = elapsedMinutes % 60;
  const currencyPrefix = load.currency === 'CAD' ? 'C' : '';
  return `${hours}h ${minutes}m elapsed; estimated ${currencyPrefix}$${amount.toFixed(2)} after the ${load.border_delay_after_minutes}-minute trigger`;
}

export default function CrossBorderPage() {
  const { profile } = useAuth();
  const [carriers, setCarriers] = useState<Carrier[]>([]);
  const [carrierDocs, setCarrierDocs] = useState<CarrierComplianceDocument[]>([]);
  const [loads, setLoads] = useState<Load[]>([]);
  const [documents, setDocuments] = useState<LoadDocument[]>([]);
  const [clearances, setClearances] = useState<LoadClearance[]>([]);
  const [incidents, setIncidents] = useState<BorderIncident[]>([]);
  const [communications, setCommunications] = useState<Communication[]>([]);
  const [expenses, setExpenses] = useState<LoadExpenseRow[]>([]);
  const [packets, setPackets] = useState<LoadPacket[]>([]);
  const [invoices, setInvoices] = useState<CarrierInvoiceSummary[]>([]);
  const [selectedCarrierId, setSelectedCarrierId] = useState('');
  const [selectedLoadId, setSelectedLoadId] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    const [carrierResult, carrierDocsResult, loadsResult, docsResult, clearancesResult, incidentsResult, commsResult, expensesResult, packetsResult, invoicesResult] =
      await Promise.all([
        supabase.from('carriers').select('*').order('name'),
        supabase.from('carrier_compliance_documents').select('*').order('uploaded_at', { ascending: false }),
        supabase.from('loads').select('*').in('corridor', ['CA -> US', 'US -> CA']).order('created_at', { ascending: false }),
        supabase.from('documents').select('*').order('uploaded_at', { ascending: false }),
        supabase.from('load_clearances').select('*'),
        supabase.from('border_incidents').select('*').order('started_at', { ascending: false }),
        supabase.from('load_communications').select('*').order('created_at', { ascending: false }),
        supabase.from('load_expenses').select('id,load_id,expense_type,amount,receipt_path,approved_for_billing'),
        supabase.from('load_billing_packets').select('*').order('created_at', { ascending: false }),
        supabase.from('carrier_invoices').select('id,carrier_id,invoice_number,currency,load_numbers,status').order('created_at', { ascending: false }),
      ]);

    if (
      carrierResult.error || carrierDocsResult.error || loadsResult.error || docsResult.error ||
      clearancesResult.error || incidentsResult.error || commsResult.error ||
      expensesResult.error || packetsResult.error || invoicesResult.error
    ) {
      setError(
        carrierResult.error?.message || carrierDocsResult.error?.message ||
        loadsResult.error?.message || docsResult.error?.message ||
        clearancesResult.error?.message || incidentsResult.error?.message ||
        commsResult.error?.message || expensesResult.error?.message ||
        packetsResult.error?.message || invoicesResult.error?.message ||
        'Could not load cross-border operations.'
      );
      setLoading(false);
      return;
    }

    const nextCarriers = (carrierResult.data as Carrier[]) ?? [];
    const nextLoads = (loadsResult.data as Load[]) ?? [];
    setCarriers(nextCarriers);
    setCarrierDocs((carrierDocsResult.data as CarrierComplianceDocument[]) ?? []);
    setLoads(nextLoads);
    setDocuments((docsResult.data as LoadDocument[]) ?? []);
    setClearances((clearancesResult.data as LoadClearance[]) ?? []);
    setIncidents((incidentsResult.data as BorderIncident[]) ?? []);
    setCommunications((commsResult.data as Communication[]) ?? []);
    setExpenses((expensesResult.data as LoadExpenseRow[]) ?? []);
    setPackets((packetsResult.data as LoadPacket[]) ?? []);
    setInvoices((invoicesResult.data as CarrierInvoiceSummary[]) ?? []);
    setSelectedCarrierId((current) =>
      nextCarriers.some((carrier) => carrier.id === current) ? current : nextCarriers[0]?.id ?? ''
    );
    setSelectedLoadId((current) =>
      nextLoads.some((load) => load.id === current) ? current : nextLoads[0]?.id ?? ''
    );
    setLoading(false);
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  if (profile?.role === 'driver') {
    return <p className="rounded-xl bg-amber-50 p-4 text-sm text-amber-800">This page is available to dispatch and admin staff.</p>;
  }

  return (
    <div className="space-y-5">
      <header>
        <h2 className="text-xl font-semibold text-gray-900">Cross-Border Operations</h2>
        <p className="mt-1 text-sm text-gray-500">
          Carrier packet readiness, verified border clearance, incident tracking, and document delivery.
        </p>
      </header>
      {error && <div className="rounded-lg bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div>}
      {loading ? (
        <div className="rounded-xl border border-gray-200 bg-white p-8 text-center text-sm text-gray-500">Loading cross-border data…</div>
      ) : (
        <div className="grid gap-5 xl:grid-cols-2">
          <CarrierPacketPanel
            carriers={carriers}
            documents={carrierDocs}
            selectedCarrierId={selectedCarrierId}
            onSelectCarrier={setSelectedCarrierId}
            onChanged={loadData}
          />
          <BorderLoadPanel
            carriers={carriers}
            loads={loads}
            documents={documents}
            clearances={clearances}
            incidents={incidents}
            communications={communications}
            expenses={expenses}
            packets={packets}
            invoices={invoices}
            selectedLoadId={selectedLoadId}
            onSelectLoad={setSelectedLoadId}
            onChanged={loadData}
          />
        </div>
      )}
    </div>
  );
}

function CarrierPacketPanel({
  carriers,
  documents,
  selectedCarrierId,
  onSelectCarrier,
  onChanged,
}: {
  carriers: Carrier[];
  documents: CarrierComplianceDocument[];
  selectedCarrierId: string;
  onSelectCarrier: (id: string) => void;
  onChanged: () => void;
}) {
  const { profile } = useAuth();
  const [readiness, setReadiness] = useState<CarrierReadiness | null>(null);
  const [docType, setDocType] = useState<CarrierComplianceDocumentType>('Dispatch Agreement');
  const [effectiveOn, setEffectiveOn] = useState('');
  const [expiresOn, setExpiresOn] = useState('');
  const [overrideReason, setOverrideReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const carrierDocuments = useMemo(
    () => documents.filter((document) => document.carrier_id === selectedCarrierId),
    [documents, selectedCarrierId]
  );

  const refreshReadiness = useCallback(async () => {
    if (!selectedCarrierId) {
      setReadiness(null);
      return;
    }
    const { data, error: resultError } = await supabase.rpc(
      'get_carrier_cross_border_status',
      { p_carrier_id: selectedCarrierId }
    );
    if (resultError) {
      setError(resultError.message);
      setReadiness(null);
      return;
    }
    const result = Array.isArray(data) ? data[0] : data;
    setReadiness(result ? {
      approved: Boolean(result.approved),
      blockers: (result.blockers as string[] | null) ?? [],
      override_reason: result.override_reason ?? null,
      approved_at: result.approved_at ?? null,
    } : null);
  }, [selectedCarrierId]);

  useEffect(() => {
    setError(null);
    setNotice(null);
    refreshReadiness();
  }, [refreshReadiness]);

  async function uploadCarrierDocument(file: File) {
    if (!selectedCarrierId) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    const extension = file.name.split('.').pop()?.toLowerCase() || 'bin';
    const path = `${selectedCarrierId}/${docType.replace(/[^a-z0-9]+/gi, '_')}_${Date.now()}.${extension}`;
    const { error: uploadError } = await supabase.storage
      .from('carrier-compliance-documents')
      .upload(path, file, { upsert: false });
    if (uploadError) {
      setError(uploadError.message);
      setBusy(false);
      return;
    }
    const { error: insertError } = await supabase.from('carrier_compliance_documents').insert({
      carrier_id: selectedCarrierId,
      document_type: docType,
      file_path: path,
      effective_on: effectiveOn || null,
      expires_on: expiresOn || null,
      verified: false,
    });
    if (insertError) {
      const { error: cleanupError } = await supabase.storage
        .from('carrier-compliance-documents')
        .remove([path]);
      setError(cleanupError
        ? `${insertError.message}; uploaded file cleanup failed: ${cleanupError.message}`
        : insertError.message);
      setBusy(false);
      return;
    }
    setNotice(`${docType} uploaded and queued for verification.`);
    setBusy(false);
    await onChanged();
    await refreshReadiness();
  }

  async function verifyDocument(document: CarrierComplianceDocument, verified: boolean) {
    setBusy(true);
    setError(null);
    const { error: rpcError } = await supabase.rpc('verify_carrier_compliance_document', {
      p_document_id: document.id,
      p_verified: verified,
    });
    if (rpcError) setError(rpcError.message);
    else {
      setNotice(verified ? 'Carrier document verified.' : 'Carrier document verification removed.');
      await onChanged();
      await refreshReadiness();
    }
    setBusy(false);
  }

  async function openDocument(filePath: string) {
    const { data, error: linkError } = await supabase.storage
      .from('carrier-compliance-documents')
      .createSignedUrl(filePath, 300);
    if (linkError || !data) {
      setError(linkError?.message || 'Could not open this document.');
      return;
    }
    window.open(data.signedUrl, '_blank', 'noopener,noreferrer');
  }

  async function approveReadiness() {
    if (!selectedCarrierId) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    const reason = readiness?.blockers.length ? overrideReason.trim() : '';
    const { error: rpcError } = await supabase.rpc('set_carrier_cross_border_ready', {
      p_carrier_id: selectedCarrierId,
      p_override_reason: reason || null,
    });
    if (rpcError) setError(rpcError.message);
    else {
      setNotice(reason ? 'Readiness exception recorded and audited.' : 'Carrier approved for cross-border dispatch.');
      setOverrideReason('');
      await onChanged();
      await refreshReadiness();
    }
    setBusy(false);
  }

  const carrier = carriers.find((candidate) => candidate.id === selectedCarrierId);

  return (
    <section className="space-y-4 rounded-xl border border-gray-200 bg-white p-4">
      <div>
        <h3 className="font-semibold text-gray-900">1. Carrier readiness packet</h3>
        <p className="mt-1 text-xs text-gray-500">
          Edit identifiers in Fleet &amp; Carriers. Each uploaded record must be verified before it counts.
        </p>
      </div>
      <Field label="Carrier">
        <select value={selectedCarrierId} onChange={(e) => onSelectCarrier(e.target.value)} className={inputCls}>
          {carriers.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select>
      </Field>
      {carrier && (
        <div className="rounded-lg bg-gray-50 p-3 text-xs text-gray-700">
          <p>Home: {carrier.home_country ?? 'not set'} {carrier.province_code ? `· ${carrier.province_code}` : ''}</p>
          <p className="mt-1">MC/DOT: {carrier.mc_number ?? 'missing'} / {carrier.dot_number ?? 'missing'} · SCAC: {carrier.scac_code ?? 'missing'} · Canadian code: {carrier.canadian_carrier_code ?? 'missing'}</p>
          <p className="mt-1">eManifest filer: {carrier.manifest_filing_party ?? 'not selected'} · Contact: {carrier.manifest_contact_email ?? 'missing'}</p>
          {carrier.barcode_process && <p className="mt-1">Barcode process: {carrier.barcode_process}</p>}
        </div>
      )}

      <div className={`rounded-lg p-3 text-sm ${readiness?.approved ? 'bg-green-50 text-green-800' : 'bg-amber-50 text-amber-900'}`}>
        <p className="flex items-center gap-2 font-semibold">
          {readiness?.approved ? <ShieldCheck className="h-4 w-4" /> : <AlertTriangle className="h-4 w-4" />}
          {readiness?.approved ? 'Approved for cross-border dispatch' : 'Not approved for cross-border dispatch'}
        </p>
        {readiness?.blockers.length ? (
          <ul className="mt-2 list-inside list-disc text-xs">
            {readiness.blockers.map((blocker) => <li key={blocker}>{blocker}</li>)}
          </ul>
        ) : null}
        {readiness?.override_reason && <p className="mt-2 text-xs">Exception: {readiness.override_reason}</p>}
      </div>

      <div className="grid gap-2 sm:grid-cols-2">
        <Field label="Document type">
          <select value={docType} onChange={(e) => setDocType(e.target.value as CarrierComplianceDocumentType)} className={inputCls}>
            {CARRIER_DOC_TYPES.map((type) => <option key={type}>{type}</option>)}
          </select>
        </Field>
        <Field label="Upload document (PDF, JPG, PNG)">
          <input
            type="file"
            accept="application/pdf,image/jpeg,image/png"
            disabled={!selectedCarrierId || busy}
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (!file) return;
              if (file.size > 50 * 1024 * 1024) {
                setError('Carrier documents must be 50 MB or smaller.');
                return;
              }
              uploadCarrierDocument(file);
            }}
            className={`${inputCls} file:mr-2 file:border-0 file:bg-white file:text-xs`}
          />
        </Field>
        <Field label="Effective date">
          <input type="date" value={effectiveOn} onChange={(e) => setEffectiveOn(e.target.value)} className={inputCls} />
        </Field>
        <Field label="Expiry / review date">
          <input type="date" value={expiresOn} onChange={(e) => setExpiresOn(e.target.value)} className={inputCls} />
        </Field>
      </div>

      <div className="space-y-2">
        {carrierDocuments.length === 0 && <p className="text-sm text-gray-500">No carrier packet documents uploaded.</p>}
        {carrierDocuments.map((document) => (
          <div key={document.id} className="flex flex-wrap items-center gap-2 rounded-lg border border-gray-200 p-2.5">
            <FileText className="h-4 w-4 shrink-0 text-gray-400" />
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium text-gray-800">{document.document_type}</p>
              <p className="text-xs text-gray-500">
                {document.expires_on ? `Expires ${document.expires_on}` : 'No expiry recorded'}
                {' · '}{document.verified ? 'Verified' : 'Needs verification'}
              </p>
            </div>
            <button onClick={() => openDocument(document.file_path)} className="text-xs font-medium text-blue-700 hover:underline">View</button>
            <button
              onClick={() => verifyDocument(document, !document.verified)}
              disabled={busy}
              className="rounded-md border border-gray-300 px-2 py-1 text-xs font-medium text-gray-700 disabled:opacity-50"
            >
              {document.verified ? 'Unverify' : 'Verify'}
            </button>
          </div>
        ))}
      </div>
      {profile?.role === 'admin' && readiness?.blockers.length ? (
        <Field label="Admin exception reason (legal authority/insurance gaps cannot be overridden)">
          <textarea value={overrideReason} onChange={(e) => setOverrideReason(e.target.value)} className={inputCls} rows={2} maxLength={1000} />
        </Field>
      ) : null}
      <button
        onClick={approveReadiness}
        disabled={busy || !selectedCarrierId || Boolean(readiness?.blockers.length && (profile?.role !== 'admin' || overrideReason.trim().length < 10))}
        className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-3 py-2 text-sm font-medium text-white disabled:opacity-50"
      >
        {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
        {readiness?.blockers.length ? 'Approve with audited exception' : 'Approve carrier'}
      </button>
      {notice && <p className="text-sm text-green-700">{notice}</p>}
      {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700">{error}</p>}
    </section>
  );
}

function BorderLoadPanel({
  carriers,
  loads,
  documents,
  clearances,
  incidents,
  communications,
  expenses,
  packets,
  invoices,
  selectedLoadId,
  onSelectLoad,
  onChanged,
}: {
  carriers: Carrier[];
  loads: Load[];
  documents: LoadDocument[];
  clearances: LoadClearance[];
  incidents: BorderIncident[];
  communications: Communication[];
  expenses: LoadExpenseRow[];
  packets: LoadPacket[];
  invoices: CarrierInvoiceSummary[];
  selectedLoadId: string;
  onSelectLoad: (id: string) => void;
  onChanged: () => void;
}) {
  const { profile } = useAuth();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [clearanceDrafts, setClearanceDrafts] = useState<Record<string, {
    status: ClearanceStatus;
    reference: string;
    notes: string;
    evidenceId: string;
  }>>({});
  const [incidentType, setIncidentType] = useState<BorderIncident['incident_type']>('secondary_inspection');
  const [incidentDescription, setIncidentDescription] = useState('');
  const [templateKey, setTemplateKey] = useState<keyof typeof templates>('shipper');
  const [recipient, setRecipient] = useState('');
  const [subject, setSubject] = useState('');
  const [messageBody, setMessageBody] = useState('');
  const [truckStop, setTruckStop] = useState('');
  const [billingInvoiceId, setBillingInvoiceId] = useState('');
  const [billingRecipient, setBillingRecipient] = useState('');
  const [packetRecipientAuthorized, setPacketRecipientAuthorized] = useState(false);
  const [crossingOverrideReason, setCrossingOverrideReason] = useState('');

  const load = loads.find((item) => item.id === selectedLoadId);
  const loadDocs = useMemo(
    () => documents.filter((document) => document.load_id === selectedLoadId),
    [documents, selectedLoadId]
  );
  const loadClearances = useMemo(
    () => clearances.filter((clearance) => clearance.load_id === selectedLoadId),
    [clearances, selectedLoadId]
  );
  const clearanceGateReady = ['customs_entry', 'emanifest'].every((type) =>
    loadClearances.some((clearance) => clearance.clearance_type === type && clearance.status === 'accepted')
  );
  const loadIncidents = useMemo(
    () => incidents.filter((incident) => incident.load_id === selectedLoadId),
    [incidents, selectedLoadId]
  );
  const loadComms = useMemo(
    () => communications.filter((communication) => communication.load_id === selectedLoadId),
    [communications, selectedLoadId]
  );
  const loadExpenses = useMemo(
    () => expenses.filter((expense) => expense.load_id === selectedLoadId),
    [expenses, selectedLoadId]
  );
  const loadPackets = useMemo(
    () => packets.filter((packet) => packet.load_id === selectedLoadId),
    [packets, selectedLoadId]
  );
  const invoiceCandidates = useMemo(
    () => load
      ? invoices.filter((invoice) =>
          invoice.carrier_id === load.carrier_id &&
          invoice.load_numbers.split(',').map((number) => number.trim()).includes(load.load_number)
        )
      : [],
    [invoices, load]
  );

  useEffect(() => {
    if (!load) return;
    setRecipient(load.customs_broker_email || load.broker_contact_email || '');
    const carrier = carriers.find((candidate) => candidate.id === load.carrier_id);
    setBillingRecipient(carrier?.contact_email ?? '');
    setBillingInvoiceId('');
    setPacketRecipientAuthorized(false);
    setTruckStop('');
  }, [load, carriers]);

  useEffect(() => {
    setClearanceDrafts((current) => {
      const next = { ...current };
      for (const { value } of CLEARANCE_TYPES) {
        const row = loadClearances.find((clearance) => clearance.clearance_type === value);
        next[value] = {
          status: row?.status ?? 'not_started',
          reference: row?.reference_number ?? '',
          notes: row?.notes ?? '',
          evidenceId: row?.evidence_document_id ?? '',
        };
      }
      return next;
    });
  }, [load?.id, loadClearances]);

  useEffect(() => {
    const currentTemplate = templates[templateKey];
    setSubject(currentTemplate.subject.replace(/\{\{load\}\}/g, load?.load_number ?? ''));
    setMessageBody(
      currentTemplate.body
        .replace(/\{\{load\}\}/g, load?.load_number ?? '')
        .replace(/\{\{port\}\}/g, load?.port_of_entry ?? '[Port of Entry]')
        .replace(/\{\{barcode\}\}/g, load?.pars_paps_number ?? '[PARS/PAPS number]')
        .replace(/\{\{truck_stop\}\}/g, truckStop || '[Truck Stop Name]')
        .replace(/\{\{time\}\}/g, new Date().toLocaleString())
    );
  }, [templateKey, load?.id, load?.load_number, load?.port_of_entry, load?.pars_paps_number, truckStop]);

  async function uploadLoadDocument(file: File) {
    if (!load) return;
    setBusy(true);
    setError(null);
    const extension = file.name.split('.').pop()?.toLowerCase() || 'bin';
    const docType: LoadDocument['doc_type'] = 'Rate Confirmation';
    const path = `${load.id}/Rate_Confirmation_${Date.now()}.${extension}`;
    const { error: uploadError } = await supabase.storage.from('load-documents').upload(path, file);
    if (uploadError) {
      setError(uploadError.message);
      setBusy(false);
      return;
    }
    const { error: insertError } = await supabase.from('documents').insert({
      load_id: load.id,
      doc_type: docType,
      file_url: path,
      verified: false,
    });
    if (insertError) {
      const { error: cleanupError } = await supabase.storage.from('load-documents').remove([path]);
      setError(cleanupError ? `${insertError.message}; cleanup failed: ${cleanupError.message}` : insertError.message);
      setBusy(false);
      return;
    }
    setNotice('Rate confirmation uploaded; dispatch verification is required.');
    setBusy(false);
    await onChanged();
  }

  async function verifyLoadDocument(document: LoadDocument, verified: boolean) {
    if (verified && !getStorageObjectPath(document.file_url)) {
      setError('Upload the document to private load storage before verifying it.');
      return;
    }
    setBusy(true);
    setError(null);
    const { error: rpcError } = await supabase.rpc('verify_load_document', {
      p_document_id: document.id,
      p_verified: verified,
    });
    if (rpcError) setError(rpcError.message);
    else {
      setNotice(verified ? `${document.doc_type} verified.` : `${document.doc_type} verification removed.`);
      await onChanged();
    }
    setBusy(false);
  }

  async function saveClearance(type: typeof CLEARANCE_TYPES[number]['value']) {
    if (!load) return;
    const draft = clearanceDrafts[type];
    if (!draft) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    const { error: rpcError } = await supabase.rpc('update_load_clearance', {
      p_load_id: load.id,
      p_clearance_type: type,
      p_status: draft.status,
      p_reference_number: draft.reference || null,
      p_notes: draft.notes || null,
      p_evidence_document_id: draft.evidenceId || null,
    });
    if (rpcError) setError(rpcError.message);
    else {
      setNotice(`${type === 'emanifest' ? 'eManifest' : 'Customs entry'} status saved.`);
      await onChanged();
    }
    setBusy(false);
  }

  async function overrideCrossingGate() {
    if (!load || profile?.role !== 'admin') return;
    const newStatus = load.status === 'At Pre-Border Stop' ? 'At Border' : 'Crossed Border';
    setBusy(true);
    setError(null);
    setNotice(null);
    const { error: rpcError } = await supabase.rpc('admin_override_load_crossing', {
      p_load_id: load.id,
      p_new_status: newStatus,
      p_reason: crossingOverrideReason.trim(),
    });
    if (rpcError) setError(rpcError.message);
    else {
      setCrossingOverrideReason('');
      setNotice(`Admin clearance-gate override recorded: ${newStatus}.`);
      await onChanged();
    }
    setBusy(false);
  }

  async function addIncident() {
    if (!load || !profile || !incidentDescription.trim()) return;
    setBusy(true);
    setError(null);
    const { data: incidentId, error: rpcError } = await supabase.rpc('record_border_incident', {
      p_load_id: load.id,
      p_incident_type: incidentType,
      p_description: incidentDescription.trim(),
      p_resolve: false,
      p_incident_id: null,
    });
    if (rpcError) setError(rpcError.message);
    else {
      const description = incidentDescription.trim();
      const incidentTime = new Date().toLocaleString();
      setIncidentDescription('');
      setNotice('Border incident recorded with start time.');
      await onChanged();
      const brokerEmail = load.broker_contact_email || load.customs_broker_email;
      if (incidentId && brokerEmail) {
        const { data: communication, error: communicationError } = await supabase
          .from('load_communications')
          .insert({
            load_id: load.id,
            recipient: brokerEmail,
            subject: `Border inspection / delay — ${load.load_number}`,
            body: `The driver entered ${incidentType.replace('_', ' ')} at ${incidentTime} at ${load.port_of_entry || 'the border'}. Details: ${description}. Please confirm the agreed border-delay terms and inspection-fee responsibility.`,
            communication_type: 'secondary',
            status: 'drafted',
            created_by: profile.id,
          })
          .select('id')
          .single();
        if (communicationError || !communication) {
          setError(`Incident was recorded, but the broker notification could not be created: ${communicationError?.message || 'unknown error'}`);
        } else {
          await sendCommunication(communication.id);
        }
      } else {
        setNotice('Incident recorded. Add a broker contact email to send the notification.');
      }
    }
    setBusy(false);
  }

  async function resolveIncident(incident: BorderIncident) {
    setBusy(true);
    setError(null);
    const { error: rpcError } = await supabase.rpc('record_border_incident', {
      p_load_id: incident.load_id,
      p_incident_type: incident.incident_type,
      p_description: '',
      p_resolve: true,
      p_incident_id: incident.id,
    });
    if (rpcError) setError(rpcError.message);
    else {
      setNotice('Inspection/hold end time recorded.');
      await onChanged();
    }
    setBusy(false);
  }

  async function sendCommunication(communicationId?: string) {
    if (!load || !profile) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    let id = communicationId;
    if (!id) {
      if (!recipient.trim() || !subject.trim() || !messageBody.trim()) {
        setBusy(false);
        setError('Recipient, subject and message are required.');
        return;
      }
      if (templateKey === 'customs_broker' && (/\[[^\]]+\]/.test(messageBody) || /\{\{[^}]+\}\}/.test(messageBody))) {
        setBusy(false);
        setError('Complete all bracketed customs-broker details before sending.');
        return;
      }
      const { data, error: insertError } = await supabase
        .from('load_communications')
        .insert({
          load_id: load.id,
          recipient: recipient.trim(),
          subject: subject.trim(),
          body: messageBody.trim(),
          communication_type: templateKey,
          status: 'drafted',
          created_by: profile.id,
        })
        .select('id')
        .single();
      if (insertError || !data) {
        setError(insertError?.message || 'Could not create the communication record.');
        setBusy(false);
        return;
      }
      id = data.id;
    }
    const { data, error: invokeError } = await supabase.functions.invoke('cross-border-email', {
      body: { communicationId: id },
    });
    if (invokeError || !data?.accepted || data?.error) {
      setError(data?.error || invokeError?.message || 'Email delivery failed. Check the delivery log and retry.');
    } else {
      setNotice('Email accepted by the provider; final mailbox delivery depends on the recipient mail server.');
    }
    await onChanged();
    setBusy(false);
  }

  async function generatePacket() {
    if (!load || !profile) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    let path: string | null = null;
    try {
      const packetBytes = await buildBillingPacket(
        load,
        loadDocs,
        loadExpenses.map((expense) => ({ ...expense, currency: load.currency }))
      );
      path = `${load.id}/billing_packet_${Date.now()}.pdf`;
      const { error: uploadError } = await supabase.storage
        .from('load-documents')
        .upload(path, packetBytes, { contentType: 'application/pdf', upsert: false });
      if (uploadError) throw new Error(uploadError.message);

      const { data: packetId, error: saveError } = await supabase.rpc('save_load_billing_packet', {
        p_load_id: load.id,
        p_packet_path: path,
        p_recipient: billingRecipient.trim() || null,
        p_carrier_invoice_id: billingInvoiceId || null,
      });
      if (saveError || !packetId) {
        const { error: cleanupError } = await supabase.storage.from('load-documents').remove([path]);
        throw new Error(cleanupError
          ? `${saveError?.message || 'Could not register billing packet'}; cleanup failed: ${cleanupError.message}`
          : saveError?.message || 'Could not register billing packet.');
      }
      setNotice('Billing packet generated and associated with this load.');
      await onChanged();
    } catch (packetError) {
      setError(packetError instanceof Error ? packetError.message : 'Could not generate the billing packet.');
    }
    setBusy(false);
  }

  async function openPacket(packet: LoadPacket) {
    const { data, error: signedError } = await supabase.storage
      .from('load-documents')
      .createSignedUrl(packet.packet_path, 300);
    if (signedError || !data) {
      setError(signedError?.message || 'Could not create a secure packet link.');
      return;
    }
    window.open(data.signedUrl, '_blank', 'noopener,noreferrer');
  }

  async function emailPacket(packet: LoadPacket) {
    if (!load || !profile) return;
    const to = billingRecipient.trim() || packet.recipient || '';
    if (!packetRecipientAuthorized) {
      setError('Confirm that the recipient is the carrier or an authorized factoring contact.');
      return;
    }
    if (!to) {
      setError('Enter the carrier or authorized factoring-company email first.');
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    const { data: communication, error: insertError } = await supabase
      .from('load_communications')
      .insert({
        load_id: load.id,
        recipient: to,
        subject: `Carrier billing packet — ${load.load_number}`,
        body: `Please find the secure carrier billing packet for load ${load.load_number}. This link expires after 24 hours.`,
        communication_type: 'billing_packet',
        billing_packet_id: packet.id,
        status: 'drafted',
        created_by: profile.id,
      })
      .select('id')
      .single();
    if (insertError || !communication) {
      setError(insertError?.message || 'Could not create packet delivery record.');
      setBusy(false);
      return;
    }
    const { data, error: invokeError } = await supabase.functions.invoke('cross-border-email', {
      body: { communicationId: communication.id },
    });
    if (invokeError || !data?.accepted || data?.error) {
      setError(data?.error || invokeError?.message || 'Packet email delivery failed.');
    } else {
      setNotice('Email accepted by the provider; final mailbox delivery depends on the recipient mail server.');
      setPacketRecipientAuthorized(false);
    }
    await onChanged();
    setBusy(false);
  }

  const updateClearance = (
    type: string,
    key: 'status' | 'reference' | 'notes' | 'evidenceId',
    value: string
  ) => {
    setClearanceDrafts((current) => ({
      ...current,
      [type]: { ...current[type], [key]: value },
    }));
  };

  return (
    <section className="space-y-4 rounded-xl border border-gray-200 bg-white p-4">
      <div>
        <h3 className="font-semibold text-gray-900">2. Load border workflow</h3>
        <p className="mt-1 text-xs text-gray-500">
          Clearances and document verification are recorded separately. Crossing remains blocked until server checks pass.
        </p>
      </div>
      <Field label="Cross-border load">
        <select value={selectedLoadId} onChange={(e) => onSelectLoad(e.target.value)} className={inputCls}>
          {loads.map((item) => <option key={item.id} value={item.id}>{item.load_number} · {item.corridor} · {item.status}</option>)}
        </select>
      </Field>
      {!load ? <p className="text-sm text-gray-500">No cross-border loads found.</p> : (
        <>
          <div className="rounded-lg bg-gray-50 p-3 text-xs text-gray-700">
            <p><strong>Port:</strong> {load.port_of_entry || 'Not set'} · <strong>PARS/PAPS:</strong> {load.pars_paps_number || 'Not set'}</p>
            <p className="mt-1"><strong>Customs broker:</strong> {load.customs_broker_name || 'Not set'} · {load.customs_broker_email || 'No email'}</p>
            <p className="mt-1"><strong>Border delay:</strong> {load.border_delay_type} {load.border_delay_rate} after {load.border_delay_after_minutes} minutes · inspection fees: {load.inspection_fee_payer}</p>
          </div>

          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h4 className="text-sm font-semibold text-gray-800">Required load documents</h4>
              <label className="inline-flex cursor-pointer items-center gap-1 rounded-md bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-white">
                <Upload className="h-3.5 w-3.5" /> Upload rate confirmation
                <input
                  type="file"
                  accept="application/pdf,image/jpeg,image/png"
                  className="hidden"
                  disabled={busy}
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    e.target.value = '';
                    if (file) uploadLoadDocument(file);
                  }}
                />
              </label>
            </div>
            {['Rate Confirmation', 'BOL', 'Commercial Invoice', 'PARS/PAPS Barcode Photo'].map((type) => {
              const matches = loadDocs.filter((document) => document.doc_type === type);
              return (
                <div key={type} className="rounded-lg border border-gray-200 p-2.5">
                  <p className="text-xs font-semibold text-gray-700">{type}</p>
                  {matches.length === 0 ? <p className="mt-1 text-xs text-red-700">Missing</p> : (
                    <ul className="mt-1 space-y-1">
                      {matches.map((document) => (
                        <li key={document.id} className="flex items-center gap-2 text-xs">
                          <span className={document.verified ? 'text-green-700' : 'text-amber-700'}>
                            {document.verified ? 'Verified' : 'Awaiting verification'}
                          </span>
                          <span className="text-gray-400">{new Date(document.uploaded_at).toLocaleString()}</span>
                          <button
                            disabled={!getStorageObjectPath(document.file_url)}
                            title={!getStorageObjectPath(document.file_url) ? 'Upload a local document before viewing.' : undefined}
                            onClick={async () => {
                              const filePath = getStorageObjectPath(document.file_url);
                              if (!filePath) {
                                setError('This document is not stored in private load storage. Upload a local copy to view it.');
                                return;
                              }
                              const { data, error: linkError } = await supabase.storage
                                .from('load-documents').createSignedUrl(filePath, 300);
                              if (linkError || !data) setError(linkError?.message || 'Could not open document.');
                              else window.open(data.signedUrl, '_blank', 'noopener,noreferrer');
                            }}
                            className="ml-auto text-blue-700 hover:underline disabled:cursor-not-allowed disabled:text-gray-400"
                          >
                            View
                          </button>
                          <button
                            disabled={busy || (!document.verified && !getStorageObjectPath(document.file_url))}
                            onClick={() => verifyLoadDocument(document, !document.verified)}
                            title={!document.verified && !getStorageObjectPath(document.file_url) ? 'Upload a local document before verifying.' : undefined}
                            className="rounded border border-gray-300 px-2 py-0.5 text-gray-700 disabled:opacity-50"
                          >
                            {document.verified ? 'Unverify' : 'Verify'}
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              );
            })}
          </div>

          <div className="space-y-3">
            <h4 className="text-sm font-semibold text-gray-800">Clearance status</h4>
            {CLEARANCE_TYPES.map(({ value, label }) => {
              const draft = clearanceDrafts[value];
              return (
                <div key={value} className="space-y-2 rounded-lg border border-gray-200 p-3">
                  <p className="text-sm font-medium text-gray-800">{label}</p>
                  <div className="grid gap-2 sm:grid-cols-2">
                    <Field label="Status">
                      <select value={draft?.status ?? 'not_started'} onChange={(e) => updateClearance(value, 'status', e.target.value)} className={inputCls}>
                        {(['not_started', 'submitted', 'accepted', 'rejected', 'hold'] as ClearanceStatus[]).map((status) => (
                          <option key={status} value={status}>{status.replace('_', ' ')}</option>
                        ))}
                      </select>
                    </Field>
                    <Field label="Reference number">
                      <input value={draft?.reference ?? ''} onChange={(e) => updateClearance(value, 'reference', e.target.value)} className={inputCls} />
                    </Field>
                    <Field label="Verified evidence document">
                      <select value={draft?.evidenceId ?? ''} onChange={(e) => updateClearance(value, 'evidenceId', e.target.value)} className={inputCls}>
                        <option value="">Select verified evidence</option>
                        {loadDocs.filter((document) => document.verified).map((document) => (
                          <option key={document.id} value={document.id}>{document.doc_type} · {new Date(document.uploaded_at).toLocaleDateString()}</option>
                        ))}
                      </select>
                    </Field>
                    <Field label="Notes / hold detail">
                      <input value={draft?.notes ?? ''} onChange={(e) => updateClearance(value, 'notes', e.target.value)} className={inputCls} />
                    </Field>
                  </div>
                  <button disabled={busy || !draft} onClick={() => saveClearance(value)} className="rounded-md bg-slate-900 px-3 py-1.5 text-xs font-medium text-white disabled:opacity-50">
                    Save {label}
                  </button>
                </div>
              );
            })}
          </div>

          {profile?.role === 'admin' && !clearanceGateReady &&
            ['At Pre-Border Stop', 'At Border'].includes(load.status) && (
              <div className="space-y-2 rounded-lg border border-amber-300 bg-amber-50 p-3">
                <h4 className="text-sm font-semibold text-amber-900">Admin clearance-gate override</h4>
                <p className="text-xs text-amber-900">
                  Emergency use only. Verified rate confirmation, BOL, commercial invoice, barcode photo and barcode number remain mandatory. The override and reason are audited.
                </p>
                <Field label="Reason (at least 10 characters)">
                  <textarea
                    value={crossingOverrideReason}
                    onChange={(e) => setCrossingOverrideReason(e.target.value)}
                    className={inputCls}
                    rows={2}
                    maxLength={1000}
                  />
                </Field>
                <button
                  onClick={overrideCrossingGate}
                  disabled={busy || crossingOverrideReason.trim().length < 10}
                  className="rounded-md bg-amber-800 px-3 py-1.5 text-xs font-medium text-white disabled:opacity-50"
                >
                  {load.status === 'At Pre-Border Stop' ? 'Override to At Border' : 'Override to Crossed Border'}
                </button>
              </div>
            )}

          <div className="space-y-2 rounded-lg border border-gray-200 p-3">
            <h4 className="text-sm font-semibold text-gray-800">Border hold / secondary inspection</h4>
            <div className="grid gap-2 sm:grid-cols-[1fr_2fr_auto]">
              <select value={incidentType} onChange={(e) => setIncidentType(e.target.value as BorderIncident['incident_type'])} className={inputCls}>
                <option value="secondary_inspection">Secondary inspection</option>
                <option value="customs_hold">Customs hold</option>
                <option value="other">Other</option>
              </select>
              <input value={incidentDescription} onChange={(e) => setIncidentDescription(e.target.value)} className={inputCls} placeholder="Details and location" />
              <button onClick={addIncident} disabled={busy || !incidentDescription.trim()} className="rounded-md bg-slate-900 px-3 py-2 text-xs font-medium text-white disabled:opacity-50">Start incident</button>
            </div>
            {loadIncidents.map((incident) => (
              <div key={incident.id} className="flex flex-wrap items-center gap-2 rounded bg-gray-50 px-2.5 py-2 text-xs">
                <span className="font-medium">{incident.incident_type.replace('_', ' ')}</span>
                <span className="flex-1">{incident.description}</span>
                <span>{new Date(incident.started_at).toLocaleString()} {incident.ended_at ? `– ${new Date(incident.ended_at).toLocaleString()}` : '· Open'}</span>
                <span className="basis-full text-gray-500">
                  {borderDelayEstimate(load, incident)} (estimate only; confirm the signed rate terms)
                </span>
                {!incident.ended_at && (
                  <button onClick={() => resolveIncident(incident)} disabled={busy} className="rounded border border-gray-300 px-2 py-1 disabled:opacity-50">End</button>
                )}
              </div>
            ))}
          </div>

          <div className="space-y-2 rounded-lg border border-gray-200 p-3">
            <h4 className="text-sm font-semibold text-gray-800">Carrier billing packet</h4>
            <div className="grid gap-2 sm:grid-cols-2">
              <Field label="Invoice to associate (optional)">
                <select value={billingInvoiceId} onChange={(e) => setBillingInvoiceId(e.target.value)} className={inputCls}>
                  <option value="">No invoice selected</option>
                  {invoiceCandidates.map((invoice) => (
                    <option key={invoice.id} value={invoice.id}>
                      {invoice.invoice_number} · {invoice.status} · {invoice.currency}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Carrier / authorized factor email">
                <input
                  type="email"
                  value={billingRecipient}
                  onChange={(e) => {
                    setBillingRecipient(e.target.value);
                    setPacketRecipientAuthorized(false);
                  }}
                  className={inputCls}
                />
              </Field>
            </div>
            <p className="text-xs text-gray-500">
              Requires verified Rate Confirmation, BOL and POD. Only approved detention/lumper receipts are included.
            </p>
            <label className="flex items-start gap-2 text-xs text-gray-700">
              <input
                type="checkbox"
                checked={packetRecipientAuthorized}
                onChange={(event) => setPacketRecipientAuthorized(event.target.checked)}
                className="mt-0.5"
              />
              I confirm this recipient is the carrier or an authorized factoring contact.
            </label>
            <button onClick={generatePacket} disabled={busy || !load} className="inline-flex items-center gap-2 rounded-md bg-slate-900 px-3 py-2 text-xs font-medium text-white disabled:opacity-50">
              {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}
              Generate PDF packet
            </button>
            {loadPackets.map((packet) => {
              const invoice = invoices.find((candidate) => candidate.id === packet.carrier_invoice_id);
              const delivery = loadComms.find((communication) => communication.billing_packet_id === packet.id);
              return (
                <div key={packet.id} className="flex flex-wrap items-center gap-2 border-t border-gray-100 pt-2 text-xs">
                  <span className="flex-1">Packet · {new Date(packet.created_at).toLocaleString()}{invoice ? ` · ${invoice.invoice_number}` : ''}</span>
                  <button onClick={() => openPacket(packet)} className="text-blue-700 hover:underline">View PDF</button>
                  <button
                    onClick={() => emailPacket(packet)}
                    disabled={busy || !packetRecipientAuthorized || (!billingRecipient.trim() && !packet.recipient)}
                    className="rounded border border-gray-300 px-2 py-1 disabled:opacity-50"
                  >
                    Email carrier
                  </button>
                  {delivery && <span className={delivery.status === 'sent' ? 'text-green-700' : 'text-red-700'}>{delivery.status}</span>}
                </div>
              );
            })}
          </div>

          <div className="space-y-2 rounded-lg border border-gray-200 p-3">
            <h4 className="flex items-center gap-2 text-sm font-semibold text-gray-800"><Mail className="h-4 w-4" /> Email driver, broker, or carrier</h4>
            <div className="grid gap-2 sm:grid-cols-2">
              <Field label="Message template">
                <select value={templateKey} onChange={(e) => setTemplateKey(e.target.value as keyof typeof templates)} className={inputCls}>
                  {Object.entries(templates).map(([key, item]) => <option key={key} value={key}>{item.label}</option>)}
                </select>
              </Field>
              {templateKey === 'pre_border' && (
                <Field label="Truck stop name">
                  <input value={truckStop} onChange={(e) => setTruckStop(e.target.value)} className={inputCls} />
                </Field>
              )}
              <Field label="Recipient email">
                <input type="email" value={recipient} onChange={(e) => setRecipient(e.target.value)} className={inputCls} />
              </Field>
              <Field label="Subject">
                <input value={subject} onChange={(e) => setSubject(e.target.value)} className={inputCls} />
              </Field>
            </div>
            <Field label="Editable message">
              <textarea value={messageBody} onChange={(e) => setMessageBody(e.target.value)} className={inputCls} rows={4} maxLength={4000} />
            </Field>
            {templateKey === 'customs_broker' && (
              <p className="text-[11px] text-amber-700">
                The verified BOL, Commercial Invoice and barcode photo will be shared. Complete the bracketed fields and include sensitive driver details only when necessary and authorized.
              </p>
            )}
            <button onClick={() => sendCommunication()} disabled={busy || !recipient.trim()} className="inline-flex items-center gap-2 rounded-md bg-slate-900 px-3 py-2 text-xs font-medium text-white disabled:opacity-50">
              {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Mail className="h-3.5 w-3.5" />}
              Send email
            </button>
            <p className="text-[11px] text-gray-500">
              Only the Customs broker documents template attaches verified BOL, Commercial Invoice and barcode-photo links. Other operational emails contain no automatic attachments. Links expire after 24 hours.
            </p>
            {loadComms.map((communication) => (
              <div key={communication.id} className="flex flex-wrap items-center gap-2 border-t border-gray-100 pt-2 text-xs">
                <span className="font-medium">{communication.communication_type}</span>
                <span className="flex-1">{communication.recipient}</span>
                <span className={communication.status === 'sent' ? 'text-green-700' : communication.status === 'failed' ? 'text-red-700' : 'text-amber-700'}>{communication.status}</span>
                {communication.error_message && <span className="basis-full text-red-700">{communication.error_message}</span>}
                {communication.status === 'failed' && communication.attempts < 3 && (
                  <button onClick={() => sendCommunication(communication.id)} disabled={busy} className="rounded border border-gray-300 px-2 py-1 disabled:opacity-50">Retry ({communication.attempts}/3)</button>
                )}
              </div>
            ))}
          </div>
          {notice && <p className="text-sm text-green-700">{notice}</p>}
          {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700">{error}</p>}
        </>
      )}
    </section>
  );
}
