// Season (cumulative) leaderboard: sums the archived weekly Strava club leaderboards from the first
// week of the running event until the week of the next Kejurnas. Pure (no Firebase) so node:test can run it.
import type { WeeklyEntry } from "./strava-manual.ts";
import { normalizeName } from "./strava-manual.ts";
import { addDays, shiftWeekKey, weekKeyOfDate, weekStartOfKey } from "./strava-week.ts";

/** The running event started Tue 2026-12-01, so the season counts from ISO week 2026-W49 (30 Nov – 6 Dec). */
export const SEASON_START_WEEK = "2026-W49";

export type CrownEventRef = { name?: unknown; date?: unknown };

/**
 * Last week of the season: the week of the earliest Kejurnas in crown-events dated on/after the season start.
 * null = no Kejurnas scheduled yet, the season stays open.
 */
export function seasonEnd(events: CrownEventRef[], startWeek = SEASON_START_WEEK): { week: string; date: string; name: string } | null {
  const from = weekStartOfKey(startWeek);
  const next = events
    .filter((e): e is { name: string; date: string } =>
      typeof e.name === "string" && /kejurnas/i.test(e.name) && typeof e.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(e.date) && e.date >= from)
    .sort((a, b) => a.date.localeCompare(b.date))[0];
  return next ? { week: weekKeyOfDate(next.date), date: next.date, name: next.name } : null;
}

/** Week keys from start to end inclusive (both ISO week keys, start <= end). */
export function weeksBetween(startWeek: string, endWeek: string): string[] {
  const out: string[] = [];
  for (let w = startWeek; w <= endWeek && out.length < 260; w = shiftWeekKey(w, 1)) out.push(w);
  return out;
}

/** 1 for the season's first week, 2 for the next; 0 or less for weeks before the season. */
export function seasonWeekNumber(weekKey: string, startWeek = SEASON_START_WEEK): number {
  const days = (Date.parse(weekStartOfKey(weekKey)) - Date.parse(weekStartOfKey(startWeek))) / 86_400_000;
  return Math.round(days / 7) + 1;
}

export type SeasonWeek = { weekKey: string; entries: WeeklyEntry[] };

export type SeasonRow = {
  rank: number;
  key: string;
  name: string;
  crownAthleteId: string | null;
  crownName: string | null;
  distanceM: number;
  runs: number;
  longestM: number;
  elevationM: number;
  avgPaceSPerKm: number | null;
  weeks: number;
  /** One item per counted week, oldest first; rank is that week's Strava rank. */
  history: RunnerWeek[];
};

export type RunnerWeek = { weekKey: string; rank: number; distanceM: number; runs: number; longestM: number; avgPaceSPerKm: number | null; elevationM: number };

const nameKey = (name: string) => `name:${normalizeName(name)}`;

/**
 * Sums entries per runner over the given weeks (weeks outside [startWeek, endWeek] are ignored).
 * A runner is the matched Crown athlete, else the Strava display name. A name that was matched to an
 * athlete in any week is counted as that athlete in weeks where it was left unmatched.
 * Sorted by distance (desc), then runs; equal distance and runs share a rank.
 */
