import { KAS_CLEANUP_FROM } from "./jakarta-date.ts";
import { addIsoDays, hasSessionFor, listTrainingSessions, type StoredSchedule, type TrainingSession } from "./team-schedule.ts";
import { athletesForSession, nextUnpaidTrainingDates } from "./kas-city.ts";
import { isUntouchedSyncRow, kasDailyDocId } from "./kas-payment.ts";
import { kasStatusPatch } from "./kas-status.ts";

export type SyncAthlete = {
  id: string;
  name: string;
  city?: string | null;
  division?: string | null;
  divisions?: string[];
  kasExempt?: boolean;
  vakum?: boolean;
  /** Jakarta date the athlete joined; nothing is billed before it. */
  joinDate: string;
};

export type SyncRow = {
  id: string;
  date?: string;
  athleteId?: string;
  /** Athlete's city when the row was billed ("" = no city). Rows from before this field use the current city. */
  billedCity?: string;
  totalBilled?: number;
  paidAmount?: number;
  isSettled?: boolean;
  paidKas?: boolean;
  isLate?: boolean;
  noNews?: boolean;
  isExcused?: boolean;
  isExcusedWork?: boolean;
  isExcusedOther?: boolean;
};

export type NewKasRow = { id: string; data: Record<string, unknown> };

export type KasSyncPlan = {
  sessions: TrainingSession[];
  billedAthletes: number;
  creates: NewKasRow[];
  deletes: string[];
  preJoinDeletes: string[];
  moves: { deleteId: string; creates: NewKasRow[] }[];
};

/** City a row is billed for, kept on the row so a later city move does not change which sessions it belonged to. */
const cityOf = (athlete: SyncAthlete) => (athlete.city ?? "").trim();
const divisionOf = (athlete: SyncAthlete) => (Array.isArray(athlete.divisions) ? athlete.divisions.join(", ") : athlete.division || "");

/**
 * What kas-sync writes, from crown-schedules, crown-events, crown-athletes and crown-kas-daily.
 * - Creates a Kas Rp13.000 row per athlete per finished session (an admin changes it to Alpa), for the athletes of
 *   the session's city and divisions (athletesForSession). Divisions only narrow who is billed; cleanup below stays
 *   city-based, so narrowing a past session's divisions never deletes rows.
 * - Deletes untouched rows on dates that lost their session or predate the join date.
 * - Moves a prepaid session off a date that lost its session to the athlete's next free session.
 * Existing rows are never rewritten, and dates before KAS_CLEANUP_FROM are frozen: removing an old event or
 * libur marker must not bill everyone for that old day.
 */
export function planKasSync(input: {
  schedules: StoredSchedule[];
  eventDates: ReadonlySet<string>;
  athletes: SyncAthlete[];
  rows: SyncRow[];
  today: string;
}): KasSyncPlan {
  const { schedules, eventDates, rows, today } = input;
  const yesterday = addIsoDays(today, -1);
  const sessions = listTrainingSessions(schedules, KAS_CLEANUP_FROM, yesterday, eventDates);
  const billed = input.athletes.filter((athlete) => !athlete.kasExempt && !athlete.vakum);
  const allById = new Map(input.athletes.map((athlete) => [athlete.id, athlete]));
  const billedById = new Map(billed.map((athlete) => [athlete.id, athlete]));

  const existing = new Set(rows.filter((row) => row.date && row.athleteId).map((row) => `${row.date}|${row.athleteId}`));
  const creates: NewKasRow[] = [];
  for (const session of sessions) {
    for (const athlete of athletesForSession(session.city, billed, session.divisions)) {
      if (session.date < athlete.joinDate) continue;
      const key = `${session.date}|${athlete.id}`;
      if (existing.has(key)) continue;
      existing.add(key);
      creates.push({
        id: kasDailyDocId(athlete.id, session.date),
        data: {
          date: session.date,
          athleteId: athlete.id,
          name: athlete.name,
          division: divisionOf(athlete),
          billedCity: cityOf(athlete),
          ...kasStatusPatch("hadir"),
          isSettled: false,
        },
      });
    }
  }

  const inCleanupWindow = (row: SyncRow): row is SyncRow & { date: string; athleteId: string } =>
    !!row.date && !!row.athleteId && row.date >= KAS_CLEANUP_FROM && row.date <= yesterday;

  const deletes: string[] = [];
  const preJoinDeletes: string[] = [];
  for (const row of rows) {
    if (!inCleanupWindow(row) || !isUntouchedSyncRow(row)) continue;
    const athlete = allById.get(row.athleteId);
    if (!athlete) continue; // deleted athlete: leave the row alone
    if (!hasSessionFor(sessions, row.date, row.billedCity ?? cityOf(athlete))) deletes.push(row.id);
    if (row.date < athlete.joinDate) preJoinDeletes.push(row.id);
  }

  const futureSessions = listTrainingSessions(schedules, today, addIsoDays(today, 120), eventDates);
  const datesByAthlete = new Map<string, Set<string>>();
  for (const row of rows) {
    if (!row.date || !row.athleteId) continue;
    const dates = datesByAthlete.get(row.athleteId) ?? new Set<string>();
    dates.add(row.date);
    datesByAthlete.set(row.athleteId, dates);
  }
  const moves: KasSyncPlan["moves"] = [];
  for (const row of rows) {
    if (!inCleanupWindow(row)) continue;
    if (row.isSettled !== true || row.paidKas !== true) continue;
    if (row.paidAmount !== 13000 && row.paidAmount !== 26000) continue;
    const athlete = billedById.get(row.athleteId);
    if (!athlete) continue; // exempt, vakum or deleted
    const city = cityOf(athlete);
    if (hasSessionFor(sessions, row.date, row.billedCity ?? city)) continue;
    const count = Math.floor(row.paidAmount / 13000);
    const owned = datesByAthlete.get(row.athleteId) ?? new Set<string>();
    const targets = nextUnpaidTrainingDates(futureSessions, athlete, owned, yesterday, count);
    if (targets.length < count) continue; // not enough sessions ahead: keep the row
    for (const target of targets) owned.add(target);
    moves.push({
      deleteId: row.id,
      creates: targets.map((target) => ({
        id: kasDailyDocId(row.athleteId, target),
        data: {
          date: target,
          athleteId: row.athleteId,
          name: athlete.name,
          division: divisionOf(athlete),
          billedCity: city,
          ...kasStatusPatch("hadir"),
          paidAmount: 13000,
          isSettled: true,
        },
      })),
    });
  }

  return { sessions, billedAthletes: billed.length, creates, deletes, preJoinDeletes, moves };
}
