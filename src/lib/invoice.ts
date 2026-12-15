// Invoice untuk customer Crown (acara, klinik, sponsor). Semua angka dalam Rupiah bulat.

export type InvoiceClient = {
  name: string;
  organization: string;
  phone: string;
  email: string;
  address: string;
};

export type InvoiceItem = {
  description: string;
  qty: number;
  unitPrice: number;
};

export type BankAccount = {
  id: string;
  bank: string;
  number: string;
  holder: string;
};

export type InvoicePayment = {
  id: string;
  date: string;
  amount: number;
  note: string;
};

export type InvoiceInput = {
  issueDate: string;
  dueDate: string;
  client: InvoiceClient;
  items: InvoiceItem[];
  discount: number;
  account: BankAccount;
  notes: string;
};

export type Invoice = InvoiceInput & {
  id: string;
  number: string;
  payments: InvoicePayment[];
  cancelled: boolean;
  createdByName?: string;
};

export type InvoiceSettings = {
  orgName: string;
  address: string;
  phone: string;
  email: string;
  signerName: string;
  signerTitle: string;
  defaultNotes: string;
  defaultDueDays: number;
  accounts: BankAccount[];
};

export type InvoiceStatus = "unpaid" | "partial" | "paid" | "overdue" | "cancelled";

export const INVOICE_PREFIX = "INV/CROWN";
export const MAX_ITEMS = 50;
export const MAX_AMOUNT = 10_000_000_000;

