// Read-only schedule views for the Telegram bot: /minggu (next 7 days) and the morning "latihan hari ini" reminder.
// Pure (no Firebase) so node:test can run it. Sessions come from listTrainingSessions, the rule of kas-sync and Jadwal.
import { isHoliday } from "./holidays.ts";
import { addIsoDays, divisionsLabel, isoWeekday, listTrainingSessions, type ScheduleCity, type StoredSchedule } from "./team-schedule.ts";
import { defaultTimes, DAY_NAMES_ID } from "./telegram-schedule.ts";
import { escapeHtml } from "./telegram.ts";

export type WeekEvent = { date: string; name?: string; emoji?: string };
export type WeekCity = "Jakarta" | "Bandung";

const ID_MONTHS = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"];
const dayLabel = (iso: string) => `${DAY_NAMES_ID[isoWeekday(iso)].slice(0, 3)} ${Number(iso.slice(8))} ${ID_MONTHS[Number(iso.slice(5, 7)) - 1]}`;

/** /minggu, /jadwalminggu, /pekan [jakarta|bandung]. */
export function parseWeekQuery(raw: string): { city: WeekCity | null } | false {
  const text = raw.toLowerCase().replace(/@\w+/g, " ").replace(/\s+/g, " ").trim();
  if (!/^\/(minggu|jadwalminggu|pekan)\b/.test(text)) return false;
  return { city: /\b(jakarta|jkt)\b/.test(text) ? "Jakarta" : /\b(bandung|bdg)\b/.test(text) ? "Bandung" : null };
}

type DayLine = { label: string; sessions: string[]; notes: string[] };

function describeDay(date: string, schedules: readonly StoredSchedule[], events: readonly WeekEvent[], city: WeekCity | null): DayLine {
  const eventDates = new Set(events.map((e) => e.date));
  const sessions = listTrainingSessions([...schedules], date, date, eventDates)
    .filter((s) => !city || s.city === city || s.city === "Gabungan")
    .sort((a, b) => (a.timeStart ?? "").localeCompare(b.timeStart ?? "") || a.city.localeCompare(b.city))
    .map((s) => {
      const t = s.timeStart ? { timeStart: s.timeStart, timeEnd: s.timeEnd ?? "" } : defaultTimes(date, s.city as ScheduleCity);
      const place = s.city === "Gabungan" ? "Gabungan" : s.city;
      const teams = divisionsLabel(s.divisions);
      return `${escapeHtml(place)}${teams ? ` (${teams})` : ""} ${t.timeStart}${t.timeEnd ? `–${t.timeEnd}` : ""}${s.status === "tambahan" ? " (tambahan)" : ""}`;
    });
  const notes: string[] = [];
  for (const e of events.filter((x) => x.date === date)) notes.push(`${e.emoji || "🏆"} ${escapeHtml(e.name || "Event")}`);
  const holiday = isHoliday(date);
  if (holiday) notes.push(`🎌 ${escapeHtml(holiday)}`);
  const off = schedules.filter((s) => s.date === date && s.status === "libur" && (!city || s.city === city || s.city === "Gabungan"));
  if (off.length && sessions.length === 0) notes.push("libur");
  return { label: dayLabel(date), sessions, notes };
}

export function weekScheduleText(today: string, schedules: readonly StoredSchedule[], events: readonly WeekEvent[], city: WeekCity | null, days = 7): string {
  const lines = [`📅 <b>Jadwal ${days} hari ke depan</b>${city ? ` · ${city}` : ""}`];
  for (let i = 0; i < days; i += 1) {
    const date = addIsoDays(today, i);
    const d = describeDay(date, schedules, events, city);
    const body = [...d.sessions, ...d.notes].join(" · ") || "tidak ada latihan";
    lines.push(`${i === 0 ? "<b>" : ""}${d.label}${i === 0 ? " (hari ini)</b>" : ""}: ${body}`);
  }
  lines.push("", "Ubah lewat <code>/jadwal …</code> atau menu Jadwal.");
  return lines.join("\n");
}

/** Morning reminder; null when nobody trains today. */
export function todayTrainingText(today: string, schedules: readonly StoredSchedule[], events: readonly WeekEvent[]): string | null {
  const d = describeDay(today, schedules, events, null);
  if (d.sessions.length === 0) return null;
  return [`🏋️ <b>Latihan hari ini</b> · ${d.label}`, ...d.sessions.map((s) => `• ${s} WIB`), ...d.notes.filter((n) => n !== "libur").map((n) => `• ${n}`)].join("\n");
}
