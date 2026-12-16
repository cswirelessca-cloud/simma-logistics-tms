import { useCallback, useEffect, useState } from 'react';
import { Receipt, Upload, CheckCircle2, Loader2, Trash2 } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/lib/auth';
import { Field, inputCls } from '@/components/ui';
import { queueOfflineAction } from '@/lib/offlineQueue';

export interface LoadExpense {
  id: string;
  load_id: string;
  expense_type: 'Lumper' | 'Scale' | 'Tolls' | 'Fuel' | 'Repair' | 'Detention';
  amount: number;
  receipt_path: string | null;
  reimbursable_by_broker: boolean;
  synced_to_settlement: boolean;
  approved_for_billing: boolean;
  created_at: string;
}

const EXPENSE_TYPES = ['Lumper', 'Scale', 'Tolls', 'Fuel', 'Repair', 'Detention'] as const;

// Trip Expenses section: drivers log out-of-pocket costs with receipt photos;
// non-broker expenses flow into the next driver settlement.
export default function TripExpenses({
  loadId,
  onChanged,
  readOnly = false,
}: {
  loadId: string;
  onChanged?: () => void;
  readOnly?: boolean;
}) {
  const { profile } = useAuth();
  const [expenses, setExpenses] = useState<LoadExpense[]>([]);
  const [type, setType] = useState<(typeof EXPENSE_TYPES)[number]>('Lumper');
  const [amount, setAmount] = useState('');
  const [broker, setBroker] = useState(false);
  const [receipt, setReceipt] = useState<File | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const { data, error: err } = await supabase
      .from('load_expenses')
      .select('*')
      .eq('load_id', loadId)
      .order('created_at', { ascending: true });
    if (!err) setExpenses((data as LoadExpense[]) ?? []);
  }, [loadId]);

  useEffect(() => {
    load();
    const channel = supabase
      .channel(`load-expenses-${loadId}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'load_expenses',
          filter: `load_id=eq.${loadId}`,
        },
        () => load()
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [load, loadId]);

  async function add() {
    const amt = Number(amount);
    if (!amt || amt <= 0) {
      setError('Enter a valid amount.');
      return;
    }
    setSaving(true);
    setError(null);
    let receiptPath: string | null = null;
    if (receipt) {
      if (!navigator.onLine) {
        setError('Receipt uploads require a connection. Add the expense without a receipt, or reconnect and try again.');
        setSaving(false);
        return;
      }
      const ext = receipt.name.split('.').pop() || 'bin';
      const path = `${loadId}/expense_${type}_${Date.now()}.${ext}`;
      const { error: upErr } = await supabase.storage
        .from('load-documents')
        .upload(path, receipt, { upsert: false });
      if (upErr) {
        setError('Receipt could not be uploaded. Try again.');
        setSaving(false);
        return;
      }
      receiptPath = path;
    }
    const expensePayload = {
      load_id: loadId,
      expense_type: type,
      amount: Math.round(amt * 100) / 100,
      receipt_path: receiptPath,
      reimbursable_by_broker: broker,
    };
    if (!navigator.onLine) {
      queueOfflineAction({ kind: 'trip_expense', payload: expensePayload });
      setAmount('');
      setReceipt(null);
      setBroker(false);
      setSaving(false);
      setError('Expense saved offline. It will sync when you reconnect.');
      return;
    }
    const { error: insErr } = await supabase.from('load_expenses').insert(expensePayload);
    if (insErr) {
      // Remove the orphaned receipt so storage doesn't collect dead files
      if (receiptPath) {
        await supabase.storage.from('load-documents').remove([receiptPath]);
      }
      setError('Could not save the expense. Try again.');
      setSaving(false);
      return;
    }
    setAmount('');
    setReceipt(null);
    setBroker(false);
    setSaving(false);
    load();
    onChanged?.();
  }

  async function remove(id: string) {
    const { error: deleteError } = await supabase.from('load_expenses').delete().eq('id', id);
    if (deleteError) {
      setError(deleteError.message);
      return;
    }
    load();
    onChanged?.();
  }

  async function approveForBilling(expense: LoadExpense, approved: boolean) {
    setError(null);
    const { error: approvalError } = await supabase.rpc('approve_load_expense_for_billing', {
      p_expense_id: expense.id,
      p_approved: approved,
    });
    if (approvalError) {
      setError(approvalError.message);
      return;
    }
    load();
    onChanged?.();
  }

  async function openReceipt(path: string) {
    const { data, error: signedError } = await supabase.storage
      .from('load-documents')
      .createSignedUrl(path, 300);
    if (signedError || !data) {
      setError(signedError?.message || 'Could not open the receipt.');
      return;
    }
    window.open(data.signedUrl, '_blank', 'noopener,noreferrer');
  }

  const total = expenses.reduce((s, e) => s + e.amount, 0);
  const brokerOwed = expenses.filter((e) => e.reimbursable_by_broker).reduce((s, e) => s + e.amount, 0);
  const isDriver = profile?.role === 'driver';

  if (readOnly) {
    return (
      <div>
        <p className="mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-gray-400">
          <Receipt className="h-3.5 w-3.5" /> Trip Expenses (view only)
        </p>
        {expenses.length === 0 ? (
          <p className="text-sm text-gray-400">No expenses logged.</p>
        ) : (
          <ul className="divide-y divide-gray-100 rounded-xl border border-gray-200 bg-white">
            {expenses.map((e) => (
              <li key={e.id} className="px-3 py-2 text-sm text-gray-900">
                {e.expense_type} — ${e.amount.toFixed(2)}
                {e.reimbursable_by_broker && (
                  <span className="ml-2 rounded-full bg-blue-50 px-2 py-0.5 text-[10px] font-medium text-blue-700">
                    Broker reimburses
                  </span>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    );
  }

  return (
    <div>
      <p className="mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-gray-400">
        <Receipt className="h-3.5 w-3.5" /> Trip Expenses
      </p>

      <div className="rounded-xl border border-gray-200 bg-gray-50 p-3">
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <Field label="Type">
            <select value={type} onChange={(e) => setType(e.target.value as (typeof EXPENSE_TYPES)[number])} className={inputCls}>
              {EXPENSE_TYPES.map((t) => <option key={t}>{t}</option>)}
            </select>
          </Field>
          <Field label="Amount ($)">
            <input type="number" min={0} step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} className={inputCls} placeholder="0.00" />
          </Field>
          <Field label="Broker reimburses?">
            <select value={broker ? 'yes' : 'no'} onChange={(e) => setBroker(e.target.value === 'yes')} className={inputCls}>
              <option value="no">No — driver reimbursed</option>
              <option value="yes">Yes — broker pays</option>
            </select>
          </Field>
          <Field label="Receipt photo">
            <label className="flex h-[38px] cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-gray-300 bg-white px-2 text-xs font-medium text-gray-600 hover:bg-gray-50">
              {receipt ? <CheckCircle2 className="h-3.5 w-3.5 text-green-600" /> : <Upload className="h-3.5 w-3.5" />}
              {receipt ? 'Attached' : 'Attach'}
              <input
                type="file"
                accept="image/jpeg,image/png,application/pdf"
                className="hidden"
                onChange={(e) => {
                  setReceipt(e.target.files?.[0] ?? null);
                  e.target.value = '';
                }}
              />
            </label>
          </Field>
        </div>
        <button
          onClick={add}
          disabled={saving}
          className="mt-2 inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-slate-900 px-3 py-2 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-50"
        >
          {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
          Add Expense
        </button>
        {error && <p className="mt-2 rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700">{error}</p>}
      </div>

      {expenses.length > 0 && (
        <ul className="mt-2 divide-y divide-gray-100 rounded-xl border border-gray-200 bg-white">
          {expenses.map((e) => (
            <li key={e.id} className="flex items-center justify-between gap-2 px-3 py-2 text-sm">
              <div className="min-w-0">
                <p className="font-medium text-gray-900">
                  {e.expense_type} — ${e.amount.toFixed(2)}
                  {e.reimbursable_by_broker && (
                    <span className="ml-2 rounded-full bg-blue-50 px-2 py-0.5 text-[10px] font-medium text-blue-700">
                      Broker reimburses
                    </span>
                  )}
                  {e.synced_to_settlement && (
                    <span className="ml-1.5 rounded-full bg-green-50 px-2 py-0.5 text-[10px] font-medium text-green-700">
                      In settlement
                    </span>
                  )}
                  {e.approved_for_billing && (
                    <span className="ml-1.5 rounded-full bg-green-50 px-2 py-0.5 text-[10px] font-medium text-green-700">
                      Approved for billing
                    </span>
                  )}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                {e.receipt_path && (
                  <button onClick={() => { if (e.receipt_path) openReceipt(e.receipt_path); }} className="rounded-lg px-2 py-1 text-xs text-blue-700 hover:bg-blue-50">
                    Receipt
                  </button>
                )}
                {(profile?.role === 'admin' || profile?.role === 'dispatcher') &&
                  ['Detention', 'Lumper'].includes(e.expense_type) && (
                    <button
                      onClick={() => approveForBilling(e, !e.approved_for_billing)}
                      disabled={!e.receipt_path}
                      className="rounded-lg border border-gray-300 px-2 py-1 text-xs text-gray-700 disabled:opacity-40"
                      title={!e.receipt_path ? 'A receipt is required for billing approval' : undefined}
                    >
                      {e.approved_for_billing ? 'Revoke approval' : 'Approve billing'}
                    </button>
                  )}
                {profile && (profile.role === 'admin' || profile.role === 'dispatcher') && (
                  <button
                    onClick={() => remove(e.id)}
                    className="rounded-lg p-1.5 text-red-500 hover:bg-red-50"
                    title="Delete expense"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            </li>
          ))}
          <li className="flex justify-between px-3 py-2 text-sm font-semibold text-gray-900">
            <span>Total</span>
            <span>
              ${total.toFixed(2)}
              {brokerOwed > 0 && (
                <span className="ml-2 text-xs font-normal text-gray-500">(${brokerOwed.toFixed(2)} via broker)</span>
              )}
            </span>
          </li>
        </ul>
      )}
      {isDriver && expenses.length === 0 && (
        <p className="mt-2 text-[11px] text-gray-400">
          Non-broker expenses are added to your next settlement automatically.
        </p>
      )}
    </div>
  );
}