export const DEFAULT_SETTINGS: InvoiceSettings = {
  orgName: "Crown Allstar",
  address: "",
  phone: "",
  email: "",
  signerName: "",
  signerTitle: "Bendahara",
  defaultNotes: "Pembayaran via transfer ke rekening di atas. Mohon cantumkan nomor invoice pada berita transfer.",
  defaultDueDays: 7,
  accounts: [],
};

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function isValidDate(value: unknown): value is string {
  if (typeof value !== "string" || !DATE_RE.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function formatInvoiceNumber(year: number, month: number, seq: number): string {
  return `${INVOICE_PREFIX}/${year}/${String(month).padStart(2, "0")}/${String(seq).padStart(3, "0")}`;
}

export function lineTotal(item: InvoiceItem): number {
  return Math.round(item.qty * item.unitPrice);
}

export function invoiceTotals(invoice: Pick<InvoiceInput, "items" | "discount"> & { payments?: InvoicePayment[] }) {
  const subtotal = invoice.items.reduce((sum, item) => sum + lineTotal(item), 0);
  const discount = Math.min(Math.max(0, invoice.discount || 0), subtotal);
  const total = subtotal - discount;
  const paid = (invoice.payments ?? []).reduce((sum, p) => sum + p.amount, 0);
  return { subtotal, discount, total, paid, remaining: Math.max(0, total - paid) };
}

export function invoiceStatus(invoice: Invoice, today: string): InvoiceStatus {
  if (invoice.cancelled) return "cancelled";
  const { total, paid } = invoiceTotals(invoice);
  if (total > 0 && paid >= total) return "paid";
  if (invoice.dueDate < today) return "overdue";
  return paid > 0 ? "partial" : "unpaid";
}

export const STATUS_LABEL: Record<InvoiceStatus, string> = {
  unpaid: "Belum bayar",
  partial: "DP / sebagian",
  paid: "Lunas",
  overdue: "Lewat jatuh tempo",
  cancelled: "Dibatalkan",
};

export function formatRupiah(value: number): string {
  const sign = value < 0 ? "-" : "";
  return `${sign}Rp ${Math.abs(Math.round(value)).toLocaleString("id-ID")}`;
}

const MONTHS = ["Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "November", "Desember"];

export function formatDateId(date: string): string {
  if (!isValidDate(date)) return date;
  const [y, m, d] = date.split("-").map(Number);
  return `${d} ${MONTHS[m - 1]} ${y}`;
}

const UNITS = ["", "satu", "dua", "tiga", "empat", "lima", "enam", "tujuh", "delapan", "sembilan", "sepuluh", "sebelas"];

function spell(n: number): string {
  if (n < 12) return UNITS[n];
  if (n < 20) return `${spell(n - 10)} belas`;
  if (n < 100) return `${spell(Math.floor(n / 10))} puluh ${spell(n % 10)}`;
  if (n < 200) return `seratus ${spell(n - 100)}`;
  if (n < 1000) return `${spell(Math.floor(n / 100))} ratus ${spell(n % 100)}`;
  if (n < 2000) return `seribu ${spell(n - 1000)}`;
  if (n < 1_000_000) return `${spell(Math.floor(n / 1000))} ribu ${spell(n % 1000)}`;
  if (n < 1_000_000_000) return `${spell(Math.floor(n / 1_000_000))} juta ${spell(n % 1_000_000)}`;
  if (n < 1_000_000_000_000) return `${spell(Math.floor(n / 1_000_000_000))} miliar ${spell(n % 1_000_000_000)}`;
  return `${spell(Math.floor(n / 1_000_000_000_000))} triliun ${spell(n % 1_000_000_000_000)}`;
}

/** 1500000 -> "Satu juta lima ratus ribu rupiah" */
export function terbilang(value: number): string {
  const n = Math.round(Math.abs(value));
  const words = n === 0 ? "nol" : spell(n).replace(/\s+/g, " ").trim();
  return `${words.charAt(0).toUpperCase()}${words.slice(1)} rupiah`;
}

/** 08xx / +62 / 62 -> 62xx untuk wa.me; "" kalau tidak seperti nomor HP. */
export function waNumber(phone: string): string {
  const digits = phone.replace(/\D/g, "");
  if (digits.startsWith("62")) return digits.length >= 10 ? digits : "";
  if (digits.startsWith("0")) return digits.length >= 9 ? `62${digits.slice(1)}` : "";
  if (digits.startsWith("8")) return digits.length >= 8 ? `62${digits}` : "";
  return "";
}

export function whatsappText(invoice: Invoice, orgName: string): string {
  const { total, paid, remaining } = invoiceTotals(invoice);
  const lines = [
    `Halo ${invoice.client.name},`,
    "",
    `Berikut invoice dari ${orgName}:`,
    `No: ${invoice.number}`,
    `Total: ${formatRupiah(total)}`,
  ];
  if (paid > 0) lines.push(`Sudah dibayar: ${formatRupiah(paid)}`, `Sisa: ${formatRupiah(remaining)}`);
  lines.push(
    `Jatuh tempo: ${formatDateId(invoice.dueDate)}`,
    "",
    "Pembayaran ke:",
    `${invoice.account.bank} ${invoice.account.number}`,
    `a.n. ${invoice.account.holder}`,
    "",
    "Terima kasih.",
  );
  return lines.join("\n");
}

const str = (value: unknown, max: number) => (typeof value === "string" ? value.trim().slice(0, max) : "");

function wholeAmount(value: unknown): number | null {
  const n = typeof value === "string" ? Number(value) : value;
  if (typeof n !== "number" || !Number.isFinite(n) || n < 0 || n > MAX_AMOUNT) return null;
  return Math.round(n);
}

export function sanitizeAccount(raw: unknown): BankAccount | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const account = {
    id: str(r.id, 64) || cryptoId(),
    bank: str(r.bank, 60),
    number: str(r.number, 40),
    holder: str(r.holder, 100),
  };
  return account.bank && account.number && account.holder ? account : null;
}

function cryptoId(): string {
  return Math.random().toString(36).slice(2, 10);
}

type Result<T> = { ok: true; value: T } | { ok: false; error: string };

export function validateInvoiceInput(raw: unknown): Result<InvoiceInput> {
  if (!raw || typeof raw !== "object") return { ok: false, error: "Data tidak valid." };
  const r = raw as Record<string, unknown>;
  if (!isValidDate(r.issueDate)) return { ok: false, error: "Tanggal invoice tidak valid." };
  if (!isValidDate(r.dueDate)) return { ok: false, error: "Tanggal jatuh tempo tidak valid." };
  if (r.dueDate < r.issueDate) return { ok: false, error: "Jatuh tempo tidak boleh sebelum tanggal invoice." };

  const c = (r.client && typeof r.client === "object" ? r.client : {}) as Record<string, unknown>;
  const client: InvoiceClient = {
    name: str(c.name, 120),
    organization: str(c.organization, 120),
    phone: str(c.phone, 30),
    email: str(c.email, 120),
    address: str(c.address, 300),
  };
  if (!client.name) return { ok: false, error: "Nama client wajib diisi." };

  if (!Array.isArray(r.items) || r.items.length === 0) return { ok: false, error: "Minimal satu item." };
  if (r.items.length > MAX_ITEMS) return { ok: false, error: `Maksimal ${MAX_ITEMS} item.` };
  const items: InvoiceItem[] = [];
  for (const [i, rawItem] of r.items.entries()) {
    const it = (rawItem && typeof rawItem === "object" ? rawItem : {}) as Record<string, unknown>;
    const description = str(it.description, 300);
    const qty = typeof it.qty === "string" ? Number(it.qty) : it.qty;
    const unitPrice = wholeAmount(it.unitPrice);
    if (!description) return { ok: false, error: `Deskripsi item ${i + 1} wajib diisi.` };
    if (typeof qty !== "number" || !Number.isFinite(qty) || qty <= 0 || qty > 10_000) {
      return { ok: false, error: `Jumlah item ${i + 1} tidak valid.` };
    }
    if (unitPrice === null) return { ok: false, error: `Harga item ${i + 1} tidak valid.` };
    items.push({ description, qty: Math.round(qty * 100) / 100, unitPrice });
  }

  const discount = wholeAmount(r.discount ?? 0);
  if (discount === null) return { ok: false, error: "Diskon tidak valid." };
  const { subtotal } = invoiceTotals({ items, discount: 0 });
  if (discount > subtotal) return { ok: false, error: "Diskon melebihi subtotal." };
  if (subtotal > MAX_AMOUNT) return { ok: false, error: "Total terlalu besar." };

  const account = sanitizeAccount(r.account);
  if (!account) return { ok: false, error: "Pilih rekening tujuan pembayaran." };

  return {
    ok: true,
    value: { issueDate: r.issueDate, dueDate: r.dueDate, client, items, discount, account, notes: str(r.notes, 2000) },
  };
}

export function validatePayment(raw: unknown, remaining: number): Result<Omit<InvoicePayment, "id">> {
  if (!raw || typeof raw !== "object") return { ok: false, error: "Data pembayaran tidak valid." };
  const r = raw as Record<string, unknown>;
  if (!isValidDate(r.date)) return { ok: false, error: "Tanggal pembayaran tidak valid." };
  const amount = wholeAmount(r.amount);
  if (!amount) return { ok: false, error: "Nominal pembayaran tidak valid." };
  if (amount > remaining) return { ok: false, error: `Nominal melebihi sisa tagihan (${formatRupiah(remaining)}).` };
  return { ok: true, value: { date: r.date, amount, note: str(r.note, 200) } };
}

export function validateSettings(raw: unknown): Result<InvoiceSettings> {
  if (!raw || typeof raw !== "object") return { ok: false, error: "Data tidak valid." };
  const r = raw as Record<string, unknown>;
  const orgName = str(r.orgName, 120);
  if (!orgName) return { ok: false, error: "Nama organisasi wajib diisi." };
  const days = Number(r.defaultDueDays);
  if (!Number.isInteger(days) || days < 0 || days > 365) return { ok: false, error: "Jatuh tempo default harus 0–365 hari." };
  const rawAccounts = Array.isArray(r.accounts) ? r.accounts.slice(0, 10) : [];
  const accounts: BankAccount[] = [];
  for (const a of rawAccounts) {
    const account = sanitizeAccount(a);
    if (!account) return { ok: false, error: "Lengkapi bank, nomor rekening, dan atas nama untuk tiap rekening." };
    accounts.push(account);
  }
  return {
    ok: true,
    value: {
      orgName,
      address: str(r.address, 300),
      phone: str(r.phone, 30),
      email: str(r.email, 120),
      signerName: str(r.signerName, 100),
      signerTitle: str(r.signerTitle, 60),
      defaultNotes: str(r.defaultNotes, 2000),
      defaultDueDays: days,
      accounts,
    },
  };
}
