import type { ReactNode } from 'react';
import type {
  CarrierStatus,
  HomeCountry,
  TruckStatus,
} from '@/lib/types';

const badgeBase =
  'inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium whitespace-nowrap';

const dotByColor: Record<string, string> = {
  green: 'bg-green-500',
  blue: 'bg-blue-500',
  amber: 'bg-amber-500',
  red: 'bg-red-500',
  gray: 'bg-gray-400',
};

function Badge({
  color,
  children,
}: {
  color: 'green' | 'blue' | 'amber' | 'red' | 'gray';
  children: ReactNode;
}) {
  const styles: Record<string, string> = {
    green: 'bg-green-50 text-green-700 ring-1 ring-inset ring-green-600/20',
    blue: 'bg-blue-50 text-blue-700 ring-1 ring-inset ring-blue-600/20',
    amber: 'bg-amber-50 text-amber-800 ring-1 ring-inset ring-amber-600/25',
    red: 'bg-red-50 text-red-700 ring-1 ring-inset ring-red-600/20',
    gray: 'bg-gray-100 text-gray-600 ring-1 ring-inset ring-gray-500/20',
  };
  return (
    <span className={`${badgeBase} ${styles[color]}`}>
      <span className={`h-1.5 w-1.5 rounded-full ${dotByColor[color]}`} />
      {children}
    </span>
  );
}

export function CarrierStatusBadge({ status }: { status: CarrierStatus }) {
  if (status === 'active') return <Badge color="green">Active</Badge>;
  if (status === 'compliance_hold') return <Badge color="red">Compliance Hold</Badge>;
  return <Badge color="gray">Inactive</Badge>;
}

export function TruckStatusBadge({ status }: { status: TruckStatus }) {
  if (status === 'Available') return <Badge color="green">Available</Badge>;
  if (status === 'Dispatched') return <Badge color="blue">Dispatched</Badge>;
  if (status === 'Maintenance') return <Badge color="amber">Maintenance</Badge>;
  return <Badge color="gray">Home Time</Badge>;
}

export function CountryTag({ country }: { country: HomeCountry }) {
  return (
    <span
      className={`inline-flex items-center rounded px-1.5 py-0.5 text-xs font-bold tracking-wide ${
        country === 'CA'
          ? 'bg-red-100 text-red-800'
          : 'bg-blue-100 text-blue-800'
      }`}
      title={country === 'CA' ? 'Canada' : 'United States'}
    >
      {country}
    </span>
  );
}

export function InsuranceBadge({ level, days }: { level: string; days: number | null }) {
  if (level === 'expired')
    return <Badge color="red">Insurance expired{days !== null ? ` ${-days}d ago` : ''}</Badge>;
  if (level === 'expiring')
    return <Badge color="red">Insurance expires in {days}d</Badge>;
  if (level === 'warning')
    return <Badge color="amber">Insurance renews in {days}d</Badge>;
  return null;
}

export function FastCardBadge({ approved }: { approved: boolean }) {
  if (!approved) return <Badge color="red">No FAST card</Badge>;
  return <Badge color="green">FAST approved</Badge>;
}
