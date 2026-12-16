import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Blocks, KeyRound, Workflow, Webhook } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { Field, inputCls } from '@/components/ui';

interface WorkflowStatus {
  code: string;
  label: string;
  sort_order: number;
  active: boolean;
  terminal: boolean;
}

interface ApiKeyRow {
  id: string;
  name: string;
  key_prefix: string;
  active: boolean;
  created_at: string;
  last_used_at: string | null;
}

interface WebhookRow {
  id: string;
  name: string;
  url: string;
  event_types: string[];
  active: boolean;
  created_at: string;
}

export default function PlatformPage() {
  const [statuses, setStatuses] = useState<WorkflowStatus[]>([]);
  const [apiKeys, setApiKeys] = useState<ApiKeyRow[]>([]);
  const [webhooks, setWebhooks] = useState<WebhookRow[]>([]);
  const [newApiKeyName, setNewApiKeyName] = useState('');
  const [createdApiKey, setCreatedApiKey] = useState('');
  const [webhookName, setWebhookName] = useState('');
  const [webhookUrl, setWebhookUrl] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    const [workflowRes, keysRes, webhookRes] = await Promise.all([
      supabase
        .from('load_workflow_statuses')
        .select('code,label,sort_order,active,terminal')
        .order('sort_order'),
      supabase
        .from('api_keys')
        .select('id,name,key_prefix,active,created_at,last_used_at')
        .order('created_at', { ascending: false }),
      supabase
        .from('webhook_endpoints')
        .select('id,name,url,event_types,active,created_at')
        .order('created_at', { ascending: false }),
    ]);
    if (workflowRes.error || keysRes.error || webhookRes.error) {
      setError('Could not load platform settings.');
    } else {
      setStatuses((workflowRes.data as WorkflowStatus[]) ?? []);
      setApiKeys((keysRes.data as ApiKeyRow[]) ?? []);
      setWebhooks((webhookRes.data as WebhookRow[]) ?? []);
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function sha256(value: string) {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
    return Array.from(new Uint8Array(digest))
      .map((byte) => byte.toString(16).padStart(2, '0'))
      .join('');
  }

  async function createApiKey(event: FormEvent) {
    event.preventDefault();
    if (!newApiKeyName.trim()) return;
    setError(null);
    const key = `stms_${crypto.randomUUID().replace(/-/g, '')}`;
    const { data: sessionData } = await supabase.auth.getSession();
    const { error: err } = await supabase.from('api_keys').insert({
      name: newApiKeyName.trim(),
      key_prefix: key.slice(0, 12),
      key_hash: await sha256(key),
      scopes: ['loads.read', 'loads.write', 'drivers.read'],
      created_by: sessionData.session?.user.id ?? null,
    });
    if (err) setError('Could not create API key.');
    else {
      setCreatedApiKey(key);
      setNewApiKeyName('');
      await load();
    }
  }

  async function createWebhook(event: FormEvent) {
    event.preventDefault();
    if (!webhookName.trim() || !webhookUrl.trim()) return;
    setError(null);
    const secret = crypto.randomUUID().replace(/-/g, '');
    const { error: err } = await supabase.from('webhook_endpoints').insert({
      name: webhookName.trim(),
      url: webhookUrl.trim(),
      secret,
      event_types: [
        'load.created',
        'load.assigned',
        'load.status_changed',
        'document.uploaded',
        'geofence.entered',
        'geofence.exited',
      ],
    });
    if (err) setError('Could not create webhook.');
    else {
      setWebhookName('');
      setWebhookUrl('');
      await load();
    }
  }

  if (loading) {
    return <div className="rounded-xl border border-gray-200 bg-white p-8 text-center text-sm text-gray-500">Loading platform settings…</div>;
  }

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-xl font-semibold text-gray-900">Platform & Integrations</h2>
        <p className="mt-1 text-sm text-gray-500">Configure workflows, API access, and webhook delivery.</p>
      </div>

      {error && <div className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</div>}

      {createdApiKey && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-4">
          <p className="text-sm font-semibold text-amber-900">API key created</p>
          <p className="mt-1 break-all rounded bg-white px-3 py-2 font-mono text-xs text-gray-800">{createdApiKey}</p>
          <p className="mt-2 text-xs text-amber-800">Copy it now. The full key cannot be shown again.</p>
        </div>
      )}

      <div className="grid gap-4 xl:grid-cols-2">
        <section className="rounded-xl border border-gray-200 bg-white p-4">
          <div className="mb-3 flex items-center gap-2">
            <Workflow className="h-4 w-4 text-slate-600" />
            <h3 className="text-sm font-semibold text-gray-900">Load workflow</h3>
          </div>
          <ul className="divide-y divide-gray-100">
            {statuses.map((status) => (
              <li key={status.code} className="flex items-center py-2 text-sm">
                <span className="mr-2 flex h-6 w-6 items-center justify-center rounded-full bg-slate-100 text-xs font-semibold text-slate-700">
                  {status.sort_order}
                </span>
                <span className="font-medium text-gray-900">{status.label}</span>
                {status.terminal && (
                  <span className="ml-2 rounded-full bg-green-50 px-2 py-0.5 text-xs text-green-700">Terminal</span>
                )}
              </li>
            ))}
          </ul>
        </section>

        <section className="rounded-xl border border-gray-200 bg-white p-4">
          <div className="mb-3 flex items-center gap-2">
            <KeyRound className="h-4 w-4 text-slate-600" />
            <h3 className="text-sm font-semibold text-gray-900">API keys</h3>
          </div>
          <form onSubmit={createApiKey} className="flex gap-2">
            <Field label="Key name">
              <input value={newApiKeyName} onChange={(e) => setNewApiKeyName(e.target.value)} className={inputCls} placeholder="ELD integration" />
            </Field>
            <button className="mt-[22px] h-[38px] rounded-lg bg-slate-900 px-3 text-sm font-medium text-white">Create</button>
          </form>
          <ul className="mt-3 divide-y divide-gray-100">
            {apiKeys.map((key) => (
              <li key={key.id} className="flex items-center justify-between py-2 text-sm">
                <div>
                  <p className="font-medium text-gray-900">{key.name}</p>
                  <p className="text-xs text-gray-500">{key.key_prefix}•••••</p>
                </div>
                <span className={`rounded-full px-2 py-0.5 text-xs ${key.active ? 'bg-green-50 text-green-700' : 'bg-gray-100 text-gray-600'}`}>
                  {key.active ? 'Active' : 'Disabled'}
                </span>
              </li>
            ))}
          </ul>
        </section>
      </div>

      <section className="rounded-xl border border-gray-200 bg-white p-4">
        <div className="mb-3 flex items-center gap-2">
          <Webhook className="h-4 w-4 text-slate-600" />
          <h3 className="text-sm font-semibold text-gray-900">Webhook endpoints</h3>
        </div>
        <form onSubmit={createWebhook} className="grid gap-3 md:grid-cols-[1fr_2fr_auto]">
          <Field label="Name">
            <input value={webhookName} onChange={(e) => setWebhookName(e.target.value)} className={inputCls} placeholder="Accounting" />
          </Field>
          <Field label="URL">
            <input value={webhookUrl} onChange={(e) => setWebhookUrl(e.target.value)} type="url" className={inputCls} placeholder="https://example.com/hooks/simma" />
          </Field>
          <button className="mt-[22px] h-[38px] rounded-lg bg-slate-900 px-3 text-sm font-medium text-white">Add webhook</button>
        </form>
        <ul className="mt-3 divide-y divide-gray-100">
          {webhooks.map((webhook) => (
            <li key={webhook.id} className="flex items-center justify-between gap-3 py-3 text-sm">
              <div className="min-w-0">
                <p className="font-medium text-gray-900">{webhook.name}</p>
                <p className="truncate text-xs text-gray-500">{webhook.url}</p>
              </div>
              <span className={`shrink-0 rounded-full px-2 py-0.5 text-xs ${webhook.active ? 'bg-green-50 text-green-700' : 'bg-gray-100 text-gray-600'}`}>
                {webhook.active ? 'Active' : 'Disabled'}
              </span>
            </li>
          ))}
        </ul>
      </section>

      <div className="flex items-center gap-2 rounded-xl border border-gray-200 bg-white p-4 text-sm text-gray-600">
        <Blocks className="h-4 w-4" />
        Custom fields and organization teams are stored in the platform schema and ready for admin UI expansion.
      </div>
    </div>
  );
}
