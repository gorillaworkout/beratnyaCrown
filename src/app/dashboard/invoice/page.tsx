"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowLeft, Ban, Copy, FileText, MessageCircle, Pencil, Plus, Printer, RotateCcw, Search, Settings, Trash2, Wallet } from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import { bearerHeaders } from "@/lib/client-auth";
import { jakartaDateString } from "@/lib/jakarta-date";
import { newRequestId } from "@/lib/savings-client";
import {
  DEFAULT_SETTINGS,
  STATUS_LABEL,
  addDays,
  formatDateId,
  formatRupiah,
  invoiceStatus,
  invoiceTotals,
  terbilang,
  waNumber,
  whatsappText,
  type BankAccount,
  type Invoice,
  type InvoiceInput,
  type InvoiceSettings,
  type InvoiceStatus,
} from "@/lib/invoice";
import { InvoicePaper } from "@/components/invoice/invoice-paper";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

type View = { kind: "list" } | { kind: "form"; editing: Invoice | null } | { kind: "view"; id: string } | { kind: "settings" };

type ItemDraft = { description: string; qty: string; unitPrice: string };
type FormDraft = {
  issueDate: string;
  dueDate: string;
  client: InvoiceInput["client"];
  items: ItemDraft[];
  discount: string;
  accountId: string;
  notes: string;
};

const field = "border-border bg-black/40";
const STATUS_STYLE: Record<InvoiceStatus, string> = {
  unpaid: "bg-amber-500/15 text-warning border-warning/30",
  partial: "bg-sky-500/15 text-sky-300 border-sky-500/30",
  paid: "bg-emerald-500/15 text-success border-success/30",
  overdue: "bg-rose-500/15 text-[#F0606E] border-ribbon/40",
  cancelled: "bg-slate-500/15 text-muted-foreground border-slate-500/30",
};

const emptyItem = (): ItemDraft => ({ description: "", qty: "1", unitPrice: "" });

function draftFrom(settings: InvoiceSettings, source: Invoice | null, duplicate: boolean): FormDraft {
  const today = jakartaDateString();
  if (source) {
    const keepDates = !duplicate;
    return {
      issueDate: keepDates ? source.issueDate : today,
      dueDate: keepDates ? source.dueDate : addDays(today, settings.defaultDueDays),
      client: { ...source.client },
      items: source.items.map((it) => ({ description: it.description, qty: String(it.qty), unitPrice: String(it.unitPrice) })),
      discount: source.discount ? String(source.discount) : "",
      accountId: settings.accounts.find((a) => a.number === source.account.number)?.id ?? (keepDates ? "__current" : settings.accounts[0]?.id ?? ""),
      notes: source.notes,
    };
  }
  return {
    issueDate: today,
    dueDate: addDays(today, settings.defaultDueDays),
    client: { name: "", organization: "", phone: "", email: "", address: "" },
    items: [emptyItem()],
    discount: "",
    accountId: settings.accounts[0]?.id ?? "",
    notes: settings.defaultNotes,
  };
}

function Field({ label, children, hint }: { label: string; children: React.ReactNode; hint?: string }) {
  return (
    <label className="block space-y-1">
      <span className="text-xs font-medium text-muted-foreground">{label}</span>
      {children}
      {hint && <span className="block text-[11px] text-subtle">{hint}</span>}
    </label>
  );
}

function StatusBadge({ status }: { status: InvoiceStatus }) {
  return <span className={`inline-flex rounded-full border px-2 py-0.5 text-[11px] font-semibold ${STATUS_STYLE[status]}`}>{STATUS_LABEL[status]}</span>;
}

