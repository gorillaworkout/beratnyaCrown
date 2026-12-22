// Telegram commands for the training schedule ("latihan jakarta tambahan sabtu", "libur bandung besok").
// Pure (no Firebase) so node:test can run it. The webhook route loads the data and applies the plan.
//
// Same rules as the Jadwal page (src/app/dashboard/jadwal/page.tsx), with one difference: the bot never deletes a
// crown-schedules document. Cancelling a stored session sets its status to "libur" (same effect for kas-sync and
// the calendar), cancelling Bandung's regular day stores a libur marker, like the Jadwal page does.
import { athletesForSession, KAS_PRESENT_AMOUNT } from "./kas-city.ts";
import { addIsoDays, holidayWarningFor, isoWeekday, isRegularTrainingDay, listTrainingSessions, planExtraSession, type ScheduleCity, type StoredSchedule } from "./team-schedule.ts";
import { escapeHtml } from "./telegram.ts";

export type Intent = "tambahan" | "libur" | "ubah";
export type ParsedCommand = {
  intent: Intent | null;
  city: ScheduleCity | null;
  date: string | null;
  timeStart: string | null;
  timeEnd: string | null;
  /** The message did not look like a schedule command at all. */
  ignored: boolean;
};

/** Farthest date the bot may change; past dates are refused (kas for them is already billed). */
export const MAX_DAYS_AHEAD = 90;

const DAYS: Record<string, number> = { minggu: 0, ahad: 0, senin: 1, selasa: 2, rabu: 3, kamis: 4, jumat: 5, "jum'at": 5, sabtu: 6 };
const MONTHS: Record<string, number> = {
  jan: 1, januari: 1, feb: 2, februari: 2, mar: 3, maret: 3, apr: 4, april: 4, mei: 5, jun: 6, juni: 6,
  jul: 7, juli: 7, agu: 8, agt: 8, agustus: 8, sep: 9, sept: 9, september: 9, okt: 10, oktober: 10,
  nov: 11, november: 11, des: 12, desember: 12,
};
export const DAY_NAMES_ID = ["Minggu", "Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu"];

const pad = (n: number) => String(n).padStart(2, "0");
const validDate = (y: number, m: number, d: number) => {
  const iso = `${y}-${pad(m)}-${pad(d)}`;
  const dt = new Date(`${iso}T00:00:00Z`);
  return !Number.isNaN(dt.getTime()) && dt.toISOString().slice(0, 10) === iso ? iso : null;
};
/** Day/month without a year: this year, or next year if that date already passed. */
const withYear = (today: string, m: number, d: number) => {
  const year = Number(today.slice(0, 4));
  const iso = validDate(year, m, d);
  return iso && iso >= today ? iso : validDate(year + 1, m, d);
};
const validTime = (h: number, m: number) => (h >= 0 && h <= 23 && m >= 0 && m <= 59 ? `${pad(h)}:${pad(m)}` : null);

/**
 * Reads a schedule command. `today` is the Jakarta date. The bot only reacts when the message names "latihan",
 * "jadwal", "libur" or "tambahan" (or came as /jadwal, /latihan), so ordinary group chat is ignored.
 */
