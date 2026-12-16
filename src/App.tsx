import { AuthProvider, useAuth } from '@/lib/auth';
import ErrorBoundary from '@/components/ErrorBoundary';
import AuthScreen from '@/components/AuthScreen';
import AppShell from '@/components/AppShell';
import { lazy, Suspense, useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { clearOfflineActions, getOfflineActions } from '@/lib/offlineQueue';

const Dashboard = lazy(() => import('@/pages/Dashboard'));
const FleetPage = lazy(() => import('@/pages/FleetPage'));
const DispatchBoard = lazy(() => import('@/pages/DispatchBoard'));
const DriverView = lazy(() => import('@/pages/DriverView'));
const FinancePage = lazy(() => import('@/pages/FinancePage'));
const LoadsPage = lazy(() => import('@/pages/LoadsPage'));
const CompliancePage = lazy(() => import('@/pages/CompliancePage'));
const AccountsPage = lazy(() => import('@/pages/AccountsPage'));
const PlatformPage = lazy(() => import('@/pages/PlatformPage'));
const CommercialPage = lazy(() => import('@/pages/CommercialPage'));
const CrossBorderPage = lazy(() => import('@/pages/CrossBorderPage'));

function OfflineActionSync() {
  useEffect(() => {
    async function flush() {
      if (!navigator.onLine) return;
      const actions = getOfflineActions();
      if (actions.length === 0) return;
      const remaining = [];

      for (const action of actions) {
        try {
          if (action.kind === 'gps_position') {
            const { error } = await supabase.from('gps_positions').insert(action.payload);
            if (error) remaining.push(action);
          } else if (action.kind === 'trip_expense') {
            const { error } = await supabase.from('load_expenses').insert(action.payload);
            if (error) remaining.push(action);
          } else if (action.kind === 'load_status') {
            const { error } = await supabase.rpc('advance_load_status', {
              p_load_id: action.payload.loadId,
              p_new_status: action.payload.nextStatus,
            });
            if (error) remaining.push(action);
          }
        } catch {
          remaining.push(action);
        }
      }

      if (remaining.length === 0) clearOfflineActions();
      else localStorage.setItem('simma-tms-offline-actions', JSON.stringify(remaining));
    }

    flush();
    window.addEventListener('online', flush);
    return () => window.removeEventListener('online', flush);
  }, []);

  return null;
}

function Shell() {
  const { session, profile, loading } = useAuth();
  const [page, setPage] = useState('dashboard');
  const [rolePreview, setRolePreview] = useState<'dispatcher' | 'driver' | null>(null);

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-gray-100">
        <p className="text-sm text-gray-500">Loading…</p>
      </div>
    );
  }

  if (!session) return <AuthScreen />;

  const effectiveRole = rolePreview ?? profile?.role;
  const isDriverExperience = effectiveRole === 'driver';

  return (
    <AppShell
      page={page}
      onNavigate={setPage}
      rolePreview={rolePreview}
      onPreviewRole={setRolePreview}
    >
      <Suspense
        fallback={
          <div className="flex min-h-40 items-center justify-center text-sm text-gray-500">
            Loading section…
          </div>
        }
      >
        {isDriverExperience ? (
          <DriverView
            previewDriverId={rolePreview === 'driver' ? 'b1000000-0000-0000-0000-000000000001' : undefined}
            readOnly={rolePreview === 'driver'}
          />
        ) : (
          <>
            {page === 'dashboard' && <Dashboard />}
            {page === 'fleet' && <FleetPage />}
            {page === 'drivers' && <FleetPage />}
            {page === 'dispatch' && <DispatchBoard />}
            {page === 'crossborder' && <CrossBorderPage />}
            {page === 'finance' && <FinancePage />}
            {page === 'loads' && <LoadsPage />}
            {page === 'compliance' && <CompliancePage />}
            {page === 'accounts' && <AccountsPage />}
            {page === 'platform' && <PlatformPage />}
            {page === 'commercial' && <CommercialPage />}
          </>
        )}
      </Suspense>
      {!profile && (
        <div className="rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-800">
          Your profile is still being set up. Some features may be unavailable.
        </div>
      )}
    </AppShell>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <AuthProvider>
        <OfflineActionSync />
        <Shell />
      </AuthProvider>
    </ErrorBoundary>
  );
}