export default function InvoicePage() {
  const { user, isAdmin } = useAuth();
  const [view, setView] = useState<View>({ kind: "list" });
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [settings, setSettings] = useState<InvoiceSettings>(DEFAULT_SETTINGS);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [toast, setToast] = useState<{ tone: "success" | "error"; message: string } | null>(null);
  const today = jakartaDateString();

  const api = useCallback(
    async (url: string, init: RequestInit = {}) => {
      const response = await fetch(url, { ...init, headers: await bearerHeaders(user) });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "Terjadi kesalahan.");
      return data;
    },
    [user],
  );

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 3500);
    return () => clearTimeout(t);
  }, [toast]);

  useEffect(() => {
    if (!isAdmin || !user) return;
    let cancelled = false;
    Promise.all([api("/api/invoices"), api("/api/invoice-settings")])
      .then(([list, s]) => {
        if (cancelled) return;
        setInvoices(list.invoices);
        setSettings(s.settings);
      })
      .catch((e: Error) => !cancelled && setLoadError(e.message))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [api, isAdmin, user]);

  const upsert = (invoice: Invoice) =>
    setInvoices((list) => (list.some((i) => i.id === invoice.id) ? list.map((i) => (i.id === invoice.id ? invoice : i)) : [invoice, ...list]));

  if (!isAdmin) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-black p-4 text-foreground">
        <p className="text-subtle">Akses ditolak. Halaman ini hanya untuk Administrator.</p>
      </main>
    );
  }

  const current = view.kind === "view" ? invoices.find((i) => i.id === view.id) : undefined;

  return (
    <main className="min-h-screen p-3 text-foreground sm:p-6 lg:p-8 print:min-h-0 print:bg-none print:bg-white print:p-0">
      <div className="mx-auto max-w-5xl space-y-6 print:max-w-none print:space-y-0">
        <header className="flex flex-wrap items-center justify-between gap-3 pt-2 print:hidden">
          <div className="flex items-center gap-3">
            <div className="rounded-xl p-2.5 shadow-violet-500/20">
              <FileText className="h-5 w-5 text-foreground sm:h-6 sm:w-6" />
            </div>
            <div>
              <h1 className="display text-4xl text-foreground md:text-5xl">Invoice</h1>
              <p className="text-xs text-subtle sm:text-sm">Tagihan ke customer · hanya admin</p>
            </div>
          </div>
          {view.kind === "list" && (
            <div className="flex gap-2">
              <Button variant="outline" onClick={() => setView({ kind: "settings" })} className="border-border bg-transparent">
                <Settings className="mr-1.5 h-4 w-4" /> Pengaturan
              </Button>
              <Button onClick={() => setView({ kind: "form", editing: null })} className="bg-primary hover:bg-primary-hover">
                <Plus className="mr-1.5 h-4 w-4" /> Buat Invoice
              </Button>
            </div>
          )}
          {view.kind !== "list" && (
            <Button variant="outline" onClick={() => setView({ kind: "list" })} className="border-border bg-transparent">
              <ArrowLeft className="mr-1.5 h-4 w-4" /> Daftar invoice
            </Button>
          )}
        </header>

        {loading ? (
          <p className="text-sm text-subtle">Memuat...</p>
        ) : loadError ? (
          <p className="rounded-lg border border-ribbon/40 bg-ribbon/10 p-3 text-sm text-[#F0606E]">{loadError}</p>
        ) : view.kind === "list" ? (
          <InvoiceList invoices={invoices} today={today} hasAccounts={settings.accounts.length > 0} onOpen={(id) => setView({ kind: "view", id })} onSettings={() => setView({ kind: "settings" })} />
        ) : view.kind === "settings" ? (
          <SettingsForm
            settings={settings}
            onSave={async (next) => {
              const data = await api("/api/invoice-settings", { method: "PUT", body: JSON.stringify(next) });
              setSettings(data.settings);
              setToast({ tone: "success", message: "Pengaturan invoice tersimpan." });
              setView({ kind: "list" });
            }}
          />
        ) : view.kind === "form" ? (
          <InvoiceForm
            key={view.editing?.id ?? "new"}
            settings={settings}
            editing={view.editing}
            onSettings={() => setView({ kind: "settings" })}
            onSave={async (input, requestId) => {
              const data = view.editing && view.editing.id
                ? await api(`/api/invoices/${view.editing.id}`, { method: "PATCH", body: JSON.stringify(input) })
                : await api("/api/invoices", { method: "POST", body: JSON.stringify({ ...input, requestId }) });
              upsert(data.invoice);
              setToast({ tone: "success", message: `Invoice ${data.invoice.number} tersimpan.` });
              setView({ kind: "view", id: data.invoice.id });
            }}
          />
        ) : current ? (
          <InvoiceDetail
            invoice={current}
            settings={settings}
            today={today}
            onEdit={() => setView({ kind: "form", editing: current })}
            onDuplicate={() => setView({ kind: "form", editing: { ...current, id: "" } })}
            onMutate={async (url, init, message) => {
              try {
                const data = await api(url, init);
                upsert(data.invoice);
                setToast({ tone: "success", message });
                return true;
              } catch (e) {
                setToast({ tone: "error", message: (e as Error).message });
                return false;
              }
            }}
          />
        ) : (
          <p className="text-sm text-subtle">Invoice tidak ditemukan.</p>
        )}
      </div>

      {toast && (
        <div className={`fixed bottom-4 right-4 z-50 rounded-lg border px-4 py-2 text-sm  print:hidden ${toast.tone === "success" ? "border-success/30 bg-emerald-950 text-emerald-200" : "border-ribbon/40 bg-rose-950 text-rose-200"}`}>
          {toast.message}
        </div>
      )}
    </main>
  );
}