export function parseScheduleCommand(raw: string, today: string): ParsedCommand {
  const text = raw
    .toLowerCase()
    .replace(/@\w+/g, " ")
    .replace(/^\s*\/(jadwal|latihan)\b/, " latihan ")
    .replace(/\s+/g, " ")
    .trim();
  const ignored = !/\b(latihan|jadwal|libur|tambahan|extra|ekstra)\b/.test(text);

  let intent: Intent | null = null;
  if (/\b(libur|liburkan|batal|batalkan|ditiadakan|tiadakan|cancel|off|tidak ada latihan|ga ada latihan|gak ada latihan|nggak ada latihan)\b/.test(text)) intent = "libur";
  else if (/\b(ubah|ganti|geser|pindah|majukan|mundurkan|undur)\b/.test(text)) intent = "ubah";
  else if (/\b(tambahan|tambah|extra|ekstra)\b/.test(text)) intent = "tambahan";

  const city: ScheduleCity | null = /\b(jakarta|jkt)\b/.test(text) ? "Jakarta" : /\b(bandung|bdg)\b/.test(text) ? "Bandung" : /\bgabungan\b/.test(text) ? "Gabungan" : null;

  let m: RegExpMatchArray | null;
  let timeStart: string | null = null;
  let timeEnd: string | null = null;
  let rest = text; // text without the time, so "19:00-22:00" is not read as a date
  if ((m = text.match(/\b(\d{1,2})[:.](\d{2}) ?(?:-|–|sampai|sd|s\/d) ?(\d{1,2})[:.](\d{2})\b/))) {
    timeStart = validTime(+m[1], +m[2]);
    timeEnd = validTime(+m[3], +m[4]);
    rest = text.replace(m[0], " ");
  } else if ((m = text.match(/\b(?:jam|pukul) (\d{1,2})(?:[:.](\d{2}))?\b/))) {
    timeStart = validTime(+m[1], m[2] ? +m[2] : 0);
    rest = text.replace(m[0], " ");
  }

  let date: string | null = null;
  if ((m = rest.match(/\b(\d{4})-(\d{2})-(\d{2})\b/))) date = validDate(+m[1], +m[2], +m[3]);
  else if ((m = rest.match(/\b(\d{1,2})[/-](\d{1,2})(?:[/-](\d{2,4}))?\b/))) {
    const y = m[3] ? (m[3].length === 2 ? 2000 + +m[3] : +m[3]) : null;
    date = y ? validDate(y, +m[2], +m[1]) : withYear(today, +m[2], +m[1]);
  } else if ((m = rest.match(/\b(\d{1,2}) ([a-z]+)(?: (\d{4}))?\b/)) && MONTHS[m[2]]) {
    date = m[3] ? validDate(+m[3], MONTHS[m[2]], +m[1]) : withYear(today, MONTHS[m[2]], +m[1]);
  } else if (/\bhari ini\b|\bnanti malam\b|\bmalam ini\b/.test(rest)) date = today;
  else if (/\blusa\b/.test(rest)) date = addIsoDays(today, 2);
  else if (/\bbesok\b/.test(rest)) date = addIsoDays(today, 1);
  else {
    const day = Object.keys(DAYS).find((name) => new RegExp(`\\b${name}\\b`).test(rest));
    if (day) {
      const ahead = (DAYS[day] - isoWeekday(today) + 7) % 7;
      date = addIsoDays(today, ahead + (new RegExp(`\\b${day} depan\\b`).test(rest) ? 7 : 0));
    }
  }

  return { intent, city, date, timeStart, timeEnd, ignored };
}

/** Default times of the Jadwal page's add dialog / regular sessions. */
export function defaultTimes(date: string, city: ScheduleCity): { timeStart: string; timeEnd: string } {
  const sunday = isoWeekday(date) === 0;
  return { timeStart: sunday ? "10:00" : city === "Bandung" ? "17:30" : "19:00", timeEnd: sunday ? "13:00" : "22:00" };
}

// --- callback data (Telegram limit: 64 bytes) -------------------------------------------------------------------

const CITY_CODE: Record<ScheduleCity, string> = { Bandung: "B", Jakarta: "J", Gabungan: "G" };
const CODE_CITY: Record<string, ScheduleCity> = { B: "Bandung", J: "Jakarta", G: "Gabungan" };

export type Action =
  | { kind: "tambahan"; date: string; city: ScheduleCity; timeStart: string; timeEnd: string }
  | { kind: "libur"; date: string; city: ScheduleCity }
  /** Change the time of the city's session that day. timeEnd "" = keep the session's current duration. */
  | { kind: "ubah"; date: string; city: ScheduleCity; timeStart: string; timeEnd: string };

/** step "p" = show the preview with Ya/Batal, "c" = confirmed: write. */
export function encodeAction(step: "p" | "c", a: Action): string {
  const d = a.date.replace(/-/g, "");
  if (a.kind === "libur") return `s1|${step}|l|${d}|${CITY_CODE[a.city]}`;
  return `s1|${step}|${a.kind === "tambahan" ? "t" : "u"}|${d}|${CITY_CODE[a.city]}|${a.timeStart.replace(":", "")}|${a.timeEnd ? a.timeEnd.replace(":", "") : "-"}`;
}

