import type { LoadStatus } from '@/lib/types';

export function loadStatusBadgeCls(status: LoadStatus): string {
  const styles: Record<LoadStatus, string> = {
    Quoted: 'bg-gray-100 text-gray-700 ring-1 ring-inset ring-gray-500/20',
    Booked: 'bg-blue-50 text-blue-700 ring-1 ring-inset ring-blue-600/20',
    'At Pickup': 'bg-amber-50 text-amber-800 ring-1 ring-inset ring-amber-600/25',
    'In Transit': 'bg-blue-50 text-blue-700 ring-1 ring-inset ring-blue-600/20',
    'At Pre-Border Stop': 'bg-amber-50 text-amber-800 ring-1 ring-inset ring-amber-600/25',
    'At Border': 'bg-red-50 text-red-700 ring-1 ring-inset ring-red-600/20',
    'Crossed Border': 'bg-indigo-50 text-indigo-700 ring-1 ring-inset ring-indigo-600/20',
    Delivered: 'bg-green-50 text-green-700 ring-1 ring-inset ring-green-600/20',
    'POD Uploaded': 'bg-green-50 text-green-700 ring-1 ring-inset ring-green-600/20',
    Invoiced: 'bg-slate-800 text-white',
  };
  return `inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium whitespace-nowrap ${styles[status]}`;
}

export function loadStatusDotCls(status: LoadStatus): string {
  const dots: Record<LoadStatus, string> = {
    Quoted: 'bg-gray-400',
    Booked: 'bg-blue-500',
    'At Pickup': 'bg-amber-500',
    'In Transit': 'bg-blue-500',
    'At Pre-Border Stop': 'bg-amber-500',
    'At Border': 'bg-red-500',
    'Crossed Border': 'bg-indigo-500',
    Delivered: 'bg-green-500',
    'POD Uploaded': 'bg-green-500',
    Invoiced: 'bg-slate-900',
  };
  return dots[status];
}

export function formatMoney(
  amount: number,
  currency: 'USD' | 'CAD'
): string {
  return `${currency === 'CAD' ? 'C' : ''}$${amount.toLocaleString('en-US', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  })}`;
}