function InvoiceList({ invoices, today, hasAccounts, onOpen, onSettings }: { invoices: Invoice[]; today: string; hasAccounts: boolean; onOpen: (id: string) => void; onSettings: () => void }) {
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<InvoiceStatus | "all">("all");
  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return invoices
      .map((inv) => ({ inv, status: invoiceStatus(inv, today), totals: invoiceTotals(inv) }))
      .filter((r) => status === "all" || r.status === status)
      .filter((r) => !q || [r.inv.number, r.inv.client.name, r.inv.client.organization].some((v) => v?.toLowerCase().includes(q)));
  }, [invoices, search, status, today]);
  const outstanding = invoices
    .filter((inv) => !inv.cancelled)
    .reduce((sum, inv) => sum + invoiceTotals(inv).remaining, 0);

  return (
    <div className="space-y-4">
      {!hasAccounts && (
        <button onClick={onSettings} className="w-full rounded-lg border border-warning/30 bg-warning/10 p-3 text-left text-sm text-amber-200">
          Isi dulu rekening Crown dan identitas organisasi di <b>Pengaturan</b> sebelum membuat invoice.
        </button>
      )}
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="rounded-xl border border-border bg-black/30 p-4">
          <p className="text-xs text-subtle">Jumlah invoice</p>
          <p className="text-2xl font-bold">{invoices.length}</p>
        </div>
        <div className="rounded-xl border border-border bg-black/30 p-4 sm:col-span-2">
          <p className="text-xs text-subtle">Belum terbayar (semua invoice aktif)</p>
          <p className="text-2xl font-bold text-warning">{formatRupiah(outstanding)}</p>
        </div>
      </div>
      <div className="flex flex-col gap-2 sm:flex-row">
        <label className="relative flex-1">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-subtle" />
          <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Cari nomor atau nama client..." className={`${field} pl-9`} />
        </label>
        <select value={status} onChange={(e) => setStatus(e.target.value as InvoiceStatus | "all")} className="h-10 rounded-md border border-border bg-black/40 px-3 text-sm">
          <option value="all">Semua status</option>
          {(Object.keys(STATUS_LABEL) as InvoiceStatus[]).map((s) => (
            <option key={s} value={s}>{STATUS_LABEL[s]}</option>
          ))}
        </select>
      </div>
      <div className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-black/30">
        {rows.length === 0 && <p className="p-6 text-center text-sm text-subtle">{invoices.length ? "Tidak ada yang cocok." : "Belum ada invoice."}</p>}
        {rows.map(({ inv, status: s, totals }) => (
          <button key={inv.id} onClick={() => onOpen(inv.id)} className="flex w-full flex-wrap items-center justify-between gap-2 p-4 text-left hover:bg-secondary">
            <div className="min-w-0">
              <p className="truncate font-semibold text-foreground">{inv.client.name}{inv.client.organization ? ` · ${inv.client.organization}` : ""}</p>
              <p className="font-mono text-xs text-subtle">{inv.number} · {formatDateId(inv.issueDate)}</p>
            </div>
            <div className="flex items-center gap-3">
              <StatusBadge status={s} />
              <span className="font-semibold tabular-nums">{formatRupiah(totals.total)}</span>
            </div>
          </button>
        ))}
      </div>
    </div>
  );
}

