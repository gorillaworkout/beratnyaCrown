// /bayarkas in the Telegram admin group: pick an athlete with arrears, tick the unpaid sessions, confirm, save.
// Pure (no Firebase) so node:test can run it; the webhook loads the rows and writes inside a transaction.
// A paid session is written exactly like the Kas page "Bayar Tagihan" modal: paidAmount = totalBilled, isSettled = true.
import type { ArrearsLine } from "./admin-reminders.ts";
import { kasOutstanding } from "./kas-payment.ts";
import { escapeHtml, type InlineButton } from "./telegram.ts";

export type PayCity = "Jakarta" | "Bandung";
export type KasPayRow = { id: string; date: string; totalBilled?: number; paidAmount?: number; isSettled?: boolean };

/** Masks are 32-bit numbers (bit i = i-th oldest unpaid session), so at most 30 sessions per screen. */
export const MAX_PAY_ROWS = 30;
export const ATHLETES_PER_PAGE = 16;
export const PAY_CANCEL = "k1|x";

const rupiah = (n: number) => `Rp${Math.round(n).toLocaleString("id-ID")}`;
const ID_MONTHS = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"];
const shortDate = (iso: string) => {
  const [, m, d] = iso.split("-").map(Number);
  return `${d} ${ID_MONTHS[m - 1]}`;
};

/** /bayarkas, /bayar, /updatekas [jakarta|bandung] [name]. */
export function parseKasPayCommand(raw: string): { city: PayCity | null; name: string } | false {
  return parsePickCommand(raw, /^\/(bayarkas|bayar|updatekas)\b(.*)$/);
}

/** /tagih [jakarta|bandung] [name]: text to forward to the athlete. */
export function parseBillCommand(raw: string): { city: PayCity | null; name: string } | false {
  return parsePickCommand(raw, /^\/(tagih|tagihan)\b(.*)$/);
}

function parsePickCommand(raw: string, pattern: RegExp): { city: PayCity | null; name: string } | false {
  const text = raw.toLowerCase().replace(/@\w+/g, " ").replace(/\s+/g, " ").trim();
  const m = text.match(pattern);
  if (!m) return false;
  let rest = ` ${m[2]} `;
  let city: PayCity | null = null;
  if (/\s(jakarta|jkt)\s/.test(rest)) city = "Jakarta";
  else if (/\s(bandung|bdg)\s/.test(rest)) city = "Bandung";
  rest = rest.replace(/\s(jakarta|jkt|bandung|bdg)\s/g, " ");
  return { city, name: rest.replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim() };
}

const cityCode = (c: PayCity | null) => (c === "Jakarta" ? "J" : c === "Bandung" ? "B" : "a");
const codeCity = (c: string): PayCity | null => (c === "J" ? "Jakarta" : c === "B" ? "Bandung" : null);

export type PickMode = "pay" | "bill";

export type PayCallback =
  | { step: "list"; page: number; city: PayCity | null; mode?: PickMode }
  | { step: "athlete" | "bill"; athleteId: string }
  | { step: "toggle" | "preview"; athleteId: string; mask: number }
  | { step: "save"; athleteId: string; mask: number; hash: string };

export function encodePay(cb: PayCallback): string {
  switch (cb.step) {
    case "list": return `k1|l|${cb.page}|${cityCode(cb.city)}${cb.mode === "bill" ? "|g" : ""}`;
    case "athlete": return `k1|a|${cb.athleteId}`;
    case "bill": return `k1|g|${cb.athleteId}`;
    case "toggle": return `k1|t|${cb.athleteId}|${(cb.mask >>> 0).toString(16)}`;
    case "preview": return `k1|p|${cb.athleteId}|${(cb.mask >>> 0).toString(16)}`;
    case "save": return `k1|s|${cb.athleteId}|${(cb.mask >>> 0).toString(16)}|${cb.hash}`;
  }
}

export function decodePay(data: string): PayCallback | null {
  const p = data.split("|");
  if (p[0] !== "k1") return null;
  const id = p[2] ?? "";
  const validId = /^[A-Za-z0-9_-]{1,40}$/.test(id);
  const mask = (s: string | undefined) => (s && /^[0-9a-f]{1,8}$/.test(s) ? parseInt(s, 16) : null);
  if (p[1] === "l" && p.length === 4 && /^\d{1,3}$/.test(p[2])) return { step: "list", page: Number(p[2]), city: codeCity(p[3]) };
  if (p[1] === "l" && p.length === 5 && p[4] === "g" && /^\d{1,3}$/.test(p[2])) return { step: "list", page: Number(p[2]), city: codeCity(p[3]), mode: "bill" };
  if ((p[1] === "a" || p[1] === "g") && p.length === 3 && validId) return { step: p[1] === "a" ? "athlete" : "bill", athleteId: id };
  if ((p[1] === "t" || p[1] === "p") && p.length === 4 && validId) {
    const m = mask(p[3]);
    return m === null ? null : { step: p[1] === "t" ? "toggle" : "preview", athleteId: id, mask: m };
  }
  if (p[1] === "s" && p.length === 5 && validId && /^[0-9a-f]{8}$/.test(p[4])) {
    const m = mask(p[3]);
    return m === null ? null : { step: "save", athleteId: id, mask: m, hash: p[4] };
  }
  return null;
}

