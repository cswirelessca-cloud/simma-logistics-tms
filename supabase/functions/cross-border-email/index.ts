import { createClient } from 'npm:@supabase/supabase-js@2';

const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
const anonKey = Deno.env.get('SUPABASE_ANON_KEY')!;
const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const resendApiKey = Deno.env.get('RESEND_API_KEY');
const resendFrom = Deno.env.get('RESEND_FROM');
const localOrigins = /localhost|127\.0\.0\.1/.test(supabaseUrl)
  ? ['http://localhost:5173', 'http://127.0.0.1:5173']
  : [];
const allowedOrigins = new Set(
  (Deno.env.get('CORS_ALLOWED_ORIGINS') ?? localOrigins.join(','))
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean)
);
const communicationDocumentTypes: Record<string, string[]> = {
  shipper: [],
  pre_border: [],
  cleared: [],
  secondary: [],
  customs_broker: ['BOL', 'Commercial Invoice', 'PARS/PAPS Barcode Photo'],
};
const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function corsHeadersFor(origin: string | null): Record<string, string> {
  const headers: Record<string, string> = {
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    Vary: 'Origin',
  };
  if (origin && allowedOrigins.has(origin)) headers['Access-Control-Allow-Origin'] = origin;
  return headers;
}

function respond(
  body: Record<string, unknown>,
  status = 200,
  headers: Record<string, string> = {}
) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...headers, 'Content-Type': 'application/json' },
  });
}

