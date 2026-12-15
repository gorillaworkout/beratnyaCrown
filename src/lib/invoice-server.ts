import type { DocumentSnapshot } from "firebase-admin/firestore";
import { DEFAULT_SETTINGS, type Invoice, type InvoiceSettings } from "@/lib/invoice";

export const INVOICES = "crown-invoices";
export const INVOICE_SETTINGS_DOC = "crown-invoice-settings/default";
export const ADMIN_ONLY = "Hanya admin yang boleh mengelola invoice.";

const millis = (value: unknown) =>
  value && typeof value === "object" && "toMillis" in value ? (value as { toMillis: () => number }).toMillis() : null;

export function invoiceFromDoc(doc: DocumentSnapshot): Invoice & { createdAt: number | null; updatedAt: number | null } {
  const d = doc.data() ?? {};
  return {
    id: doc.id,
    number: d.number,
    issueDate: d.issueDate,
    dueDate: d.dueDate,
    client: d.client,
    items: d.items ?? [],
    discount: d.discount ?? 0,
    account: d.account,
    notes: d.notes ?? "",
    payments: d.payments ?? [],
    cancelled: Boolean(d.cancelled),
    createdByName: d.createdByName,
    createdAt: millis(d.createdAt),
    updatedAt: millis(d.updatedAt),
  };
}

export function settingsFromData(data: Record<string, unknown> | undefined): InvoiceSettings {
  return { ...DEFAULT_SETTINGS, ...(data ?? {}) } as InvoiceSettings;
}