function InvoiceForm({ settings, editing, onSave, onSettings }: { settings: InvoiceSettings; editing: Invoice | null; onSave: (input: InvoiceInput, requestId: string) => Promise<void>; onSettings: () => void }) {
  const isEdit = Boolean(editing?.id);
  const [draft, setDraft] = useState<FormDraft>(() => draftFrom(settings, editing, Boolean(editing && !editing.id)));
  // Satu requestId per pengisian: klik ganda tidak membuat dua invoice.
  const [requestId] = useState(newRequestId);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const accounts: BankAccount[] = useMemo(() => {
    const list = [...settings.accounts];
    if (isEdit && editing && draft.accountId === "__current") list.unshift({ ...editing.account, id: "__current" });
    return list;
  }, [settings.accounts, isEdit, editing, draft.accountId]);

  const items = draft.items.map((it) => ({ description: it.description, qty: Number(it.qty) || 0, unitPrice: Number(it.unitPrice) || 0 }));
  const totals = invoiceTotals({ items, discount: Number(draft.discount) || 0 });
  const setClient = (key: keyof FormDraft["client"], value: string) => setDraft((d) => ({ ...d, client: { ...d.client, [key]: value } }));
  const setItem = (i: number, key: keyof ItemDraft, value: string) =>
    setDraft((d) => ({ ...d, items: d.items.map((it, j) => (j === i ? { ...it, [key]: value } : it)) }));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const account = accounts.find((a) => a.id === draft.accountId);
    if (!account) return setError("Pilih rekening tujuan pembayaran.");
    setSaving(true);
    setError("");
    try {
      await onSave({ issueDate: draft.issueDate, dueDate: draft.dueDate, client: draft.client, items, discount: Number(draft.discount) || 0, account, notes: draft.notes }, requestId);
    } catch (err) {
      setError((err as Error).message);
      setSaving(false);
    }
  };

  return (
    <form onSubmit={submit} className="space-y-5">
      <h2 className="text-lg font-semibold">{isEdit ? `Ubah ${editing?.number}` : editing ? `Duplikat dari ${editing.number}` : "Invoice baru"}</h2>

      <section className="space-y-3 rounded-xl border border-border bg-black/30 p-4">
        <p className="text-sm font-semibold text-foreground/80">Client</p>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Nama client *"><Input required value={draft.client.name} onChange={(e) => setClient("name", e.target.value)} placeholder="Nama PIC / perusahaan" className={field} /></Field>
          <Field label="Instansi / acara"><Input value={draft.client.organization} onChange={(e) => setClient("organization", e.target.value)} placeholder="Opsional" className={field} /></Field>
          <Field label="No. WhatsApp"><Input value={draft.client.phone} onChange={(e) => setClient("phone", e.target.value)} placeholder="08xx" inputMode="tel" className={field} /></Field>
          <Field label="Email"><Input type="email" value={draft.client.email} onChange={(e) => setClient("email", e.target.value)} placeholder="Opsional" className={field} /></Field>
        </div>
        <Field label="Alamat"><textarea value={draft.client.address} onChange={(e) => setClient("address", e.target.value)} rows={2} placeholder="Opsional" className="w-full rounded-md border border-border bg-black/40 px-3 py-2 text-sm" /></Field>
      </section>

      <section className="grid gap-3 rounded-xl border border-border bg-black/30 p-4 sm:grid-cols-2">
        <Field label="Tanggal invoice"><Input type="date" required value={draft.issueDate} onChange={(e) => setDraft((d) => ({ ...d, issueDate: e.target.value }))} className={`${field} [color-scheme:dark]`} /></Field>
        <Field label="Jatuh tempo"><Input type="date" required min={draft.issueDate} value={draft.dueDate} onChange={(e) => setDraft((d) => ({ ...d, dueDate: e.target.value }))} className={`${field} [color-scheme:dark]`} /></Field>
      </section>

      <section className="space-y-3 rounded-xl border border-border bg-black/30 p-4">
        <p className="text-sm font-semibold text-foreground/80">Rincian</p>
        {draft.items.map((it, i) => (
          <div key={i} className="grid gap-2 border-b border-border pb-3 sm:grid-cols-[1fr_80px_150px_auto] sm:items-end">
            <Field label={`Item ${i + 1}`}><Input required value={it.description} onChange={(e) => setItem(i, "description", e.target.value)} placeholder="Penampilan cheer, klinik, kostum..." className={field} /></Field>
            <Field label="Qty"><Input required type="number" min="0.01" step="any" value={it.qty} onChange={(e) => setItem(i, "qty", e.target.value)} className={field} /></Field>
            <Field label="Harga satuan (Rp)"><Input required type="number" min="0" step="1" value={it.unitPrice} onChange={(e) => setItem(i, "unitPrice", e.target.value)} className={field} /></Field>
            <Button type="button" variant="ghost" disabled={draft.items.length === 1} onClick={() => setDraft((d) => ({ ...d, items: d.items.filter((_, j) => j !== i) }))} className="text-muted-foreground hover:text-rose-300" aria-label={`Hapus item ${i + 1}`}>
              <Trash2 className="h-4 w-4" />
            </Button>
          </div>
        ))}
        <Button type="button" variant="outline" onClick={() => setDraft((d) => ({ ...d, items: [...d.items, emptyItem()] }))} className="border-border bg-transparent">
          <Plus className="mr-1.5 h-4 w-4" /> Tambah item
        </Button>
        <div className="grid gap-3 pt-2 sm:grid-cols-2">
          <Field label="Diskon (Rp)"><Input type="number" min="0" step="1" value={draft.discount} onChange={(e) => setDraft((d) => ({ ...d, discount: e.target.value }))} placeholder="0" className={field} /></Field>
          <div className="rounded-lg bg-card p-3 text-right">
            <p className="text-xs text-subtle">Subtotal {formatRupiah(totals.subtotal)}{totals.discount ? ` · diskon ${formatRupiah(totals.discount)}` : ""}</p>
            <p className="text-xl font-bold text-foreground">{formatRupiah(totals.total)}</p>
            <p className="text-[11px] italic text-subtle">{terbilang(totals.total)}</p>
          </div>
        </div>
      </section>

      <section className="space-y-3 rounded-xl border border-border bg-black/30 p-4">
        <Field label="Rekening tujuan">
          {accounts.length ? (
            <select required value={draft.accountId} onChange={(e) => setDraft((d) => ({ ...d, accountId: e.target.value }))} className="h-10 w-full rounded-md border border-border bg-black/40 px-3 text-sm">
              <option value="" disabled>Pilih rekening</option>
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>{a.bank} {a.number} a.n. {a.holder}{a.id === "__current" ? " (rekening lama di invoice ini)" : ""}</option>
              ))}
            </select>
          ) : (
            <button type="button" onClick={onSettings} className="block w-full rounded-md border border-warning/30 bg-warning/10 p-2 text-left text-sm text-amber-200">Belum ada rekening. Tambahkan di Pengaturan.</button>
          )}
        </Field>
        <Field label="Catatan / syarat pembayaran"><textarea value={draft.notes} onChange={(e) => setDraft((d) => ({ ...d, notes: e.target.value }))} rows={3} className="w-full rounded-md border border-border bg-black/40 px-3 py-2 text-sm" /></Field>
      </section>

      {error && <p className="rounded-lg border border-ribbon/40 bg-ribbon/10 p-3 text-sm text-[#F0606E]">{error}</p>}
      <div className="flex justify-end">
        <Button type="submit" disabled={saving} className="bg-primary hover:bg-primary-hover">{saving ? "Menyimpan..." : isEdit ? "Simpan perubahan" : "Buat invoice"}</Button>
      </div>
    </form>
  );
}

