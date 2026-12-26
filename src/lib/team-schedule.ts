import { isHoliday } from "./holidays.ts";

export type ScheduleCity = "Bandung" | "Jakarta" | "Gabungan";

export type StoredSchedule = {
  id: string;
  date: string;
  status?: string | null;
  city?: string | null;
  timeStart?: string;
  timeEnd?: string;
  /** Teams that train in this session. Missing or empty = every division. */
  divisions?: string[] | null;
};

/** The team's divisions (crown-athletes.divisions values). */
export const DIVISIONS = ["All Girl", "Coed", "C4"] as const;
export type Division = (typeof DIVISIONS)[number];
export const DIVISION_SHORT: Record<Division, string> = { "All Girl": "AG", Coed: "Coed", C4: "C4" };

/** Known divisions of a session, in DIVISIONS order; undefined = every division (also when all are listed). */
export function sessionDivisions(divisions?: readonly string[] | null): Division[] | undefined {
  const picked = DIVISIONS.filter((d) => divisions?.includes(d));
  return picked.length === 0 || picked.length === DIVISIONS.length ? undefined : picked;
}

/** "AG + Coed" for a subset, "" for every division. */
export function divisionsLabel(divisions?: readonly string[] | null): string {
  return sessionDivisions(divisions)?.map((d) => DIVISION_SHORT[d]).join(" + ") ?? "";
}

export type TrainingSession = {
  id: string;
  date: string;
  city: ScheduleCity;
  status: "latihan" | "tambahan";
  timeStart?: string;
  timeEnd?: string;
  /** Undefined = every division. */
  divisions?: Division[];
  virtual: boolean;
};

const TRAINING_START = "2026-04-01";
/** From this date Sunday is no longer a regular day; Sunday sessions are added by hand in Jadwal. */
export const SUNDAY_REGULAR_UNTIL = "2026-12-06";

export function addIsoDays(iso: string, days: number): string {
  const [year, month, day] = iso.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10);
}

export function isoWeekday(iso: string): number {
  return new Date(`${iso}T00:00:00Z`).getUTCDay();
}

export function monthBounds(yearMonth: string): { start: string; end: string } {
  const [year, month] = yearMonth.split("-").map(Number);
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return { start: `${yearMonth}-01`, end: `${yearMonth}-${String(last).padStart(2, "0")}` };
}

/**
 * Peringatan libur (Bundel A): alasan kenapa tanggal `date` sebaiknya tidak
 * dijadwalkan latihan — nama hari libur nasional, atau "ditandai libur di
 * jadwal" bila tanggal itu punya penanda libur tersimpan. Penanda libur
 * dipakai untuk libur 2027 & jeda 20–31 Des 2026 yang dibuat manual, karena
 * isHoliday() hanya mengenal libur 2026. Mengembalikan null bila bukan libur.
 */
export function holidayWarningFor(
  date: string,
  schedules: readonly { date: string; status?: string | null }[],
): string | null {
  const holidayName = isHoliday(date);
  if (holidayName) return `adalah hari libur: ${holidayName}`;
  if (schedules.some((schedule) => schedule.date === date && schedule.status === "libur")) {
    return "ditandai libur di jadwal";
  }
  return null;
}

export function cityOf(city?: string | null): ScheduleCity {
  return city === "Jakarta" || city === "Gabungan" ? city : "Bandung";
}

/** Bandung's regular days: Wednesday and Saturday (Sunday too, before SUNDAY_REGULAR_UNTIL). */
export function isRegularTrainingDay(date: string): boolean {
  if (date < TRAINING_START) return false;
  const weekday = isoWeekday(date);
  return weekday === 3 || weekday === 6 || (weekday === 0 && date < SUNDAY_REGULAR_UNTIL);
}

/**
 * Whether Bandung trains on a regular day without a stored document of its own.
 * Only a Bandung or Gabungan document (any status) replaces the regular session; a Jakarta-only
 * document does not. Holidays and event days (crown-events) have no regular session.
 */
export function hasRegularBandungSession(
  date: string,
  storedOnDate: readonly { city?: string | null }[],
  eventDates?: ReadonlySet<string>,
): boolean {
  if (!isRegularTrainingDay(date) || isHoliday(date) || eventDates?.has(date)) return false;
  return !storedOnDate.some((schedule) => cityOf(schedule.city) !== "Jakarta");
}

/**
 * Whether deleting a Bandung session, or moving it to Jakarta, leaves Bandung with no document of its own on a regular
 * day, so the regular session would quietly come back (and be billed). The caller then stores a Bandung libur marker.
 */
