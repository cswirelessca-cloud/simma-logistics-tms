import { Wifi, WifiOff } from 'lucide-react';
import { useOnlineStatus } from '@/lib/useOnlineStatus';

// Persistent network badge for the top bar; red when the device loses signal.
export default function ConnectionBadge() {
  const online = useOnlineStatus();

  if (online) {
    return (
      <span
        className="inline-flex items-center gap-1.5 rounded-full bg-green-50 px-2.5 py-1 text-xs font-medium text-green-700 ring-1 ring-inset ring-green-600/20"
        title="Connected — data syncs normally"
      >
        <Wifi className="h-3.5 w-3.5" /> Online
      </span>
    );
  }

  return (
    <span
      className="inline-flex animate-pulse items-center gap-1.5 rounded-full bg-red-50 px-2.5 py-1 text-xs font-semibold text-red-700 ring-1 ring-inset ring-red-600/20"
      role="alert"
      title="No connection — statuses and uploads will fail until signal returns"
    >
      <WifiOff className="h-3.5 w-3.5" /> Offline
    </span>
  );
}
