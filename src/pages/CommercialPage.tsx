import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { BriefcaseBusiness, Package, Plus } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { Field, inputCls } from '@/components/ui';

interface QuoteRow {
  id: string;
  quote_number: string;
  broker_name: string | null;
  pickup_city: string | null;
  delivery_city: string | null;
  quoted_amount: number;
  currency: 'USD' | 'CAD';
  status: string;
}

interface LocationRow {
  id: string;
  name: string;
  location_code: string;
  address: string | null;
  active: boolean;
}

interface ItemRow {
  id: string;
  sku: string;
  name: string;
  unit: string;
  active: boolean;
}

export default function CommercialPage() {
  const [tab, setTab] = useState<'quotes' | 'warehouse'>('quotes');
  const [quotes, setQuotes] = useState<QuoteRow[]>([]);
  const [locations, setLocations] = useState<LocationRow[]>([]);
  const [items, setItems] = useState<ItemRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [brokerName, setBrokerName] = useState('');
  const [pickupCity, setPickupCity] = useState('');
  const [deliveryCity, setDeliveryCity] = useState('');
  const [amount, setAmount] = useState('');
  const [currency, setCurrency] = useState<'USD' | 'CAD'>('USD');
  const [locationName, setLocationName] = useState('');
  const [locationCode, setLocationCode] = useState('');
  const [itemSku, setItemSku] = useState('');
  const [itemName, setItemName] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    const [quotesRes, locationsRes, itemsRes] = await Promise.all([
      supabase
        .from('quotes')
        .select('id,quote_number,broker_name,pickup_city,delivery_city,quoted_amount,currency,status')
        .order('created_at', { ascending: false }),
      supabase
        .from('warehouse_locations')
        .select('id,name,location_code,address,active')
        .order('name'),
      supabase
        .from('inventory_items')
        .select('id,sku,name,unit,active')
        .order('name'),
    ]);
    if (quotesRes.error || locationsRes.error || itemsRes.error) {
      setError('Could not load commercial data.');
    } else {
      setQuotes((quotesRes.data as QuoteRow[]) ?? []);
      setLocations((locationsRes.data as LocationRow[]) ?? []);
      setItems((itemsRes.data as ItemRow[]) ?? []);
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function createQuote(event: FormEvent) {
    event.preventDefault();
    const numericAmount = Number(amount);
    if (!brokerName.trim() || !Number.isFinite(numericAmount) || numericAmount < 0) {
      setError('Enter a broker and valid quote amount.');
      return;
    }
    const quoteNumber = `Q-${Date.now().toString().slice(-8)}`;
    const { error: err } = await supabase.from('quotes').insert({
      quote_number: quoteNumber,
      broker_name: brokerName.trim(),
      pickup_city: pickupCity.trim() || null,
      delivery_city: deliveryCity.trim() || null,
      quoted_amount: numericAmount,
      currency,
      status: 'Draft',
    });
    if (err) setError('Could not create the quote.');
    else {
      setBrokerName('');
      setPickupCity('');
      setDeliveryCity('');
      setAmount('');
      await load();
    }
  }

  async function createLocation(event: FormEvent) {
    event.preventDefault();
    if (!locationName.trim() || !locationCode.trim()) return;
    const { error: err } = await supabase.from('warehouse_locations').insert({
      name: locationName.trim(),
      location_code: locationCode.trim().toUpperCase(),
    });
    if (err) setError('Could not create warehouse location.');
    else {
      setLocationName('');
      setLocationCode('');
      await load();
    }
  }

  async function createItem(event: FormEvent) {
    event.preventDefault();
    if (!itemSku.trim() || !itemName.trim()) return;
    const { error: err } = await supabase.from('inventory_items').insert({
      sku: itemSku.trim().toUpperCase(),
      name: itemName.trim(),
      unit: 'each',
    });
    if (err) setError('Could not create inventory item.');
    else {
      setItemSku('');
      setItemName('');
      await load();
    }
  }

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-xl font-semibold text-gray-900">Commercial & Warehouse</h2>
        <p className="mt-1 text-sm text-gray-500">Manage broker quotes and warehouse inventory foundations.</p>
      </div>

      {error && <div className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</div>}

      <div className="inline-flex rounded-lg border border-gray-200 bg-white p-1">
        <button
          onClick={() => setTab('quotes')}
          className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium ${tab === 'quotes' ? 'bg-slate-900 text-white' : 'text-gray-600'}`}
        >
          <BriefcaseBusiness className="h-4 w-4" /> Quotes
        </button>
        <button
          onClick={() => setTab('warehouse')}
          className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium ${tab === 'warehouse' ? 'bg-slate-900 text-white' : 'text-gray-600'}`}
        >
          <Package className="h-4 w-4" /> Warehouse
        </button>
      </div>

      {loading ? (
        <div className="rounded-xl border border-gray-200 bg-white p-8 text-center text-sm text-gray-500">Loading…</div>
      ) : tab === 'quotes' ? (
        <div className="grid gap-4 lg:grid-cols-[1fr_340px]">
          <section className="overflow-hidden rounded-xl border border-gray-200 bg-white">
            <h3 className="border-b border-gray-100 px-4 py-3 text-sm font-semibold text-gray-900">Quotes</h3>
            {quotes.length === 0 ? (
              <p className="px-4 py-8 text-center text-sm text-gray-500">No quotes yet.</p>
            ) : (
              <ul className="divide-y divide-gray-100">
                {quotes.map((quote) => (
                  <li key={quote.id} className="flex items-center justify-between px-4 py-3 text-sm">
                    <div>
                      <p className="font-medium text-gray-900">{quote.quote_number} · {quote.broker_name || 'Broker'}</p>
                      <p className="text-xs text-gray-500">{quote.pickup_city || '—'} → {quote.delivery_city || '—'}</p>
                    </div>
                    <div className="text-right">
                      <p className="font-semibold text-gray-900">{quote.currency === 'CAD' ? 'C' : ''}${quote.quoted_amount.toFixed(2)}</p>
                      <p className="text-xs text-gray-500">{quote.status}</p>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
          <form onSubmit={createQuote} className="rounded-xl border border-gray-200 bg-white p-4">
            <h3 className="mb-3 text-sm font-semibold text-gray-900">Create draft quote</h3>
            <Field label="Broker">
              <input value={brokerName} onChange={(e) => setBrokerName(e.target.value)} className={inputCls} />
            </Field>
            <div className="mt-2 grid grid-cols-2 gap-2">
              <Field label="Pickup city">
                <input value={pickupCity} onChange={(e) => setPickupCity(e.target.value)} className={inputCls} />
              </Field>
              <Field label="Delivery city">
                <input value={deliveryCity} onChange={(e) => setDeliveryCity(e.target.value)} className={inputCls} />
              </Field>
            </div>
            <div className="mt-2 grid grid-cols-2 gap-2">
              <Field label="Amount">
                <input value={amount} onChange={(e) => setAmount(e.target.value)} type="number" min={0} step="0.01" className={inputCls} />
              </Field>
              <Field label="Currency">
                <select value={currency} onChange={(e) => setCurrency(e.target.value as 'USD' | 'CAD')} className={inputCls}>
                  <option>USD</option>
                  <option>CAD</option>
                </select>
              </Field>
            </div>
            <button className="mt-3 flex w-full items-center justify-center gap-1.5 rounded-lg bg-slate-900 px-3 py-2 text-sm font-medium text-white">
              <Plus className="h-4 w-4" /> Create quote
            </button>
          </form>
        </div>
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          <section className="rounded-xl border border-gray-200 bg-white p-4">
            <h3 className="mb-3 text-sm font-semibold text-gray-900">Warehouse locations</h3>
            <form onSubmit={createLocation} className="grid grid-cols-2 gap-2">
              <Field label="Name">
                <input value={locationName} onChange={(e) => setLocationName(e.target.value)} className={inputCls} />
              </Field>
              <Field label="Code">
                <input value={locationCode} onChange={(e) => setLocationCode(e.target.value)} className={inputCls} />
              </Field>
              <button className="col-span-2 rounded-lg bg-slate-900 px-3 py-2 text-sm font-medium text-white">Add location</button>
            </form>
            <ul className="mt-3 divide-y divide-gray-100">
              {locations.map((location) => (
                <li key={location.id} className="py-2 text-sm">
                  <span className="font-medium text-gray-900">{location.name}</span>
                  <span className="ml-2 text-xs text-gray-500">{location.location_code}</span>
                </li>
              ))}
            </ul>
          </section>
          <section className="rounded-xl border border-gray-200 bg-white p-4">
            <h3 className="mb-3 text-sm font-semibold text-gray-900">Inventory items</h3>
            <form onSubmit={createItem} className="grid grid-cols-2 gap-2">
              <Field label="SKU">
                <input value={itemSku} onChange={(e) => setItemSku(e.target.value)} className={inputCls} />
              </Field>
              <Field label="Name">
                <input value={itemName} onChange={(e) => setItemName(e.target.value)} className={inputCls} />
              </Field>
              <button className="col-span-2 rounded-lg bg-slate-900 px-3 py-2 text-sm font-medium text-white">Add item</button>
            </form>
            <ul className="mt-3 divide-y divide-gray-100">
              {items.map((item) => (
                <li key={item.id} className="py-2 text-sm">
                  <span className="font-medium text-gray-900">{item.name}</span>
                  <span className="ml-2 text-xs text-gray-500">{item.sku}</span>
                </li>
              ))}
            </ul>
          </section>
        </div>
      )}
    </div>
  );
}