Deno.serve(async (request) => {
  const origin = request.headers.get('Origin');
  const corsHeaders = corsHeadersFor(origin);
  if (origin && !allowedOrigins.has(origin)) {
    return respond({ error: 'Origin not allowed' }, 403, corsHeaders);
  }
  if (request.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (request.method !== 'POST') return respond({ error: 'Method not allowed' }, 405, corsHeaders);

  const authorization = request.headers.get('Authorization');
  if (!authorization) return respond({ error: 'Authentication required' }, 401, corsHeaders);

  const userClient = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: authorization } },
  });
  const { data: userData, error: userError } = await userClient.auth.getUser();
  if (userError || !userData.user) return respond({ error: 'Authentication failed' }, 401, corsHeaders);

  const [adminRole, dispatcherRole] = await Promise.all([
    userClient.rpc('has_role', { p_role: 'admin' }),
    userClient.rpc('has_role', { p_role: 'dispatcher' }),
  ]);
  if (adminRole.error || dispatcherRole.error) {
    return respond({ error: 'Could not verify access' }, 500, corsHeaders);
  }
  if (!adminRole.data && !dispatcherRole.data) {
    return respond({ error: 'Not authorized' }, 403, corsHeaders);
  }

  let communicationId: unknown;
  try {
    const body: unknown = await request.json();
    if (typeof body !== 'object' || body === null || !('communicationId' in body)) {
      return respond({ error: 'A valid communication id is required' }, 400, corsHeaders);
    }
    communicationId = body.communicationId;
  } catch {
    return respond({ error: 'Invalid request body' }, 400, corsHeaders);
  }
  if (typeof communicationId !== 'string' || !uuidPattern.test(communicationId)) {
    return respond({ error: 'A valid communication id is required' }, 400, corsHeaders);
  }

  const serviceClient = createClient(supabaseUrl, serviceRoleKey);
  const { data: communication, error: communicationError } = await serviceClient
    .from('load_communications')
    .select('id,load_id,recipient,subject,body,communication_type,billing_packet_id,status,attempts')
    .eq('id', communicationId)
    .maybeSingle();
  if (communicationError || !communication) {
    return respond({ error: 'Communication record not found' }, 404, corsHeaders);
  }
  if (!['drafted', 'failed'].includes(communication.status)) {
    return respond({ error: 'This communication is already sending or sent' }, 409, corsHeaders);
  }
  if (communication.attempts >= 3) return respond({ error: 'Retry limit reached' }, 409, corsHeaders);
  if (!emailPattern.test(communication.recipient) || communication.recipient.length > 254) {
    return respond({ error: 'A valid recipient email address is required' }, 400, corsHeaders);
  }
  if (!communication.subject.trim() || communication.subject.length > 255 || communication.body.length > 4000) {
    return respond({ error: 'Subject or message body is invalid' }, 400, corsHeaders);
  }
  if (
    communication.communication_type !== 'billing_packet'
    && !Object.prototype.hasOwnProperty.call(communicationDocumentTypes, communication.communication_type)
  ) {
    return respond({ error: 'Unsupported communication type' }, 400, corsHeaders);
  }

  const { data: load, error: loadError } = await serviceClient
    .from('loads')
    .select('load_number')
    .eq('id', communication.load_id)
    .maybeSingle();
  if (loadError || !load) return respond({ error: 'Load not found' }, 404, corsHeaders);

  const attempt = communication.attempts + 1;
  const { data: started, error: startError } = await serviceClient
    .from('load_communications')
    .update({ status: 'sending', attempts: attempt, error_message: null })
    .eq('id', communication.id)
    .in('status', ['drafted', 'failed'])
    .select('id')
    .maybeSingle();
  if (startError) return respond({ error: 'Could not start email delivery' }, 500, corsHeaders);
  if (!started) return respond({ error: 'This communication is already sending or sent' }, 409, corsHeaders);

  let providerAccepted = false;
  try {
    if (!resendApiKey || !resendFrom) {
      throw new Error('RESEND_API_KEY and RESEND_FROM must be configured on the Supabase Edge Function');
    }

    const links: string[] = [];
    if (communication.communication_type === 'billing_packet') {
      if (!communication.billing_packet_id) {
        throw new Error('This communication has no registered billing packet');
      }
      const { data: packet, error: packetError } = await serviceClient
        .from('load_billing_packets')
        .select('packet_path')
        .eq('id', communication.billing_packet_id)
        .eq('load_id', communication.load_id)
        .maybeSingle();
      if (packetError || !packet) throw new Error('Registered billing packet could not be found');
      if (!packet.packet_path.startsWith(`${communication.load_id}/`)) {
        throw new Error('Billing packet path is outside this load private storage folder');
      }
      const { data: signed, error: signedError } = await serviceClient.storage
        .from('load-documents')
        .createSignedUrl(packet.packet_path, 86400);
      if (signedError || !signed) throw new Error('Could not create a secure billing packet link');
      links.push(`Carrier billing packet (expires in 24 hours): ${signed.signedUrl}`);
    } else {
      const requiredDocumentTypes = communicationDocumentTypes[communication.communication_type];
      if (requiredDocumentTypes.length > 0) {
        const { data: docs, error: docsError } = await serviceClient
          .from('documents')
          .select('doc_type,file_url,verified')
          .eq('load_id', communication.load_id)
          .eq('verified', true)
          .in('doc_type', requiredDocumentTypes)
          .not('file_url', 'is', null);
        if (docsError) throw new Error('Could not load verified customs documents');

        for (const requiredType of requiredDocumentTypes) {
          if (!docs?.some((doc) => doc.doc_type === requiredType && doc.file_url)) {
            throw new Error(`Dispatch must verify ${requiredType} before sending customs documents`);
          }
        }

        for (const doc of docs ?? []) {
          if (!doc.file_url) continue;
          if (/^https?:\/\//i.test(doc.file_url) || !doc.file_url.startsWith(`${communication.load_id}/`)) {
            throw new Error(`Verified ${doc.doc_type} is not stored in this load private folder`);
          }
          const { data: signed, error: signedError } = await serviceClient.storage
            .from('load-documents')
            .createSignedUrl(doc.file_url, 86400);
          if (signedError || !signed) throw new Error(`Could not create a secure link for ${doc.doc_type}`);
          links.push(`${doc.doc_type}: ${signed.signedUrl}`);
        }
      }
    }

    let messageBody = communication.body;
    if (links.length > 0) {
      messageBody += `\n\nSecure document links (expire in 24 hours):\n${links.join('\n')}`;
    }

    const providerResponse = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${resendApiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: resendFrom,
        to: [communication.recipient],
        subject: communication.subject,
        text: messageBody,
      }),
    });
    if (!providerResponse.ok) {
      throw new Error(`Email provider returned HTTP ${providerResponse.status}`);
    }
    providerAccepted = true;

    let providerMessageId: string | null = null;
    try {
      const providerResult: unknown = await providerResponse.json();
      if (
        typeof providerResult === 'object'
        && providerResult !== null
        && 'id' in providerResult
        && typeof providerResult.id === 'string'
      ) {
        providerMessageId = providerResult.id;
      }
    } catch {
      providerMessageId = null;
    }

    const { error: finishError } = await serviceClient
      .from('load_communications')
      .update({
        status: 'sent',
        sent_at: new Date().toISOString(),
        provider_message_id: providerMessageId,
        error_message: null,
      })
      .eq('id', communication.id);
    if (finishError) {
      console.error('Provider accepted email but status update failed', communication.id, finishError.message);
      return respond({
        error: 'Provider accepted the email but its status could not be saved. Reconcile this record before retrying.',
        communicationId: communication.id,
      }, 503, corsHeaders);
    }
    return respond({ accepted: true, communicationId: communication.id }, 200, corsHeaders);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Email delivery failed';
    if (providerAccepted) {
      console.error('Provider accepted email but processing failed', communication.id, message);
      return respond({
        error: 'Provider accepted the email but its status could not be saved. Reconcile this record before retrying.',
        communicationId: communication.id,
      }, 503, corsHeaders);
    }
    const { error: updateError } = await serviceClient
      .from('load_communications')
      .update({ status: 'failed', error_message: message })
      .eq('id', communication.id);
    if (updateError) {
      return respond({ error: `${message}; delivery failure could not be recorded` }, 500, corsHeaders);
    }
    return respond({ error: message, communicationId: communication.id }, 502, corsHeaders);
  }
});
