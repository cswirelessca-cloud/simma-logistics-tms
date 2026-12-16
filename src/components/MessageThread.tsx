import { useCallback, useEffect, useRef, useState } from 'react';
import { MessageSquare, Send } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/lib/auth';

export interface LoadMessage {
  id: string;
  load_id: string;
  sender_id: string;
  sender_name: string;
  sender_role: 'admin' | 'dispatcher' | 'driver';
  body: string;
  created_at: string;
}

export default function MessageThread({ loadId }: { loadId: string }) {
  const { profile } = useAuth();
  const [messages, setMessages] = useState<LoadMessage[]>([]);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const bottomRef = useRef<HTMLDivElement>(null);

  const scrollToEnd = useCallback(() => {
    bottomRef.current?.scrollIntoView({ block: 'end' });
  }, []);

  useEffect(() => {
    let channel: ReturnType<typeof supabase.channel> | null = null;

    (async () => {
      const { data, error: fetchErr } = await supabase
        .from('load_messages')
        .select('*')
        .eq('load_id', loadId)
        .order('created_at', { ascending: true });
      if (fetchErr) {
        setError('Could not load messages.');
        return;
      }
      setMessages(data as LoadMessage[]);
      scrollToEnd();

      channel = supabase
        .channel(`load-messages-${loadId}`)
        .on(
          'postgres_changes',
          {
            event: 'INSERT',
            schema: 'public',
            table: 'load_messages',
            filter: `load_id=eq.${loadId}`,
          },
          (payload) => {
            const msg = payload.new as LoadMessage;
            setMessages((prev) =>
              prev.some((m) => m.id === msg.id) ? prev : [...prev, msg]
            );
            scrollToEnd();
          }
        )
        .subscribe();
    })();

    return () => {
      if (channel) supabase.removeChannel(channel);
    };
  }, [loadId, scrollToEnd]);

  async function send() {
    const body = draft.trim();
    if (!body || !profile) return;
    setSending(true);
    setError(null);
    const { error: sendErr } = await supabase.from('load_messages').insert({
      load_id: loadId,
      sender_name: profile.full_name || 'Unknown',
      sender_role: profile.role,
      body,
    });
    if (sendErr) setError('Message could not be sent. Check your connection.');
    else setDraft('');
    setSending(false);
  }

  return (
    <div>
      <p className="mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-gray-400">
        <MessageSquare className="h-3.5 w-3.5" /> Messages
      </p>
      <div className="max-h-56 space-y-2 overflow-y-auto rounded-xl bg-gray-50 p-3">
        {messages.length === 0 && (
          <p className="py-4 text-center text-xs text-gray-400">
            No messages yet. Dispatch and the driver can talk here.
          </p>
        )}
        {messages.map((m) => {
          const mine = profile && m.sender_id === profile.id;
          return (
            <div key={m.id} className={`flex ${mine ? 'justify-end' : 'justify-start'}`}>
              <div
                className={`max-w-[80%] rounded-2xl px-3 py-2 text-sm ${
                  mine
                    ? 'rounded-br-sm bg-slate-900 text-white'
                    : 'rounded-bl-sm bg-white text-gray-900 ring-1 ring-gray-200'
                }`}
              >
                {!mine && (
                  <p className="text-[11px] font-semibold text-slate-500">
                    {m.sender_name}
                    <span className="ml-1 font-normal text-slate-400 capitalize">({m.sender_role})</span>
                  </p>
                )}
                <p className="whitespace-pre-wrap break-words">{m.body}</p>
                <p className={`mt-0.5 text-[10px] ${mine ? 'text-slate-400' : 'text-gray-400'}`}>
                  {new Date(m.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                </p>
              </div>
            </div>
          );
        })}
        <div ref={bottomRef} />
      </div>
      <div className="mt-2 flex gap-2">
        <input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              send();
            }
          }}
          placeholder="Type a message…"
          maxLength={4000}
          className="min-w-0 flex-1 rounded-xl border border-gray-300 px-3 py-2 text-sm text-gray-900 placeholder-gray-400 focus:border-slate-800 focus:outline-none focus:ring-2 focus:ring-slate-800/20"
        />
        <button
          onClick={send}
          disabled={sending || !draft.trim()}
          aria-label="Send message"
          className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-slate-900 text-white hover:bg-slate-800 disabled:opacity-40"
        >
          <Send className="h-4 w-4" />
        </button>
      </div>
      {error && <p className="mt-2 rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700">{error}</p>}
    </div>
  );
}