export function decodeAction(data: string): { step: "p" | "c"; action: Action } | null {
  const p = data.split("|");
  if (p[0] !== "s1" || (p[1] !== "p" && p[1] !== "c")) return null;
  const date = /^\d{8}$/.test(p[3] ?? "") ? `${p[3].slice(0, 4)}-${p[3].slice(4, 6)}-${p[3].slice(6)}` : null;
  const city = CODE_CITY[p[4] ?? ""];
  if (!date || !validDate(+date.slice(0, 4), +date.slice(5, 7), +date.slice(8)) || !city) return null;
  const time = (s?: string) => (s && /^\d{4}$/.test(s) ? validTime(+s.slice(0, 2), +s.slice(2)) : null);
  if (p[2] === "t") {
    const timeStart = time(p[5]);
    const timeEnd = time(p[6]);
    if (!timeStart || !timeEnd || p.length !== 7) return null;
    return { step: p[1], action: { kind: "tambahan", date, city, timeStart, timeEnd } };
  }
  if (p[2] === "u" && p.length === 7) {
    const timeStart = time(p[5]);
    const timeEnd = p[6] === "-" ? "" : time(p[6]);
    if (!timeStart || timeEnd === null) return null;
    return { step: p[1], action: { kind: "ubah", date, city, timeStart, timeEnd } };
  }
  if (p[2] === "l" && p.length === 5) return { step: p[1], action: { kind: "libur", date, city } };
  return null;
}

export const CANCEL_DATA = "s1|x";

// --- plan ------------------------------------------------------------------------------------------------------

export type ScheduleDoc = StoredSchedule & { note?: string; isRegular?: boolean; dayName?: string };
export type Write =
  | { op: "create"; id: string; data: Record<string, unknown> }
  | { op: "update"; id: string; data: Record<string, unknown> };

export type KasAthleteRef = { id: string; city?: string | null; kasExempt?: boolean; vakum?: boolean };

export type PlanResult =
  /** action: the action as it will be saved (ubah: timeEnd filled in), for the confirm button. */
  | { ok: true; writes: Write[]; summary: string; kasImpact: string; warning: string | null; billedCount: number; action: Action }
  | { ok: false; reason: string };

const fmtDate = (iso: string) =>
  `${DAY_NAMES_ID[isoWeekday(iso)]}, ${new Date(`${iso}T00:00:00Z`).toLocaleDateString("id-ID", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" })}`;
const rupiah = (n: number) => `Rp${n.toLocaleString("id-ID")}`;

/** Deterministic ids for documents the bot creates, so a double tap on "Ya" cannot store a session twice. */
export const botDocId = (a: Action, suffix = "") => `tg-${a.date}-${a.city}-${a.kind}${a.kind !== "libur" ? `-${a.timeStart.replace(":", "")}` : ""}${suffix}`;

