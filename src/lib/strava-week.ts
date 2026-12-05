// Week helpers for the Strava club leaderboard archive. Pure (no Firebase) so node:test can run them.
// Strava resets the club leaderboard at Sunday 23:59 club time; Crown's club is WIB (Asia/Jakarta).
// A week = Monday 00:00 – Sunday 23:59 WIB, keyed by ISO week: "YYYY-Www" (e.g. 2026-W49 = 30 Nov – 6 Dec 2026).

export const CLUB_ID = "2427630";
export const CLUB_TIMEZONE = "Asia/Jakarta";

/** Calendar date (YYYY-MM-DD) of an instant in the given IANA timezone. */
export function zonedDate(instant: Date, timezone = CLUB_TIMEZONE): string {
  return new Intl.DateTimeFormat("sv-SE", { timeZone: timezone }).format(instant);
}

export function addDays(date: string, days: number): string {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

function dayOfWeek(date: string): number {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay(); // 0 = Sunday
}

/** Monday of the Mon–Sun week containing a calendar date. */
export function mondayOf(date: string): string {
  const dow = dayOfWeek(date);
  return addDays(date, dow === 0 ? -6 : 1 - dow);
}

/** ISO-8601 week key of a calendar date, e.g. "2026-W49". */
export function weekKeyOfDate(date: string): string {
  const thursday = addDays(mondayOf(date), 3); // ISO year = year of the week's Thursday
  const year = Number(thursday.slice(0, 4));
  const jan4 = `${year}-01-04`;
  const week1Monday = mondayOf(jan4);
  const [y1, m1, d1] = week1Monday.split("-").map(Number);
  const [y2, m2, d2] = mondayOf(date).split("-").map(Number);
  const weeks = Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / (7 * 86_400_000)) + 1;
  return `${year}-W${String(weeks).padStart(2, "0")}`;
}

/** Week key of an instant, using WIB calendar days. */
export function weekKeyOf(instant: Date, timezone = CLUB_TIMEZONE): string {
  return weekKeyOfDate(zonedDate(instant, timezone));
}

export function isValidWeekKey(key: unknown): key is string {
  if (typeof key !== "string") return false;
  const m = key.match(/^(\d{4})-W(\d{2})$/);
  if (!m) return false;
  const week = Number(m[2]);
  if (week < 1 || week > 53) return false;
  return weekKeyOfDate(weekStartOfKey(key)) === key; // rejects W53 in 52-week years
}

/** Monday (YYYY-MM-DD) of an ISO week key. */
export function weekStartOfKey(key: string): string {
  const [yearStr, weekStr] = key.split("-W");
  const week1Monday = mondayOf(`${yearStr}-01-04`);
  return addDays(week1Monday, (Number(weekStr) - 1) * 7);
}

export function weekRange(key: string): { start: string; end: string } {
  const start = weekStartOfKey(key);
  return { start, end: addDays(start, 6) };
}

export function shiftWeekKey(key: string, weeks: number): string {
  return weekKeyOfDate(addDays(weekStartOfKey(key), weeks * 7));
}

/** The week Strava's "Last Week" tab shows right now. */
export function lastWeekKey(now = new Date(), timezone = CLUB_TIMEZONE): string {
  return shiftWeekKey(weekKeyOf(now, timezone), -1);
}

/** 1 = Monday … 7 = Sunday, in WIB. */
export function isoDayOfWeek(now = new Date(), timezone = CLUB_TIMEZONE): number {
  const dow = dayOfWeek(zonedDate(now, timezone));
  return dow === 0 ? 7 : dow;
}

/**
 * Reminder decision for the cron: Monday/Tuesday WIB and last week's snapshot is missing.
 * (Strava's "Last Week" tab only shows the previous week, so after the next reset it is gone.)
 */
export function reminderStatus(now: Date, existingKeys: Set<string>, timezone = CLUB_TIMEZONE, firstWeek?: string) {
  const week = lastWeekKey(now, timezone);
  const day = isoDayOfWeek(now, timezone);
  // weeks before the season start are never "missing"
  const missing = !existingKeys.has(week) && (!firstWeek || week >= firstWeek);
  return { week, missing, remind: missing && (day === 1 || day === 2), daysLeft: 8 - day };
}
