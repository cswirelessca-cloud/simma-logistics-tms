import { useMemo, useState } from 'react';
import { Mail } from 'lucide-react';
import { Field, inputCls } from '@/components/ui';

interface LineItem {
  label: string;
  amount: string;
}

// Composes a clean invoice email and opens the user's email client pre-filled
// (mailto). Works on desktop and mobile without any extra service.
export default function EmailInvoiceModal({
  invoiceNumber,
  to,
  currency,
  lineItems,
  total,
  notes,
  onClose,
}: {
  invoiceNumber: string;
  to: string;
  currency: string;
  lineItems: LineItem[];
  total: string;
  notes?: string;
  onClose: () => void;
}) {
  const [recipient, setRecipient] = useState(to);
  const [cc, setCc] = useState('');
  const [body, setBody] = useState(
    `Hello,\n\nPlease find the summary of invoice ${invoiceNumber} below.\n\n` +
      lineItems.map((li) => `• ${li.label}: ${li.amount}`).join('\n') +
      `\n\nTotal due: ${total}\n` +
      (notes ? `\n${notes}\n` : '') +
      `\nSupporting documents (signed POD, rate confirmation) are available on request — reply to this email and we will send them over.\n\nThank you,\nSimma Logistics CrossBorder Dispatch System`
  );
  const [copied, setCopied] = useState(false);

  const mailto = useMemo(() => {
    const subject = `Invoice ${invoiceNumber} — ${total} due`;
    const params = new URLSearchParams();
    if (cc.trim()) params.set('cc', cc.trim());
    params.set('subject', subject);
    params.set('body', body);
    return `mailto:${encodeURIComponent(recipient.trim())}?${params.toString()}`;
  }, [recipient, cc, body, invoiceNumber, total]);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-gray-900/50 p-4">
      <div className="max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-xl bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-gray-200 px-5 py-4">
          <h2 className="flex items-center gap-2 text-base font-semibold text-gray-900">
            <Mail className="h-4 w-4" /> Send Invoice via Email
          </h2>
          <button onClick={onClose} className="rounded-lg p-1.5 text-gray-400 hover:bg-gray-100 hover:text-gray-600" aria-label="Close">
            ✕
          </button>
        </div>

        <div className="space-y-3 px-5 py-4">
          <Field label="To">
            <input
              type="email"
              required
              value={recipient}
              onChange={(e) => setRecipient(e.target.value)}
              className={inputCls}
              placeholder="accounting@carrier.com"
            />
          </Field>
          <Field label="Cc (optional)">
            <input type="email" value={cc} onChange={(e) => setCc(e.target.value)} className={inputCls} />
          </Field>
          <Field label={`Email summary (${currency})`}>
            <textarea
              rows={12}
              value={body}
              onChange={(e) => setBody(e.target.value)}
              className={`${inputCls} font-mono text-xs`}
            />
          </Field>
          <p className="text-xs text-gray-400">
            Sends through your own email app with everything pre-filled, so a copy stays in your Sent folder.
          </p>
        </div>

        <div className="flex justify-end gap-2 border-t border-gray-200 px-5 py-4">
          <button
            onClick={async () => {
              await navigator.clipboard.writeText(body);
              setCopied(true);
              setTimeout(() => setCopied(false), 2000);
            }}
            className="rounded-lg border border-gray-300 px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50"
          >
            {copied ? 'Copied!' : 'Copy text'}
          </button>
          <a
            href={mailto}
            onClick={onClose}
            className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800"
          >
            Open Email App
          </a>
        </div>
      </div>
    </div>
  );
}
