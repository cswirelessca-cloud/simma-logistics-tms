import { useCallback, useEffect, useRef, useState } from 'react';
import { Bell, CheckCheck, Loader2, Settings2 } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/lib/auth';

interface NotificationRow {
  id: string;
  title: string;
  body: string;
  link: string | null;
  is_read: boolean;
  created_at: string;
}

interface NotificationPreferences {
  in_app_enabled: boolean;
  email_enabled: boolean;
  sms_enabled: boolean;
  push_enabled: boolean;
  assignment_events: boolean;
  status_events: boolean;
  deadline_events: boolean;
  compliance_events: boolean;
}

export default function NotificationCenter() {
  const { profile } = useAuth();
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<NotificationRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [preferences, setPreferences] = useState<NotificationPreferences>({
    in_app_enabled: true,
    email_enabled: true,
    sms_enabled: false,
    push_enabled: false,
    assignment_events: true,
    status_events: true,
    deadline_events: true,
    compliance_events: true,
  });
  const rootRef = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    if (!profile) return;
    setLoading(true);
    const { data } = await supabase
      .from('notifications')
      .select('id,title,body,link,is_read,created_at')
      .eq('recipient_id', profile.id)
      .order('created_at', { ascending: false })
      .limit(25);
    setItems((data as NotificationRow[]) ?? []);
    setLoading(false);
  }, [profile]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    if (!profile) return;
    supabase
      .from('notification_preferences')
      .select('*')
      .eq('user_id', profile.id)
      .maybeSingle()
      .then(({ data }) => {
        if (data) setPreferences(data as NotificationPreferences);
      });
  }, [profile]);

  useEffect(() => {
    if (!profile) return;
    const channel = supabase
      .channel(`notifications:${profile.id}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'notifications',
          filter: `recipient_id=eq.${profile.id}`,
        },
        () => load()
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [profile, load]);

  useEffect(() => {
    function onPointerDown(event: MouseEvent) {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener('mousedown', onPointerDown);
    return () => document.removeEventListener('mousedown', onPointerDown);
  }, []);

  async function markRead(id: string) {
    await supabase
      .from('notifications')
      .update({ is_read: true })
      .eq('id', id);
    setItems((current) =>
      current.map((item) => item.id === id ? { ...item, is_read: true } : item)
    );
  }

  async function markAllRead() {
    if (!profile) return;
    await supabase
      .from('notifications')
      .update({ is_read: true })
      .eq('recipient_id', profile.id)
      .eq('is_read', false);
    setItems((current) => current.map((item) => ({ ...item, is_read: true })));
  }

  async function updatePreference<K extends keyof NotificationPreferences>(
    key: K,
    value: NotificationPreferences[K]
  ) {
    if (!profile) return;
    const next = { ...preferences, [key]: value };
    setPreferences(next);
    await supabase
      .from('notification_preferences')
      .upsert({ user_id: profile.id, ...next }, { onConflict: 'user_id' });
  }

  const unread = items.filter((item) => !item.is_read).length;

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        className="relative rounded-lg p-2 text-gray-500 hover:bg-gray-100 hover:text-gray-900"
        aria-label={`Notifications${unread ? `, ${unread} unread` : ''}`}
      >
        <Bell className="h-5 w-5" />
        {unread > 0 && (
          <span className="absolute right-1 top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-red-600 px-1 text-[10px] font-bold text-white">
            {unread > 99 ? '99+' : unread}
          </span>
        )}
      </button>

      {open && (
        <div className="absolute right-0 z-50 mt-2 w-[min(22rem,calc(100vw-2rem))] overflow-hidden rounded-xl border border-gray-200 bg-white shadow-xl">
          <div className="flex items-center justify-between border-b border-gray-100 px-4 py-3">
            <h2 className="text-sm font-semibold text-gray-900">Notifications</h2>
            <div className="flex items-center gap-3">
              {unread > 0 && (
              <button
                type="button"
                onClick={markAllRead}
                className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 hover:text-slate-900"
              >
                <CheckCheck className="h-3.5 w-3.5" />
                Mark all read
              </button>
              )}
              <button
                type="button"
                onClick={() => setShowSettings((value) => !value)}
                className="rounded-md p-1 text-gray-400 hover:bg-gray-100 hover:text-gray-700"
                aria-label="Notification preferences"
              >
                <Settings2 className="h-4 w-4" />
              </button>
            </div>
          </div>

          {showSettings && (
            <div className="border-b border-gray-100 bg-gray-50 px-4 py-3">
              <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-gray-500">
                Delivery
              </p>
              <div className="grid grid-cols-2 gap-2">
                {([
                  ['in_app_enabled', 'In app'],
                  ['email_enabled', 'Email'],
                  ['sms_enabled', 'SMS'],
                  ['push_enabled', 'Push'],
                ] as Array<[keyof NotificationPreferences, string]>).map(([key, label]) => (
                  <label key={key} className="flex items-center gap-2 text-xs text-gray-700">
                    <input
                      type="checkbox"
                      checked={Boolean(preferences[key])}
                      onChange={(event) => updatePreference(key, event.target.checked)}
                    />
                    {label}
                  </label>
                ))}
              </div>
              <p className="mb-2 mt-3 text-xs font-semibold uppercase tracking-wide text-gray-500">
                Events
              </p>
              <div className="grid grid-cols-2 gap-2">
                {([
                  ['assignment_events', 'Assignments'],
                  ['status_events', 'Status'],
                  ['deadline_events', 'Deadlines'],
                  ['compliance_events', 'Compliance'],
                ] as Array<[keyof NotificationPreferences, string]>).map(([key, label]) => (
                  <label key={key} className="flex items-center gap-2 text-xs text-gray-700">
                    <input
                      type="checkbox"
                      checked={Boolean(preferences[key])}
                      onChange={(event) => updatePreference(key, event.target.checked)}
                    />
                    {label}
                  </label>
                ))}
              </div>
            </div>
          )}

          <div className="max-h-96 overflow-y-auto">
            {loading ? (
              <div className="flex items-center justify-center py-8">
                <Loader2 className="h-5 w-5 animate-spin text-gray-400" />
              </div>
            ) : items.length === 0 ? (
              <p className="px-4 py-8 text-center text-sm text-gray-500">No notifications yet.</p>
            ) : (
              items.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => void markRead(item.id)}
                  className={`block w-full border-b border-gray-100 px-4 py-3 text-left last:border-b-0 ${
                    item.is_read ? 'bg-white' : 'bg-blue-50/60'
                  }`}
                >
                  <div className="flex items-start gap-2">
                    <span className={`mt-1 h-2 w-2 shrink-0 rounded-full ${item.is_read ? 'bg-transparent' : 'bg-blue-600'}`} />
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-gray-900">{item.title}</p>
                      <p className="mt-0.5 text-xs text-gray-600">{item.body}</p>
                      <p className="mt-1 text-[11px] text-gray-400">
                        {new Date(item.created_at).toLocaleString()}
                      </p>
                    </div>
                  </div>
                </button>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}
