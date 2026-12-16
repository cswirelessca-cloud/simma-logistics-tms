import { useState, type ReactNode } from 'react';
import {
  LayoutDashboard,
  Truck,
  Users,
  ClipboardList,
  Route,
  ShieldCheck,
  DollarSign,
  UserCog,
  LogOut,
  Menu,
  X,
  Settings2,
  BriefcaseBusiness,
  Flag,
} from 'lucide-react';
import { useAuth } from '@/lib/auth';
import ConnectionBadge from '@/components/ConnectionBadge';
import NotificationCenter from '@/components/NotificationCenter';
import type { Role } from '@/lib/types';

const roleLabel: Record<Role, string> = {
  admin: 'Admin',
  dispatcher: 'Dispatcher',
  driver: 'Driver',
};

interface NavItem {
  id: string;
  label: string;
  icon: typeof LayoutDashboard;
  enabled: boolean;
}

export default function AppShell({
  page,
  onNavigate,
  rolePreview,
  onPreviewRole,
  children,
}: {
  page: string;
  onNavigate: (id: string) => void;
  rolePreview?: 'dispatcher' | 'driver' | null;
  onPreviewRole: (role: 'dispatcher' | 'driver' | null) => void;
  children: ReactNode;
}) {
  const { profile, signOut } = useAuth();
  const [mobileOpen, setMobileOpen] = useState(false);
  const isDriverView = profile?.role === 'driver' || rolePreview === 'driver';

  const navItems: NavItem[] = [
    { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard, enabled: true },
    { id: 'fleet', label: 'Fleet & Carriers', icon: Truck, enabled: true },
    { id: 'drivers', label: 'Drivers', icon: Users, enabled: true },
    { id: 'dispatch', label: 'Dispatch Board', icon: Route, enabled: true },
    { id: 'crossborder', label: 'Cross-Border Ops', icon: Flag, enabled: true },
    { id: 'finance', label: 'Finance & Settlements', icon: DollarSign, enabled: true },
    { id: 'loads', label: 'Loads', icon: ClipboardList, enabled: true },
    { id: 'compliance', label: 'Compliance', icon: ShieldCheck, enabled: true },
    { id: 'accounts', label: 'Accounts', icon: UserCog, enabled: true },
    { id: 'platform', label: 'Platform & Integrations', icon: Settings2, enabled: true },
    { id: 'commercial', label: 'Commercial & Warehouse', icon: BriefcaseBusiness, enabled: true },
  ];

  const sidebar = (
    <div className="flex h-full flex-col bg-slate-900">
      <div className="px-4 py-5">
        <div className="flex h-14 w-full items-center justify-center rounded-xl bg-white p-1.5">
          <img
            src="/Simma_Logistics.png"
            alt="Simma Logistics"
            className="max-h-full w-full object-contain"
          />
        </div>
        <p className="mt-3 text-center text-sm font-semibold text-white">CrossBorder Dispatch System</p>
      </div>

      <nav className="mt-4 flex-1 space-y-1 overflow-y-auto px-3">
        {navItems
          .filter(() => !isDriverView)
          .filter((item) =>
            !['accounts', 'platform'].includes(item.id) ||
            profile?.role === 'admin'
          )
          .filter((item) =>
            item.id !== 'commercial' ||
            profile?.role === 'admin' ||
            profile?.role === 'dispatcher'
          )
          .filter((item) =>
            item.id !== 'crossborder' ||
            profile?.role === 'admin' ||
            profile?.role === 'dispatcher'
          )
          .map((item) => {
          const active = page === item.id && item.enabled;
          return (
            <button
              key={item.id}
              onClick={() => {
                if (!item.enabled) return;
                onNavigate(item.id);
                setMobileOpen(false);
              }}
              disabled={!item.enabled}
              className={`flex w-full items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
                active
                  ? 'bg-white/10 text-white'
                  : item.enabled
                    ? 'text-slate-300 hover:bg-white/5 hover:text-white'
                    : 'cursor-not-allowed text-slate-600'
              }`}
              title={item.enabled ? item.label : `${item.label} — coming soon`}
            >
              <item.icon className="h-4 w-4" />
              {item.label}
              {!item.enabled && (
                <span className="ml-auto text-[10px] uppercase text-slate-600">
                  Soon
                </span>
              )}
            </button>
          );
        })}
      </nav>

      <div className="border-t border-white/10 p-4">
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-full bg-white/10 text-sm font-semibold text-white">
            {(profile?.full_name || '?').charAt(0).toUpperCase()}
          </div>
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-medium text-white">
              {profile?.full_name || 'Account'}
            </p>
            <p className="text-xs text-slate-400">
              {profile ? roleLabel[profile.role] : ''}
            </p>
          </div>
          <button
            onClick={signOut}
            className="rounded-lg p-2 text-slate-400 hover:bg-white/10 hover:text-white"
            title="Sign out"
          >
            <LogOut className="h-4 w-4" />
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-gray-100">
      {!isDriverView && (
        <div className="hidden lg:block fixed inset-y-0 left-0 w-60">{sidebar}</div>
      )}

      {!isDriverView && mobileOpen && (
        <div className="fixed inset-0 z-40 lg:hidden">
          <div
            className="absolute inset-0 bg-gray-900/50"
            onClick={() => setMobileOpen(false)}
          />
          <div className="absolute inset-y-0 left-0 w-64">{sidebar}</div>
        </div>
      )}

      <div className={isDriverView ? '' : 'lg:pl-60'}>
        <header className="sticky top-0 z-30 flex items-center gap-3 border-b border-gray-200 bg-white px-4 py-3 lg:px-8">
          {!isDriverView && (
            <button
              className="rounded-lg p-2 text-gray-500 hover:bg-gray-100 lg:hidden"
              onClick={() => setMobileOpen((v) => !v)}
              aria-label="Toggle menu"
            >
              {mobileOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
            </button>
          )}
          <h1 className="text-base font-semibold text-gray-900">
            {isDriverView ? 'Driver View' : navItems.find((n) => n.id === page)?.label ?? 'Dashboard'}
          </h1>
          <div className="ml-auto flex items-center gap-3">
            <ConnectionBadge />
            <NotificationCenter />
            {profile?.role === 'driver' && (
              <button
                onClick={signOut}
                className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium text-gray-600 hover:bg-gray-100 hover:text-gray-900"
                title="Sign out"
              >
                <LogOut className="h-4 w-4" />
                <span>Sign out</span>
              </button>
            )}
            {profile?.role === 'admin' && (
              <div className="flex items-center gap-2">
                <span className="hidden text-xs text-gray-400 sm:block">Preview as</span>
                <div className="inline-flex rounded-lg border border-gray-200 bg-gray-50 p-0.5">
                  {(['dispatcher', 'driver'] as const).map((r) => (
                    <button
                      key={r}
                      onClick={() => onPreviewRole(rolePreview === r ? null : r)}
                      className={`rounded-md px-2.5 py-1 text-xs font-medium capitalize transition-colors ${
                        rolePreview === r
                          ? 'bg-slate-900 text-white'
                          : 'text-gray-600 hover:text-gray-900'
                      }`}
                    >
                      {r}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        </header>

        <main className="p-4 lg:p-8">{children}</main>
      </div>
    </div>
  );
}
