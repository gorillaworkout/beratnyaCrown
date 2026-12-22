// Text of the Telegram reminder sent by /api/cron/strava-reminder. Pure so node:test can run it.
import { seasonWeekNumber } from "./strava-season.ts";
import { addDays, shiftWeekKey, weekRange, weekStartOfKey } from "./strava-week.ts";
import { escapeHtml } from "./telegram.ts";

// Fixed: NEXT_PUBLIC_BASE_URL on Vercel points at another app (jastipdigw), so bot links must not use it.
export const DEFAULT_APP_URL = "https://app.crownallstar.com";

const fmt = (date: string) =>
  new Date(`${date}T00:00:00Z`).toLocaleDateString("id-ID", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

/** Sunday (YYYY-MM-DD) of the week after `missingWeek`: Strava's "Last Week" tab is gone after 23:59 WIB that day. */
export function stravaDeadline(missingWeek: string): string {
  return addDays(weekStartOfKey(shiftWeekKey(missingWeek, 1)), 6);
}

export function stravaReminderText(status: { week: string; daysLeft: number }, appUrl = DEFAULT_APP_URL): string {
  const { start, end } = weekRange(status.week);
  const n = seasonWeekNumber(status.week);
  const label = n >= 1 ? `Minggu ke-${n}` : status.week;
  const url = `${appUrl.replace(/\/+$/, "")}/dashboard/lari`;
  const left = status.daysLeft <= 1 ? "hari ini terakhir" : `${status.daysLeft} hari lagi`;
  return [
    `🏃 <b>Leaderboard Strava ${escapeHtml(label)} belum disimpan</b>`,
    `Periode: ${escapeHtml(fmt(start))} – ${escapeHtml(fmt(end))}`,
    "",
    `Tab "Last Week" di Strava hilang <b>${escapeHtml(fmt(stravaDeadline(status.week)))} 23.59 WIB</b> (${escapeHtml(left)}). Setelah itu datanya tidak bisa diambil lagi.`,
    "",
    `Admin: buka Strava → club Crown → Leaderboard → "Last Week", salin tabelnya, lalu tempel di ${escapeHtml(url)} (tab Tempel).`,
  ].join("\n");
}