/** Unpaid sessions, oldest first; the first MAX_PAY_ROWS are selectable (index = bit in the mask). */
export function unpaidRows(rows: readonly KasPayRow[]): { rows: (KasPayRow & { outstanding: number })[]; hidden: number } {
  const all = rows
    .map((r) => ({ ...r, outstanding: kasOutstanding(r) }))
    .filter((r) => r.outstanding > 0 && /^\d{4}-\d{2}-\d{2}$/.test(r.date))
    .sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
  return { rows: all.slice(0, MAX_PAY_ROWS), hidden: Math.max(0, all.length - MAX_PAY_ROWS) };
}

const picked = (mask: number, i: number) => ((mask >>> i) & 1) === 1;
const allMask = (n: number) => 2 ** n - 1;

/** FNV-1a over the picked row ids: the save button is refused if the unpaid list changed since the preview. */
export function selectionHash(ids: readonly string[]): string {
  let h = 0x811c9dc5;
  for (const ch of ids.join(",")) {
    h ^= ch.charCodeAt(0);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
}

type View = { text: string; buttons: InlineButton[][] };

export function athletePickerView(lines: readonly ArrearsLine[], page: number, city: PayCity | null, nameQuery = "", mode: PickMode = "pay"): View {
  const scope = [city, nameQuery && `"${nameQuery}"`].filter(Boolean).join(", ");
  if (lines.length === 0) return { text: `💰 Tidak ada atlet yang menunggak${scope ? ` (${escapeHtml(scope)})` : ""}.`, buttons: [] };
  const pages = Math.ceil(lines.length / ATHLETES_PER_PAGE);
  const p = Math.min(Math.max(page, 0), pages - 1);
  const slice = lines.slice(p * ATHLETES_PER_PAGE, (p + 1) * ATHLETES_PER_PAGE);
  const buttons: InlineButton[][] = [];
  for (let i = 0; i < slice.length; i += 2) {
    buttons.push(slice.slice(i, i + 2).map((l) => ({ text: `${l.name} · ${rupiah(l.amount)}`, callback_data: encodePay({ step: mode === "bill" ? "bill" : "athlete", athleteId: l.athleteId }) })));
  }
  const nav: InlineButton[] = [];
  if (p > 0) nav.push({ text: "◀ Sebelumnya", callback_data: encodePay({ step: "list", page: p - 1, city, mode }) });
  if (p < pages - 1) nav.push({ text: "Berikutnya ▶", callback_data: encodePay({ step: "list", page: p + 1, city, mode }) });
  if (nav.length) buttons.push(nav);
  buttons.push([{ text: "Batal", callback_data: PAY_CANCEL }]);
  const total = lines.reduce((s, l) => s + l.amount, 0);
  return {
    text: `💰 <b>${mode === "bill" ? "Buat teks tagihan" : "Bayar kas"}</b>${scope ? ` · ${escapeHtml(scope)}` : ""}\n${lines.length} atlet menunggak, total ${rupiah(total)}.${pages > 1 ? ` Halaman ${p + 1}/${pages}.` : ""}\nPilih atlet:`,
    buttons,
  };
}

export function sessionPickerView(name: string, athleteId: string, rows: readonly (KasPayRow & { outstanding: number })[], hidden: number, mask: number): View {
  const header = `💰 <b>${escapeHtml(name)}</b>`;
  if (rows.length === 0) return { text: `${header}\nTidak ada tunggakan. ✅`, buttons: [[{ text: "← Daftar atlet", callback_data: encodePay({ step: "list", page: 0, city: null }) }]] };
  const total = rows.reduce((s, r) => s + r.outstanding, 0);
  const chosen = rows.filter((_, i) => picked(mask, i));
  const chosenTotal = chosen.reduce((s, r) => s + r.outstanding, 0);
  const buttons: InlineButton[][] = [];
  for (let i = 0; i < rows.length; i += 2) {
    buttons.push(rows.slice(i, i + 2).map((r, j) => {
      const idx = i + j;
      return { text: `${picked(mask, idx) ? "☑" : "☐"} ${shortDate(r.date)} · ${rupiah(r.outstanding)}`, callback_data: encodePay({ step: "toggle", athleteId, mask: (mask ^ (1 << idx)) >>> 0 }) };
    }));
  }
  const all = allMask(rows.length);
  buttons.push([
    mask === all
      ? { text: "Kosongkan", callback_data: encodePay({ step: "toggle", athleteId, mask: 0 }) }
      : { text: "Pilih semua", callback_data: encodePay({ step: "toggle", athleteId, mask: all }) },
    ...(chosen.length ? [{ text: `Lanjut · ${rupiah(chosenTotal)}`, callback_data: encodePay({ step: "preview", athleteId, mask }) }] : []),
  ]);
  buttons.push([{ text: "← Daftar atlet", callback_data: encodePay({ step: "list", page: 0, city: null }) }, { text: "Batal", callback_data: PAY_CANCEL }]);
  return {
    text: [
      `${header} · menunggak ${rupiah(total)} (${rows.length}${hidden ? `+${hidden}` : ""} sesi)`,
      hidden ? `Menampilkan ${rows.length} tagihan tertua; sisanya bayar dulu yang ini atau lewat web.` : null,
      chosen.length ? `Dipilih ${chosen.length} sesi · <b>${rupiah(chosenTotal)}</b>` : "Tekan tanggal yang sudah dibayar:",
    ].filter(Boolean).join("\n"),
    buttons,
  };
}

export type PayPlan =
  | { ok: true; updates: { id: string; date: string; paidAmount: number; amount: number }[]; total: number; remaining: number; hash: string }
  | { ok: false; reason: string };

/** What saving the current selection writes. With `hash`, refuses when the unpaid list changed since the preview. */
export function planPayment(rows: readonly KasPayRow[], mask: number, hash?: string): PayPlan {
  const { rows: unpaid } = unpaidRows(rows);
  const chosen = unpaid.filter((_, i) => picked(mask, i));
  if (mask >= 2 ** unpaid.length) return { ok: false, reason: "Daftar tunggakan berubah. Ulangi /bayarkas." };
  if (chosen.length === 0) return { ok: false, reason: "Belum ada sesi yang dipilih." };
  const h = selectionHash(chosen.map((r) => r.id));
  if (hash !== undefined && hash !== h) return { ok: false, reason: "Ada tagihan yang sudah berubah (mungkin dibayar lewat web). Ulangi /bayarkas." };
  const total = chosen.reduce((s, r) => s + r.outstanding, 0);
  const remaining = unpaid.reduce((s, r) => s + r.outstanding, 0) - total;
  return { ok: true, updates: chosen.map((r) => ({ id: r.id, date: r.date, paidAmount: r.totalBilled ?? 0, amount: r.outstanding })), total, remaining, hash: h };
}

export function paymentPreviewView(name: string, athleteId: string, mask: number, plan: Extract<PayPlan, { ok: true }>): View {
  return {
    text: [
      `💰 Catat pembayaran <b>${escapeHtml(name)}</b> sebesar <b>${rupiah(plan.total)}</b>?`,
      ...plan.updates.map((u) => `• ${shortDate(u.date)}: ${rupiah(u.amount)}`),
      "",
      `Sisa tunggakan setelah ini: ${rupiah(plan.remaining)}.`,
    ].join("\n"),
    buttons: [
      [{ text: "✅ Ya, simpan", callback_data: encodePay({ step: "save", athleteId, mask, hash: plan.hash }) }],
      [{ text: "← Ubah pilihan", callback_data: encodePay({ step: "toggle", athleteId, mask }) }, { text: "Batal", callback_data: PAY_CANCEL }],
    ],
  };
}

export function paymentSavedText(name: string, plan: Extract<PayPlan, { ok: true }>, by: string): string {
  return [
    `✅ Pembayaran kas <b>${escapeHtml(name)}</b> ${rupiah(plan.total)} tersimpan (${plan.updates.map((u) => shortDate(u.date)).join(", ")}).`,
    `Sisa tunggakan: ${rupiah(plan.remaining)}. Dicatat oleh ${escapeHtml(by)}.`,
  ].join("\n");
}

/** Athletes whose name contains every word of the query (case-insensitive). */
export function matchAthletes<T extends { name: string }>(lines: readonly T[], query: string): T[] {
  const words = query.toLowerCase().split(" ").filter(Boolean);
  if (words.length === 0) return [...lines];
  return lines.filter((l) => words.every((w) => l.name.toLowerCase().includes(w)));
}

/** Plain text (no HTML) to copy into WhatsApp. All unpaid sessions, oldest first. */
export function billText(name: string, rows: readonly KasPayRow[], appUrl: string): string | null {
  const unpaid = rows
    .map((r) => ({ ...r, outstanding: kasOutstanding(r) }))
    .filter((r) => r.outstanding > 0 && /^\d{4}-\d{2}-\d{2}$/.test(r.date))
    .sort((a, b) => a.date.localeCompare(b.date));
  if (unpaid.length === 0) return null;
  const total = unpaid.reduce((s, r) => s + r.outstanding, 0);
  const first = name.trim().split(/\s+/)[0] || name;
  return [
    `Halo ${first} 👋`,
    "",
    "Ini rekap kas latihan Crown Allstar yang belum dibayar:",
    ...unpaid.map((r) => `• ${shortDate(r.date)} ${r.date.slice(0, 4)}: ${rupiah(r.outstanding)}`),
    "",
    `Total: ${rupiah(total)} (${unpaid.length} sesi)`,
    "",
    "Mohon dibayarkan ke admin kas ya. Kalau sudah bayar, abaikan pesan ini dan kabari admin supaya dicatat.",
    `Cek tagihan kamu: ${appUrl.replace(/\/+$/, "")}/dashboard/kas`,
    "",
    "Terima kasih! 🙏",
  ].join("\n");
}