function InvoiceDetail({ invoice, settings, today, onEdit, onDuplicate, onMutate }: {
  invoice: Invoice;
  settings: InvoiceSettings;
  today: string;
  onEdit: () => void;
  onDuplicate: () => void;
  onMutate: (url: string, init: RequestInit, message: string) => Promise<boolean>;
}) {
  const status = invoiceStatus(invoice, today);
  const totals = invoiceTotals(invoice);
  const [payOpen, setPayOpen] = useState(false);
  const [pay, setPay] = useState({ date: today, amount: "", note: "" });
  const [busy, setBusy] = useState(false);
  const phone = waNumber(invoice.client.phone);
  const waUrl = `https://wa.me/${phone}?text=${encodeURIComponent(whatsappText(invoice, settings.orgName))}`;

  const run = async (url: string, init: RequestInit, message: string) => {
    setBusy(true);
    const ok = await onMutate(url, init, message);
    setBusy(false);
    return ok;
  };

  const print = () => {
    const previous = document.title;
    // Nama file PDF default mengikuti judul halaman.
    document.title = `${invoice.number.replace(/\//g, "-")} ${invoice.client.name}`;
    window.print();
    document.title = previous;
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-black/30 p-4 print:hidden">
        <div>
          <div className="flex items-center gap-2">
            <p className="font-mono font-semibold">{invoice.number}</p>
            <StatusBadge status={status} />
          </div>
          <p className="text-xs text-subtle">
            Total {formatRupiah(totals.total)} · dibayar {formatRupiah(totals.paid)} · sisa {formatRupiah(totals.remaining)}
            {invoice.createdByName ? ` · dibuat oleh ${invoice.createdByName}` : ""}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" onClick={print} className="bg-primary hover:bg-primary-hover"><Printer className="mr-1.5 h-4 w-4" /> Cetak / PDF</Button>
          <Button size="sm" asChild variant="outline" className="border-emerald-500/40 bg-transparent text-success">
            <a href={waUrl} target="_blank" rel="noreferrer"><MessageCircle className="mr-1.5 h-4 w-4" /> Kirim WA{phone ? "" : " (pilih kontak)"}</a>
          </Button>
          {!invoice.cancelled && totals.remaining > 0 && (
            <Button size="sm" variant="outline" onClick={() => { setPay({ date: today, amount: String(totals.remaining), note: "" }); setPayOpen((o) => !o); }} className="border-border bg-transparent">
              <Wallet className="mr-1.5 h-4 w-4" /> Catat pembayaran
            </Button>
          )}
          {!invoice.cancelled && <Button size="sm" variant="outline" onClick={onEdit} className="border-border bg-transparent"><Pencil className="mr-1.5 h-4 w-4" /> Ubah</Button>}
          <Button size="sm" variant="outline" onClick={onDuplicate} className="border-border bg-transparent"><Copy className="mr-1.5 h-4 w-4" /> Duplikat</Button>
          {invoice.cancelled ? (
            <Button size="sm" variant="outline" disabled={busy} onClick={() => run(`/api/invoices/${invoice.id}`, { method: "PATCH", body: JSON.stringify({ action: "restore" }) }, "Invoice diaktifkan lagi.")} className="border-border bg-transparent">
              <RotateCcw className="mr-1.5 h-4 w-4" /> Aktifkan lagi
            </Button>
          ) : (
            <Button size="sm" variant="outline" disabled={busy} onClick={() => confirm(`Batalkan ${invoice.number}? Nomornya tetap terpakai.`) && run(`/api/invoices/${invoice.id}`, { method: "PATCH", body: JSON.stringify({ action: "cancel" }) }, "Invoice dibatalkan.")} className="border-ribbon/40 bg-transparent text-[#F0606E]">
              <Ban className="mr-1.5 h-4 w-4" /> Batalkan
            </Button>
          )}
        </div>
      </div>

      {payOpen && (
        <form
          className="grid gap-3 rounded-xl border border-border bg-black/30 p-4 sm:grid-cols-[160px_180px_1fr_auto] sm:items-end print:hidden"
          onSubmit={async (e) => {
            e.preventDefault();
            if (await run(`/api/invoices/${invoice.id}/payments`, { method: "POST", body: JSON.stringify({ ...pay, amount: Number(pay.amount) }) }, "Pembayaran tercatat.")) setPayOpen(false);
          }}
        >
          <Field label="Tanggal"><Input type="date" required value={pay.date} onChange={(e) => setPay({ ...pay, date: e.target.value })} className={`${field} [color-scheme:dark]`} /></Field>
          <Field label="Nominal (Rp)"><Input type="number" required min="1" max={totals.remaining} step="1" value={pay.amount} onChange={(e) => setPay({ ...pay, amount: e.target.value })} className={field} /></Field>
          <Field label="Keterangan"><Input value={pay.note} onChange={(e) => setPay({ ...pay, note: e.target.value })} placeholder="DP 50%, pelunasan..." className={field} /></Field>
          <Button type="submit" disabled={busy} className="bg-primary hover:bg-primary-hover">Simpan</Button>
        </form>
      )}

      {invoice.payments.length > 0 && (
        <div className="rounded-xl border border-border bg-black/30 p-4 print:hidden">
          <p className="mb-2 text-sm font-semibold text-foreground/80">Pembayaran tercatat</p>
          <ul className="divide-y divide-border text-sm">
            {invoice.payments.map((p) => (
              <li key={p.id} className="flex items-center justify-between gap-2 py-2">
                <span>{formatDateId(p.date)}{p.note ? ` · ${p.note}` : ""}</span>
                <span className="flex items-center gap-2">
                  <span className="tabular-nums">{formatRupiah(p.amount)}</span>
                  {!invoice.cancelled && (
                    <button disabled={busy} onClick={() => confirm("Hapus catatan pembayaran ini?") && run(`/api/invoices/${invoice.id}/payments`, { method: "DELETE", body: JSON.stringify({ paymentId: p.id }) }, "Pembayaran dihapus.")} className="text-subtle hover:text-rose-300" aria-label="Hapus pembayaran">
                      <Trash2 className="h-4 w-4" />
                    </button>
                  )}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      <InvoicePaper invoice={invoice} settings={settings} />
    </div>
  );
}

function SettingsForm({ settings, onSave }: { settings: InvoiceSettings; onSave: (s: InvoiceSettings) => Promise<void> }) {
  const [draft, setDraft] = useState<InvoiceSettings>(() => ({ ...settings, accounts: settings.accounts.map((a) => ({ ...a })) }));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const set = <K extends keyof InvoiceSettings>(key: K, value: InvoiceSettings[K]) => setDraft((d) => ({ ...d, [key]: value }));
  const setAccount = (i: number, key: keyof BankAccount, value: string) =>
    setDraft((d) => ({ ...d, accounts: d.accounts.map((a, j) => (j === i ? { ...a, [key]: value } : a)) }));

  return (
    <form
      className="space-y-5"
      onSubmit={async (e) => {
        e.preventDefault();
        setSaving(true);
        setError("");
        try {
          await onSave(draft);
        } catch (err) {
          setError((err as Error).message);
          setSaving(false);
        }
      }}
    >
      <h2 className="text-lg font-semibold">Pengaturan invoice</h2>
      <section className="space-y-3 rounded-xl border border-border bg-black/30 p-4">
        <p className="text-sm font-semibold text-foreground/80">Rekening Crown</p>
        {draft.accounts.length === 0 && <p className="text-sm text-subtle">Belum ada rekening.</p>}
        {draft.accounts.map((a, i) => (
          <div key={a.id} className="grid gap-2 border-b border-border pb-3 sm:grid-cols-[140px_1fr_1fr_auto] sm:items-end">
            <Field label="Bank"><Input required value={a.bank} onChange={(e) => setAccount(i, "bank", e.target.value)} placeholder="BCA" className={field} /></Field>
            <Field label="No. rekening"><Input required value={a.number} onChange={(e) => setAccount(i, "number", e.target.value)} inputMode="numeric" className={field} /></Field>
            <Field label="Atas nama"><Input required value={a.holder} onChange={(e) => setAccount(i, "holder", e.target.value)} className={field} /></Field>
            <Button type="button" variant="ghost" onClick={() => set("accounts", draft.accounts.filter((_, j) => j !== i))} className="text-muted-foreground hover:text-rose-300" aria-label="Hapus rekening">
              <Trash2 className="h-4 w-4" />
            </Button>
          </div>
        ))}
        <Button type="button" variant="outline" onClick={() => set("accounts", [...draft.accounts, { id: newRequestId(), bank: "", number: "", holder: "" }])} className="border-border bg-transparent">
          <Plus className="mr-1.5 h-4 w-4" /> Tambah rekening
        </Button>
        <p className="text-[11px] text-subtle">Mengubah rekening di sini tidak mengubah invoice lama; tiap invoice menyimpan rekeningnya sendiri.</p>
      </section>

      <section className="grid gap-3 rounded-xl border border-border bg-black/30 p-4 sm:grid-cols-2">
        <Field label="Nama organisasi *"><Input required value={draft.orgName} onChange={(e) => set("orgName", e.target.value)} className={field} /></Field>
        <Field label="Telepon / WA"><Input value={draft.phone} onChange={(e) => set("phone", e.target.value)} className={field} /></Field>
        <Field label="Email"><Input type="email" value={draft.email} onChange={(e) => set("email", e.target.value)} className={field} /></Field>
        <Field label="Jatuh tempo default (hari)"><Input type="number" min="0" max="365" step="1" value={draft.defaultDueDays} onChange={(e) => set("defaultDueDays", Number(e.target.value))} className={field} /></Field>
        <div className="sm:col-span-2">
          <Field label="Alamat"><textarea value={draft.address} onChange={(e) => set("address", e.target.value)} rows={2} className="w-full rounded-md border border-border bg-black/40 px-3 py-2 text-sm" /></Field>
        </div>
        <Field label="Nama penanda tangan" hint="Kosongkan kalau tidak perlu kolom tanda tangan."><Input value={draft.signerName} onChange={(e) => set("signerName", e.target.value)} className={field} /></Field>
        <Field label="Jabatan"><Input value={draft.signerTitle} onChange={(e) => set("signerTitle", e.target.value)} className={field} /></Field>
        <div className="sm:col-span-2">
          <Field label="Catatan default untuk invoice baru"><textarea value={draft.defaultNotes} onChange={(e) => set("defaultNotes", e.target.value)} rows={3} className="w-full rounded-md border border-border bg-black/40 px-3 py-2 text-sm" /></Field>
        </div>
      </section>

      {error && <p className="rounded-lg border border-ribbon/40 bg-ribbon/10 p-3 text-sm text-[#F0606E]">{error}</p>}
      <div className="flex justify-end">
        <Button type="submit" disabled={saving} className="bg-primary hover:bg-primary-hover">{saving ? "Menyimpan..." : "Simpan pengaturan"}</Button>
      </div>
    </form>
  );
}