export function needsBandungOffMarker(
  date: string,
  removed: { city?: string | null; status?: string | null },
  storedAfter: readonly { city?: string | null }[],
  eventDates?: ReadonlySet<string>,
): boolean {
  const wasBandungSession = (removed.status === "latihan" || removed.status === "tambahan") && cityOf(removed.city) !== "Jakarta";
  return wasBandungSession && hasRegularBandungSession(date, storedAfter, eventDates);
}

export type ExtraSessionPlan =
  | { ok: true; city: ScheduleCity; keepRegular: boolean }
  | { ok: false; reason: string };

/**
 * Adding a session in Jadwal. The chosen city is kept, also when it already trains that day (a second session).
 * keepRegular: Bandung's regular session has no document yet and a new Bandung document would replace it, so the
 * caller stores the regular session first. Gabungan is for days without any session.
 */
export function planExtraSession(
  date: string,
  storedOnDate: readonly { city?: string | null; status?: string | null }[],
  city: ScheduleCity,
  eventDates?: ReadonlySet<string>,
): ExtraSessionPlan {
  const regular = hasRegularBandungSession(date, storedOnDate, eventDates);
  if (city === "Gabungan") {
    const trains = regular || storedOnDate.some((schedule) => schedule.status === "latihan" || schedule.status === "tambahan");
    return trains ? { ok: false, reason: "Sudah ada latihan di tanggal ini. Gabungan hanya untuk tanggal tanpa latihan." } : { ok: true, city, keepRegular: false };
  }
  return { ok: true, city, keepRegular: city === "Bandung" && regular };
}

/** Whether an athlete of `city` has a session on `date` (empty city = every session, Gabungan = everyone). */
export function hasSessionFor(sessions: readonly { date: string; city?: string | null }[], date: string, city?: string | null): boolean {
  const own = city?.trim();
  return sessions.some((session) => session.date === date && (session.city === "Gabungan" || !own || session.city === own));
}

/**
 * Training sessions that actually happen: stored latihan/tambahan documents, plus Bandung's regular
 * day as a virtual session (see hasRegularBandungSession). Stored documents are not changed.
 * This is the one rule for kas-sync, bulk pay, the Kas page and Jadwal.
 */
export function listTrainingSessions(
  schedules: StoredSchedule[],
  start: string,
  end: string,
  eventDates?: ReadonlySet<string>,
): TrainingSession[] {
  const byDate = new Map<string, StoredSchedule[]>();
  for (const schedule of schedules) {
    if (!schedule.date) continue;
    byDate.set(schedule.date, [...(byDate.get(schedule.date) ?? []), schedule]);
  }

  const sessions: TrainingSession[] = [];
  for (let date = start; date <= end; date = addIsoDays(date, 1)) {
    const stored = byDate.get(date) ?? [];
    for (const schedule of stored) {
      if (schedule.status !== "latihan" && schedule.status !== "tambahan") continue;
      sessions.push({
        id: schedule.id,
        date,
        city: cityOf(schedule.city),
        status: schedule.status,
        timeStart: schedule.timeStart,
        timeEnd: schedule.timeEnd,
        ...(sessionDivisions(schedule.divisions) ? { divisions: sessionDivisions(schedule.divisions) } : {}),
        virtual: false,
      });
    }
    if (hasRegularBandungSession(date, stored, eventDates)) {
      sessions.push({ id: `virtual:Bandung:${date}`, date, city: "Bandung", status: "latihan", virtual: true });
    }
  }
  return sessions;
}

/** Distinct training dates from `start` up to (not including) `endExclusive`, by the same rule kas-sync bills. */
export function trainingDatesBetween(
  schedules: StoredSchedule[],
  start: string,
  endExclusive: string,
  eventDates?: ReadonlySet<string>,
): string[] {
  if (endExclusive <= start) return [];
  const sessions = listTrainingSessions(schedules, start, addIsoDays(endExclusive, -1), eventDates);
  return Array.from(new Set(sessions.map((s) => s.date))).sort();
}

/**
 * Default start and end of a session when the schedule does not say: Sunday 10:00–13:00 in every city,
 * otherwise Bandung 17:30–22:00 and Jakarta or Gabungan 19:00–22:00.
 */
export function defaultSessionTimes(date: string, city?: string | null): { timeStart: string; timeEnd: string } {
  const sunday = new Date(`${date}T00:00:00Z`).getUTCDay() === 0;
  if (sunday) return { timeStart: "10:00", timeEnd: "13:00" };
  return { timeStart: cityOf(city) === "Bandung" ? "17:30" : "19:00", timeEnd: "22:00" };
}
