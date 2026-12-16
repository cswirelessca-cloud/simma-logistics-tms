import type { Carrier, Driver, Load } from '@/lib/types';

export type FinanceStatus = 'draft' | 'issued' | 'paid' | 'void';

export interface CarrierInvoice {
  id: string;
  carrier_id: string;
  invoice_number: string;
  currency: 'USD' | 'CAD';
  total_dispatch_fee: number;
  load_count: number;
  load_numbers: string;
  status: FinanceStatus;
  period_start: string | null;
  period_end: string | null;
  paid_at: string | null;
  voided_at: string | null;
  voided_by: string | null;
  void_reason: string | null;
  created_at: string;
}

export interface DriverSettlement {
  id: string;
  driver_id: string;
  settlement_number: string;
  currency: 'USD' | 'CAD';
  load_count: number;
  load_numbers: string;
  base_pay: number;
  additions: number;
  additions_note: string | null;
  deductions: number;
  deductions_note: string | null;
  net_pay: number;
  status: FinanceStatus;
  paid_at: string | null;
  voided_at: string | null;
  voided_by: string | null;
  void_reason: string | null;
  created_at: string;
}

export function dispatchFee(load: Load, carrier: Carrier): number {
  return (load.gross_rate * carrier.dispatch_fee_percent) / 100;
}

export function driverBasePay(load: Load, driver: Driver): number {
  if (driver.pay_type === 'per_mile') return load.loaded_miles * driver.pay_rate;
  return (load.gross_rate * driver.pay_rate) / 100;
}

// Downloads rows as a CSV file the browser saves directly; QuickBooks can import this format.
export function downloadCsv(filename: string, rows: (string | number)[][]) {
  const csv = rows
    .map((row) =>
      row
        .map((cell) => {
          const s = String(cell ?? '');
          return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
        })
        .join(',')
    )
    .join('\r\n');
  const blob = new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}
