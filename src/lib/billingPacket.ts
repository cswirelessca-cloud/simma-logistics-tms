import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { supabase } from '@/lib/supabase';
import { getStorageObjectPath } from '@/lib/storageDocuments';
import type { Load, LoadDocument } from '@/lib/types';

export interface BillingPacketExpense {
  expense_type: string;
  amount: number;
  currency: 'USD' | 'CAD';
  receipt_path: string | null;
  approved_for_billing: boolean;
}

async function downloadPrivateFile(path: string): Promise<{ bytes: Uint8Array; contentType: string }> {
  const filePath = getStorageObjectPath(path);
  if (!filePath) {
    throw new Error('A billing packet document is not stored in private load storage.');
  }
  const { data: signed, error: signedError } = await supabase.storage
    .from('load-documents')
    .createSignedUrl(filePath, 300);
  if (signedError || !signed) throw new Error(signedError?.message || 'Could not create a secure document link.');
  const response = await fetch(signed.signedUrl);
  if (!response.ok) throw new Error(`Could not download a packet document (HTTP ${response.status}).`);
  return {
    bytes: new Uint8Array(await response.arrayBuffer()),
    contentType: response.headers.get('content-type')?.split(';')[0] ?? '',
  };
}

async function appendDocument(pdf: PDFDocument, title: string, path: string) {
  const { bytes, contentType } = await downloadPrivateFile(path);
  const extension = path.split('.').pop()?.toLowerCase();
  if (contentType === 'application/pdf' || extension === 'pdf') {
    let source: PDFDocument;
    try {
      source = await PDFDocument.load(bytes);
    } catch {
      throw new Error(`${title} is not a readable PDF.`);
    }
    const pages = await pdf.copyPages(source, source.getPageIndices());
    pages.forEach((page) => pdf.addPage(page));
    return;
  }

  let image;
  if (contentType === 'image/jpeg' || extension === 'jpg' || extension === 'jpeg') {
    image = await pdf.embedJpg(bytes);
  } else if (contentType === 'image/png' || extension === 'png') {
    image = await pdf.embedPng(bytes);
  } else {
    throw new Error(`${title} must be a PDF, JPEG, or PNG to include in the packet.`);
  }

  const page = pdf.addPage([612, 792]);
  const margin = 30;
  const titleFont = await pdf.embedFont(StandardFonts.HelveticaBold);
  page.drawText(title, { x: margin, y: 762, size: 12, font: titleFont, color: rgb(0.12, 0.16, 0.22) });
  const scale = Math.min((612 - margin * 2) / image.width, (720 - margin) / image.height);
  const width = image.width * scale;
  const height = image.height * scale;
  page.drawImage(image, {
    x: (612 - width) / 2,
    y: 20 + (720 - height) / 2,
    width,
    height,
  });
}

export async function buildBillingPacket(
  load: Load,
  documents: LoadDocument[],
  expenses: BillingPacketExpense[]
): Promise<Uint8Array> {
  const required = ['Rate Confirmation', 'BOL', 'Signed POD'] as const;
  for (const type of required) {
    if (!documents.some((document) => document.doc_type === type && document.verified && document.file_url)) {
      throw new Error(`Verified ${type} is required before generating the billing packet.`);
    }
  }

  const approvedExpenses = expenses.filter((expense) =>
    expense.approved_for_billing && ['Detention', 'Lumper'].includes(expense.expense_type)
  );
  if (approvedExpenses.some((expense) => !expense.receipt_path)) {
    throw new Error('An approved detention/lumper expense is missing its receipt.');
  }

  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const cover = pdf.addPage([612, 792]);
  const margin = 48;
  cover.drawText('Carrier Billing Packet', {
    x: margin,
    y: 730,
    size: 22,
    font: bold,
    color: rgb(0.08, 0.12, 0.2),
  });
  cover.drawText(`Load ${load.load_number}`, { x: margin, y: 694, size: 15, font: bold });
  cover.drawText(`${load.corridor} - ${load.broker_name ?? 'Broker not recorded'}`, {
    x: margin,
    y: 670,
    size: 11,
    font,
    color: rgb(0.3, 0.34, 0.4),
  });
  cover.drawText(`Prepared ${new Date().toLocaleString()}`, {
    x: margin,
    y: 650,
    size: 9,
    font,
    color: rgb(0.4, 0.43, 0.48),
  });
  cover.drawText('Included documents', { x: margin, y: 610, size: 12, font: bold });

  const packetDocs = documents.filter((document) => document.verified && document.file_url);
  const lines = [
    ...packetDocs.map((document) => document.doc_type),
    ...approvedExpenses.map((expense) => `${expense.expense_type} receipt - ${expense.currency} ${expense.amount.toFixed(2)}`),
  ];
  lines.forEach((line, index) => {
    const pageIndex = Math.floor(index / 30);
    const lineIndex = index % 30;
    if (pageIndex > 0 && !pdf.getPages()[pageIndex]) {
      const continuation = pdf.addPage([612, 792]);
      continuation.drawText('Carrier Billing Packet (continued)', {
        x: margin,
        y: 760,
        size: 12,
        font: bold,
      });
    }
    const targetPage = pageIndex === 0 ? cover : pdf.getPages()[pageIndex];
    targetPage.drawText(`- ${line}`, {
      x: margin + 8,
      y: (pageIndex === 0 ? 586 : 726) - lineIndex * 18,
      size: 10,
      font,
      color: rgb(0.18, 0.22, 0.28),
    });
  });

  for (const document of packetDocs) {
    if (document.file_url) await appendDocument(pdf, document.doc_type, document.file_url);
  }
  for (const expense of approvedExpenses) {
    if (expense.receipt_path) await appendDocument(pdf, `${expense.expense_type} receipt`, expense.receipt_path);
  }
  return pdf.save();
}