export function aggregateSeason(weeks: SeasonWeek[], startWeek: string, endWeek: string | null): SeasonRow[] {
  const inSeason = weeks.filter((w) => w.weekKey >= startWeek && (endWeek === null || w.weekKey <= endWeek));

  const nameToAthlete = new Map<string, { id: string; name: string | null }>();
  for (const w of inSeason) for (const e of w.entries) {
    if (e.crownAthleteId && !nameToAthlete.has(nameKey(e.name))) nameToAthlete.set(nameKey(e.name), { id: e.crownAthleteId, name: e.crownName });
  }

  type Acc = SeasonRow & { paceWeightedS: number; paceDistanceM: number; weekSet: Set<string> };
  const acc = new Map<string, Acc>();
  for (const w of inSeason) for (const e of w.entries) {
    const linked = e.crownAthleteId ? { id: e.crownAthleteId, name: e.crownName } : nameToAthlete.get(nameKey(e.name)) ?? null;
    const key = linked ? `athlete:${linked.id}` : nameKey(e.name);
    let a = acc.get(key);
    if (!a) {
      a = { rank: 0, key, name: e.name, crownAthleteId: linked?.id ?? null, crownName: linked?.name ?? null, distanceM: 0, runs: 0, longestM: 0, elevationM: 0, avgPaceSPerKm: null, weeks: 0, history: [], paceWeightedS: 0, paceDistanceM: 0, weekSet: new Set() };
      acc.set(key, a);
    }
    if (!a.crownName && linked?.name) a.crownName = linked.name;
    a.distanceM += e.distanceM;
    a.runs += e.runs;
    a.elevationM += e.elevationM;
    a.longestM = Math.max(a.longestM, e.longestM);
    if (e.avgPaceSPerKm !== null && e.distanceM > 0) { a.paceWeightedS += e.avgPaceSPerKm * e.distanceM; a.paceDistanceM += e.distanceM; }
    a.weekSet.add(w.weekKey);
    a.history.push({ weekKey: w.weekKey, rank: e.rank, distanceM: e.distanceM, runs: e.runs, longestM: e.longestM, avgPaceSPerKm: e.avgPaceSPerKm, elevationM: e.elevationM });
  }

  const rows = [...acc.values()]
    .map(({ paceWeightedS, paceDistanceM, weekSet, ...r }) => ({ ...r, history: r.history.sort((x, y) => x.weekKey.localeCompare(y.weekKey)), avgPaceSPerKm: paceDistanceM > 0 ? Math.round(paceWeightedS / paceDistanceM) : null, weeks: weekSet.size }))
    .sort((a, b) => b.distanceM - a.distanceM || b.runs - a.runs || (a.crownName ?? a.name).localeCompare(b.crownName ?? b.name));
  rows.forEach((r, i) => {
    const prev = rows[i - 1];
    r.rank = prev && prev.distanceM === r.distanceM && prev.runs === r.runs ? prev.rank : i + 1;
  });
  return rows;
}

/**
 * Season summary for the page: rows, totals, and which finished weeks are still missing a paste.
 * `lastFinishedWeek` = the week before the current one (the current week is still running on Strava).
 */
export function seasonSummary(weeks: SeasonWeek[], opts: { startWeek?: string; endWeek: string | null; lastFinishedWeek: string }) {
  const startWeek = opts.startWeek ?? SEASON_START_WEEK;
  const rows = aggregateSeason(weeks, startWeek, opts.endWeek);
  const lastCountable = opts.endWeek !== null && opts.endWeek < opts.lastFinishedWeek ? opts.endWeek : opts.lastFinishedWeek;
  const saved = new Set(weeks.map((w) => w.weekKey));
  const expected = lastCountable >= startWeek ? weeksBetween(startWeek, lastCountable) : [];
  const counted = weeks.map((w) => w.weekKey).filter((k) => k >= startWeek && (opts.endWeek === null || k <= opts.endWeek)).sort();
  return {
    startWeek,
    endWeek: opts.endWeek,
    rows,
    totals: { distanceM: rows.reduce((s, r) => s + r.distanceM, 0), runs: rows.reduce((s, r) => s + r.runs, 0), runners: rows.length },
    countedWeeks: counted,
    missingWeeks: expected.filter((k) => !saved.has(k)),
  };
}

/** Days from a WIB calendar date to the end date (0 on the day itself, negative after). */
export function daysUntil(today: string, date: string): number {
  let n = 0;
  if (today <= date) { for (let d = today; d < date && n < 4000; d = addDays(d, 1)) n++; return n; }
  for (let d = date; d < today && n < 4000; d = addDays(d, 1)) n++;
  return -n;
}