const toMinutes = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
const fromMinutes = (m: number) => `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;

export function planAction(input: {
  action: Action;
  today: string;
  schedules: readonly ScheduleDoc[];
  eventDates: ReadonlySet<string>;
  athletes: readonly KasAthleteRef[];
  by: string;
}): PlanResult {
  const { action, today, eventDates, by } = input;
  const { date, city } = action;
  if (date < today) return { ok: false, reason: "Tanggal sudah lewat. Perubahan jadwal yang lalu (dan kasnya) diubah dari dashboard." };
  if (date > addIsoDays(today, MAX_DAYS_AHEAD)) return { ok: false, reason: `Tanggal terlalu jauh (maksimal ${MAX_DAYS_AHEAD} hari ke depan).` };
  const onDate = input.schedules.filter((s) => s.date === date);
  const billed = input.athletes.filter((a) => !a.kasExempt && !a.vakum);
  const count = athletesForSession(city, billed).length;
  const note = `Lewat Telegram oleh ${by}`.slice(0, 120);
  const dayName = DAY_NAMES_ID[isoWeekday(date)];
  const who = city === "Gabungan" ? "semua atlet" : `atlet ${city} (dan atlet tanpa kota)`;

  if (action.kind === "tambahan") {
    const plan = planExtraSession(date, onDate, city, eventDates);
    if (!plan.ok) return { ok: false, reason: plan.reason };
    const writes: Write[] = [];
    if (plan.keepRegular) {
      const regular = defaultTimes(date, "Bandung");
      writes.push({
        op: "create",
        id: botDocId(action, "-reguler"),
        data: { date, dayName, isRegular: true, status: "latihan", ...regular, note: "", city: "Bandung" },
      });
    }
    writes.push({
      op: "create",
      id: botDocId(action),
      data: { date, dayName, isRegular: false, status: "tambahan", timeStart: action.timeStart, timeEnd: action.timeEnd, note, city },
    });
    return {
      ok: true,
      writes,
      warning: holidayWarningFor(date, input.schedules) ? `⚠️ Tanggal ini ${holidayWarningFor(date, input.schedules)}.` : null,
      summary: `➕ Latihan tambahan <b>${escapeHtml(city === "Gabungan" ? "Gabungan (di Bandung)" : city)}</b>\n${escapeHtml(fmtDate(date))}, ${action.timeStart}–${action.timeEnd} WIB${plan.keepRegular ? "\n(Latihan reguler Bandung hari itu tetap ada.)" : ""}`,
      kasImpact: `Kas: sesi ini <b>ditagih</b> ${rupiah(KAS_PRESENT_AMOUNT)} per orang ke ${escapeHtml(who)}: sekitar ${count} atlet, ± ${rupiah(count * KAS_PRESENT_AMOUNT)}. Tagihan dibuat kas-sync (00.30 WIB) setelah sesi lewat; atlet bebas kas/vakum tidak ditagih, izin tetap lewat menu Jadwal.`,
      billedCount: count,
      action,
    };
  }

  if (action.kind === "ubah") {
    const sessions = listTrainingSessions([...input.schedules], date, date, eventDates).filter((s) => s.city === city);
    if (sessions.length === 0) return { ok: false, reason: `Tidak ada latihan ${city} pada ${fmtDate(date)} yang bisa diubah jamnya.` };
    if (sessions.length > 1) {
      const list = sessions.map((s) => `${s.timeStart ?? "?"}–${s.timeEnd ?? "?"}`).join(", ");
      return { ok: false, reason: `Ada ${sessions.length} sesi ${city} pada ${fmtDate(date)} (${list}). Ubah jamnya lewat menu Jadwal.` };
    }
    const session = sessions[0];
    const fallback = defaultTimes(date, city);
    const oldStart = session.timeStart || fallback.timeStart;
    const oldEnd = session.timeEnd || fallback.timeEnd;
    const duration = Math.max(toMinutes(oldEnd) - toMinutes(oldStart), 60);
    const timeEnd = action.timeEnd || fromMinutes(Math.min(toMinutes(action.timeStart) + duration, 23 * 60 + 59));
    if (toMinutes(timeEnd) <= toMinutes(action.timeStart)) return { ok: false, reason: "Jam selesai harus setelah jam mulai." };
    if (action.timeStart === oldStart && timeEnd === oldEnd) return { ok: false, reason: `Jamnya sudah ${oldStart}–${oldEnd}.` };
    const resolved: Action = { ...action, timeEnd };
    const write: Write = session.virtual
      ? { op: "create", id: botDocId(resolved), data: { date, dayName, isRegular: true, status: "latihan", timeStart: action.timeStart, timeEnd, note: `Jam diubah (${note})`, city: "Bandung" } }
      : { op: "update", id: session.id, data: { timeStart: action.timeStart, timeEnd, note: `Jam diubah (${note})` } };
    return {
      ok: true,
      writes: [write],
      warning: null,
      summary: `🕒 Jam latihan <b>${escapeHtml(city)}</b> diubah\n${escapeHtml(fmtDate(date))}: ${oldStart}–${oldEnd} → <b>${action.timeStart}–${timeEnd}</b> WIB`,
      kasImpact: "Kas: tidak berubah, sesi ini tetap ditagih seperti biasa.",
      billedCount: count,
      action: resolved,
    };
  }

  const sessions = listTrainingSessions([...input.schedules], date, date, eventDates).filter((s) => s.city === city);
  if (sessions.length === 0) {
    const other = listTrainingSessions([...input.schedules], date, date, eventDates).map((s) => s.city);
    return {
      ok: false,
      reason: `Tidak ada latihan ${city} pada ${fmtDate(date)}.${other.length ? ` Yang ada: ${[...new Set(other)].join(", ")}.` : ""}`,
    };
  }
  const writes: Write[] = sessions.map((s) =>
    s.virtual
      ? { op: "create", id: botDocId(action), data: { date, dayName, isRegular: isRegularTrainingDay(date), status: "libur", city: "Bandung", note: `Latihan ditiadakan (${note})` } }
      : { op: "update", id: s.id, data: { status: "libur", note: `Latihan ditiadakan (${note})` } },
  );
  const times = sessions.map((s) => (s.timeStart ? `${s.timeStart}${s.timeEnd ? `–${s.timeEnd}` : ""}` : "reguler")).join(", ");
  return {
    ok: true,
    writes,
    warning: null,
    summary: `😴 Latihan <b>${escapeHtml(city)}</b> diliburkan\n${escapeHtml(fmtDate(date))} (${escapeHtml(times)})`,
    action,
    kasImpact: `Kas: sesi ini <b>tidak ditagih</b>, jadi sekitar ${count} atlet tidak kena ${rupiah(KAS_PRESENT_AMOUNT)} (± ${rupiah(count * KAS_PRESENT_AMOUNT * sessions.length)}). Yang sudah bayar di muka untuk tanggal ini dipindah otomatis ke latihan berikutnya oleh kas-sync setelah tanggalnya lewat.`,
    billedCount: count,
  };
}

/** "/kas", "/kas jakarta", "siapa yang ngutang kas", "tunggakan kas bandung" -> city filter (null = semua), or false. */
export function parseKasQuery(raw: string): { city: ScheduleCity | null } | false {
  const text = raw.toLowerCase().replace(/@\w+/g, " ").replace(/\s+/g, " ").trim();
  const asked = /^\/(kas|tunggakan)\b/.test(text) || (/\bkas\b/.test(text) && /\b(ngutang|utang|hutang|nunggak|tunggakan|belum bayar|belum lunas)\b/.test(text));
  if (!asked) return false;
  return { city: /\b(jakarta|jkt)\b/.test(text) ? "Jakarta" : /\b(bandung|bdg)\b/.test(text) ? "Bandung" : null };
}

/** /ultah [hari] lists upcoming birthdays; "/ultah tes" posts a sample of the 09.00 reminder. */
export function parseBirthdayQuery(raw: string): { days: number; sample: boolean } | false {
  const text = raw.toLowerCase().replace(/@\w+/g, " ").replace(/\s+/g, " ").trim();
  if (!/^\/(ultah|ulangtahun|birthday)\b/.test(text)) return false;
  const n = Number(text.match(/\b(\d+)\b/)?.[1] ?? 30);
  return { days: Math.min(Math.max(n, 1), 366), sample: /\b(tes|test|contoh)\b/.test(text) };
}

export const HELP_TEXT = [
  "🤖 <b>Bot jadwal Crown</b>",
  "Contoh perintah (di grup admin):",
  "• <code>/jadwal latihan jakarta tambahan sabtu 19:00-22:00</code>",
  "• <code>/jadwal libur bandung besok</code>",
  "• <code>/jadwal latihan jakarta 27/12</code> (bot menanyakan: tambahan atau libur)",
  "• <code>/jadwal ubah jakarta sabtu jam 18:00-21:00</code>: ganti jam latihan (tanpa jam selesai = durasi tetap)",
  "• <code>/minggu</code> atau <code>/minggu bandung</code>: jadwal 7 hari ke depan",
  "Tanggal: hari ini, besok, lusa, nama hari (sabtu, sabtu depan), 27/12, 27 des, 2026-12-27.",
  "• <code>/kas</code> atau <code>/kas jakarta</code>: siapa yang masih menunggak kas sekarang",
  "• <code>/tagih</code> atau <code>/tagih firly</code>: teks tagihan siap kirim ke WhatsApp atlet",
  "• <code>/bayarkas</code> (atau <code>/bayarkas jakarta</code>, <code>/bayarkas firly</code>): pilih atlet, centang sesi yang dibayar, lalu konfirmasi",
  "• <code>/ultah</code> atau <code>/ultah 60</code>: atlet yang berulang tahun 30 (atau 60) hari ke depan",
  "• <code>/ultah tes</code>: contoh pesan pengingat ulang tahun jam 09.00",
  "Setiap perubahan ditampilkan dulu beserta dampak kasnya, dan baru disimpan setelah ditekan ✅ Ya.",
].join("\n");
