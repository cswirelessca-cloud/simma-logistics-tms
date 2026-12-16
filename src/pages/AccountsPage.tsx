import { useCallback, useEffect, useMemo, useState } from 'react';
import { UserCog, Search, Loader2, ShieldCheck, ShieldOff, Link2, Unlink } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/lib/auth';
import type { Role, UserProfile, Driver } from '@/lib/types';
import { Modal, inputCls } from '@/components/ui';

const ROLES: Role[] = ['admin', 'dispatcher', 'driver'];

const rolePill: Record<Role, string> = {
  admin: 'bg-slate-900 text-white',
  dispatcher: 'bg-blue-50 text-blue-700 ring-1 ring-inset ring-blue-600/20',
  driver: 'bg-gray-100 text-gray-700 ring-1 ring-inset ring-gray-500/20',
};

// Admin-only screen: review every account, change its role, and
// enable/disable access. New sign-ups start as drivers and are promoted here.
export default function AccountsPage() {
  const { profile: me } = useAuth();
  const [accounts, setAccounts] = useState<UserProfile[]>([]);
  const [drivers, setDrivers] = useState<Driver[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [roleTarget, setRoleTarget] = useState<UserProfile | null>(null);
  const [disableTarget, setDisableTarget] = useState<UserProfile | null>(null);
  const [linkTarget, setLinkTarget] = useState<UserProfile | null>(null);
  const [selectedDriverId, setSelectedDriverId] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    const [accountsRes, driversRes] = await Promise.all([
      supabase.from('user_profiles').select('*').order('created_at', { ascending: false }),
      supabase.from('drivers').select('*').order('full_name'),
    ]);
    if (accountsRes.error || driversRes.error) {
      setError('Could not load accounts. Please refresh.');
    } else {
      setAccounts((accountsRes.data as UserProfile[]) ?? []);
      setDrivers((driversRes.data as Driver[]) ?? []);
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    if (me?.role === 'admin') load();
    else setLoading(false);
  }, [load, me]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return accounts;
    return accounts.filter(
      (a) =>
        a.full_name.toLowerCase().includes(q) ||
        (a.email ?? '').toLowerCase().includes(q) ||
        a.role.includes(q)
    );
  }, [accounts, search]);

  async function changeRole(user: UserProfile, role: Role) {
    setBusyId(user.id);
    setError(null);
    const { error: err } = await supabase.rpc('set_user_role', {
      p_user: user.id,
      p_role: role,
    });
    setBusyId(null);
    if (err) {
      setError('Could not change the role. Try again.');
      return;
    }
    setRoleTarget(null);
    load();
  }

  async function setActive(user: UserProfile, active: boolean) {
    setBusyId(user.id);
    setError(null);
    const { error: err } = await supabase.rpc('set_user_active', {
      p_user: user.id,
      p_active: active,
    });
    setBusyId(null);
    if (err) {
      setError('Could not update the account. Try again.');
      return;
    }
    setDisableTarget(null);
    load();
  }

  async function linkDriver(user: UserProfile) {
    if (!selectedDriverId) return;
    setBusyId(user.id);
    setError(null);

    const { error: rpcError } = await supabase.rpc('link_driver_account', {
      p_user: user.id,
      p_driver: selectedDriverId,
    });

    if (rpcError && rpcError.code === 'PGRST202') {
      const { error: clearError } = await supabase
        .from('drivers')
        .update({ user_id: null })
        .eq('user_id', user.id);

      if (!clearError) {
        const { error: linkError } = await supabase
          .from('drivers')
          .update({ user_id: user.id })
          .eq('id', selectedDriverId);

        if (linkError) {
          setError(linkError.message || 'Could not link the driver account.');
        }
      } else {
        setError(clearError.message || 'Could not update the driver account.');
      }

      setBusyId(null);
      if (!clearError && selectedDriverId) {
        const linkedCheck = await supabase
          .from('drivers')
          .select('id')
          .eq('id', selectedDriverId)
          .eq('user_id', user.id)
          .maybeSingle();
        if (linkedCheck.error) {
          setError(linkedCheck.error.message || 'Could not verify the driver link.');
        } else if (!linkedCheck.data) {
          setError('Could not verify the driver link.');
        } else {
          setLinkTarget(null);
          setSelectedDriverId('');
          load();
          return;
        }
      }
      return;
    }

    setBusyId(null);
    if (rpcError) {
      setError(rpcError.message || 'Could not link the driver account.');
      return;
    }
    setLinkTarget(null);
    setSelectedDriverId('');
    load();
  }

  async function unlinkDriver(user: UserProfile) {
    setBusyId(user.id);
    setError(null);

    const { error: rpcError } = await supabase.rpc('unlink_driver_account', {
      p_user: user.id,
    });

    if (rpcError?.code === 'PGRST202') {
      const { error: unlinkError } = await supabase
        .from('drivers')
        .update({ user_id: null })
        .eq('user_id', user.id);

      setBusyId(null);
      if (unlinkError) {
        setError(unlinkError.message || 'Could not unlink the driver account.');
        return;
      }
      load();
      return;
    }

    setBusyId(null);
    if (rpcError) {
      setError(rpcError.message || 'Could not unlink the driver account.');
      return;
    }
    load();
  }

  if (me?.role !== 'admin') {
    return (
      <div className="rounded-xl border border-gray-200 bg-white p-8 text-center text-sm text-gray-500">
        Only admins can manage accounts.
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-xl font-semibold text-gray-900">Account Management</h2>
        <p className="mt-1 text-sm text-gray-500">
          Review every account, set roles, and enable or disable access. New sign-ups start as
          Drivers and can be promoted here. Drivers use the same sign-in page as staff; link each
          active driver account to its fleet record before assigning loads.
        </p>
      </div>

      {error && <div className="rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div>}

      <div className="relative max-w-sm">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search name, email, or role…"
          className={`${inputCls} pl-9`}
        />
      </div>

      <div className="overflow-hidden rounded-xl border border-gray-200 bg-white">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[720px] text-left text-sm">
            <thead className="bg-gray-50 text-xs uppercase tracking-wide text-gray-500">
              <tr>
                <th className="px-4 py-2.5 font-medium">Name</th>
                <th className="px-4 py-2.5 font-medium">Email</th>
                <th className="px-4 py-2.5 font-medium">Role</th>
                <th className="px-4 py-2.5 font-medium">Driver Record</th>
                <th className="px-4 py-2.5 font-medium">Status</th>
                <th className="px-4 py-2.5 font-medium">Joined</th>
                <th className="px-4 py-2.5 font-medium" />
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {loading && (
                <tr><td colSpan={7} className="px-4 py-8 text-center text-gray-500">Loading…</td></tr>
              )}
              {!loading && filtered.length === 0 && (
                <tr><td colSpan={7} className="px-4 py-8 text-center text-gray-500">No accounts match.</td></tr>
              )}
              {filtered.map((a) => (
                <tr key={a.id} className={`hover:bg-gray-50 ${a.is_active ? '' : 'opacity-60'}`}>
                  <td className="px-4 py-3 font-medium text-gray-900">
                    {a.full_name || '—'}
                    {a.id === me.id && (
                      <span className="ml-2 text-xs font-normal text-gray-400">(you)</span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-gray-600">{a.email ?? '—'}</td>
                  <td className="px-4 py-3">
                    <span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-medium capitalize ${rolePill[a.role]}`}>
                      {a.role}
                    </span>
                  </td>
                  <td className="px-4 py-3">
                    {(() => {
                      const linkedDriver = drivers.find((driver) => driver.user_id === a.id);
                      return linkedDriver ? (
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-gray-700">{linkedDriver.full_name}</span>
                          {a.role === 'driver' && (
                            <button
                              onClick={() => unlinkDriver(a)}
                              disabled={busyId === a.id}
                              className="rounded-lg p-1.5 text-red-500 hover:bg-red-50 disabled:opacity-50"
                              title="Unlink driver record"
                            >
                              <Unlink className="h-4 w-4" />
                            </button>
                          )}
                        </div>
                      ) : a.role === 'driver' ? (
                        <button
                          onClick={() => {
                            setLinkTarget(a);
                            setSelectedDriverId('');
                          }}
                          disabled={busyId === a.id}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-gray-300 px-2.5 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50"
                        >
                          <Link2 className="h-3.5 w-3.5" /> Link driver
                        </button>
                      ) : (
                        <span className="text-xs text-gray-400">Not applicable</span>
                      );
                    })()}
                  </td>
                  <td className="px-4 py-3">
                    <span
                      className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-medium ${
                        a.is_active
                          ? 'bg-green-50 text-green-700 ring-1 ring-inset ring-green-600/20'
                          : 'bg-red-50 text-red-700 ring-1 ring-inset ring-red-600/20'
                      }`}
                    >
                      {a.is_active ? 'Active' : 'Disabled'}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-gray-600">
                    {new Date(a.created_at).toLocaleDateString()}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <div className="flex items-center justify-end gap-1.5">
                      <button
                        onClick={() => setRoleTarget(a)}
                        disabled={busyId === a.id}
                        className="rounded-lg p-1.5 text-gray-400 hover:bg-gray-100 hover:text-gray-600 disabled:opacity-50"
                        title="Change role"
                      >
                        <UserCog className="h-4 w-4" />
                      </button>
                      {a.id !== me.id && (
                        a.is_active ? (
                          <button
                            onClick={() => setDisableTarget(a)}
                            disabled={busyId === a.id}
                            className="rounded-lg p-1.5 text-red-500 hover:bg-red-50 disabled:opacity-50"
                            title="Disable account"
                          >
                            <ShieldOff className="h-4 w-4" />
                          </button>
                        ) : (
                          <button
                            onClick={() => setActive(a, true)}
                            disabled={busyId === a.id}
                            className="rounded-lg p-1.5 text-green-600 hover:bg-green-50 disabled:opacity-50"
                            title="Enable account"
                          >
                            <ShieldCheck className="h-4 w-4" />
                          </button>
                        )
                      )}
                      {busyId === a.id && <Loader2 className="h-4 w-4 animate-spin text-gray-400" />}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {roleTarget && (
        <Modal open onClose={() => setRoleTarget(null)} title={`Change role — ${roleTarget.full_name || 'account'}`}>
          <div className="space-y-2">
            {ROLES.map((r) => (
              <button
                key={r}
                onClick={() => changeRole(roleTarget, r)}
                disabled={busyId === roleTarget.id || roleTarget.role === r}
                className={`flex w-full items-center justify-between rounded-lg border px-4 py-3 text-left text-sm font-medium transition-colors disabled:opacity-50 ${
                  roleTarget.role === r
                    ? 'border-slate-900 bg-slate-50 text-gray-900'
                    : 'border-gray-200 text-gray-700 hover:border-slate-400 hover:bg-gray-50'
                }`}
              >
                <span className="capitalize">{r}</span>
                {r === 'driver' && (
                  <span className="text-xs font-normal text-gray-400">Sees only their own loads</span>
                )}
                {r === 'dispatcher' && (
                  <span className="text-xs font-normal text-gray-400">Runs dispatch and finance</span>
                )}
                {r === 'admin' && (
                  <span className="text-xs font-normal text-gray-400">Full control, accounts included</span>
                )}
              </button>
            ))}
          </div>
        </Modal>
      )}

      {disableTarget && (
        <Modal open onClose={() => setDisableTarget(null)} title="Disable account">
          <p className="text-sm text-gray-600">
            Disable <span className="font-semibold">{disableTarget.full_name || disableTarget.email}</span>?
            They will be signed out and lose all access until re-enabled. Their data is kept.
          </p>
          <div className="mt-4 flex justify-end gap-2">
            <button onClick={() => setDisableTarget(null)} className="rounded-lg border border-gray-300 px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50">
              Cancel
            </button>
            <button
              onClick={() => setActive(disableTarget, false)}
              disabled={busyId === disableTarget.id}
              className="rounded-lg bg-red-600 px-4 py-2 text-sm font-medium text-white hover:bg-red-700 disabled:opacity-50"
            >
              Disable
            </button>
          </div>
        </Modal>
      )}

      {linkTarget && (
        <Modal open onClose={() => setLinkTarget(null)} title={`Link driver — ${linkTarget.full_name || linkTarget.email}`}>
          <div className="space-y-3">
            <p className="text-sm text-gray-600">
              Select the fleet driver record that belongs to this login account.
            </p>
            <select
              value={selectedDriverId}
              onChange={(e) => setSelectedDriverId(e.target.value)}
              className={inputCls}
            >
              <option value="">Select a driver record</option>
              {drivers
                .filter((driver) => !driver.user_id || driver.user_id === linkTarget.id)
                .map((driver) => (
                  <option key={driver.id} value={driver.id}>{driver.full_name}</option>
                ))}
            </select>
            <div className="flex justify-end gap-2">
              <button
                onClick={() => setLinkTarget(null)}
                className="rounded-lg border border-gray-300 px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50"
              >
                Cancel
              </button>
              <button
                onClick={() => linkDriver(linkTarget)}
                disabled={!selectedDriverId || busyId === linkTarget.id}
                className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-50"
              >
                Link account
              </button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
