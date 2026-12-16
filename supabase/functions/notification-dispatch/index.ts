import { createClient } from 'npm:@supabase/supabase-js@2';

const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const resendApiKey = Deno.env.get('RESEND_API_KEY');
const resendFrom = Deno.env.get('RESEND_FROM');

function respond(body: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

Deno.serve(async (request) => {
  if (request.method !== 'POST') return respond({ error: 'Method not allowed' }, 405);
  if (request.headers.get('Authorization') !== `Bearer ${serviceRoleKey}`) {
    return respond({ error: 'Not authorized' }, 401);
  }

  const supabase = createClient(supabaseUrl, serviceRoleKey);
  const { data: jobs, error } = await supabase
    .from('notification_jobs')
    .select('*')
    .eq('status', 'pending')
    .order('created_at', { ascending: true })
    .limit(50);

  if (error) return respond({ error: 'Could not load notification jobs' }, 500);

  let sent = 0;
  let failed = 0;

  for (const job of jobs ?? []) {
    const attempts = Number(job.attempts) + 1;
    const { data: claimed, error: claimError } = await supabase
      .from('notification_jobs')
      .update({
        status: 'sending',
        attempts,
        claim_started_at: new Date().toISOString(),
        last_error: null,
      })
      .eq('id', job.id)
      .eq('status', 'pending')
      .select('id')
      .maybeSingle();

    if (claimError) {
      console.error('Could not claim notification job', job.id, claimError.message);
      failed += 1;
      continue;
    }
    if (!claimed) continue;

    try {
      if (job.channel !== 'email' || !job.destination) {
        throw new Error(`Unsupported channel or missing destination: ${job.channel}`);
      }
      if (!resendApiKey || !resendFrom) {
        throw new Error('RESEND_API_KEY and RESEND_FROM must be configured');
      }

      const response = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${resendApiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: resendFrom,
          to: [job.destination],
          subject: job.subject || 'Simma Logistics notification',
          text: job.body,
        }),
      });

      if (!response.ok) {
        throw new Error(`Email provider returned HTTP ${response.status}`);
      }

      const { error: saveError } = await supabase
        .from('notification_jobs')
        .update({
          status: 'sent',
          sent_at: new Date().toISOString(),
          claim_started_at: null,
          last_error: null,
        })
        .eq('id', job.id)
        .eq('status', 'sending');

      if (saveError) {
        console.error('Provider accepted notification but status update failed', job.id, saveError.message);
        failed += 1;
        continue;
      }
      sent += 1;
    } catch (jobError) {
      const message = jobError instanceof Error ? jobError.message : String(jobError);
      const { error: saveError } = await supabase
        .from('notification_jobs')
        .update({
          status: attempts >= 3 ? 'failed' : 'pending',
          claim_started_at: null,
          last_error: message,
        })
        .eq('id', job.id)
        .eq('status', 'sending');
      if (saveError) console.error('Could not save notification failure', job.id, saveError.message);
      failed += 1;
    }
  }

  return respond({ sent, failed });
});
