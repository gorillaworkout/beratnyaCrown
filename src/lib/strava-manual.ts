// Parser for text copied from the Strava club leaderboard ("This Week" / "Last Week" tab),
// name matching to crown-athletes, and merging with connected-athlete (API) data.
import { aggregateRuns, type WeeklyStats } from "./strava.ts";

export type ManualRow = {
  rank: number;
  name: string;
  distanceM: number;
  runs: number;
  longestM: number;
  avgPaceSPerKm: number | null;
  elevationM: number;
};

const KM_PER_MI = 1.609344;
const M_PER_FT = 0.3048;

/** Parses "42.5", "42,5", "1,234.5", "1.234,5" as numbers. */
export function parseLocaleNumber(raw: string): number | null {
  let s = raw.trim().replace(/\s/g, "");
  if (!s) return null;
  const hasDot = s.includes(".");
  const hasComma = s.includes(",");
  if (hasDot && hasComma) {
    // whichever separator is last is the decimal separator
    if (s.lastIndexOf(",") > s.lastIndexOf(".")) s = s.replace(/\./g, "").replace(",", ".");
    else s = s.replace(/,/g, "");
  } else if (hasComma) {
    const parts = s.split(",");
    s = parts.length === 2 && parts[1].length !== 3 ? `${parts[0]}.${parts[1]}` : s.replace(/,/g, "");
  } else if (hasDot) {
    const parts = s.split(".");
    if (parts.length > 2) s = s.replace(/\./g, "");
  }
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

const NUM = String.raw`\d[\d.,]*`;
const DIST_RE = new RegExp(String.raw`^(${NUM})\s*(km|mi)$`, "i");
const PACE_RE = /^(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(?:\/\s*(km|mi))?$/i;
const ELEV_RE = new RegExp(String.raw`^(${NUM})\s*(m|ft)?$`, "i");
const EMPTY_RE = /^(?:[-–—]+|n\/a)$/i;
const HEADER_RE = /^(rank|athlete|atlet|distance|jarak|runs?|lari|longest|terpanjang|avg\.?\s*pace|rata-rata\s*pace|pace|elev\.?\s*gain|elevation|elevasi|this week|last week|minggu ini|minggu lalu|leaderboard|papan peringkat)$/i;

function parseDistance(cell: string): number | null {
  const m = cell.match(DIST_RE);
  if (!m) return null;
  const n = parseLocaleNumber(m[1]);
  if (n === null) return null;
  return Math.round((m[2].toLowerCase() === "mi" ? n * KM_PER_MI : n) * 1000);
}

function parsePace(cell: string): number | null | undefined {
  if (EMPTY_RE.test(cell)) return null;
  const m = cell.match(PACE_RE);
  if (!m) return undefined;
  const secs = m[3] !== undefined ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) : Number(m[1]) * 60 + Number(m[2]);
  return m[4]?.toLowerCase() === "mi" ? Math.round(secs / KM_PER_MI) : secs;
}

function parseElevation(cell: string): number | null {
  if (EMPTY_RE.test(cell)) return 0;
  const m = cell.match(ELEV_RE);
  if (!m) return null;
  const n = parseLocaleNumber(m[1]);
  if (n === null) return null;
  return Math.round(m[2]?.toLowerCase() === "ft" ? n * M_PER_FT : n);
}

/** Splits pasted text into cells: tabs/newlines always separate; runs of 2+ spaces too. */
function cellsOf(text: string): string[] {
  return text
    .replace(/\r/g, "")
    .split(/\t|\n| {2,}/)
    .map((c) => c.replace(/\u00a0/g, " ").trim())
    .filter((c) => c && !HEADER_RE.test(c));
}

/** Single-line rows separated by single spaces, e.g. "1 Bayu D. 42.5 km 5 12.3 km 5:32 /km 120 m". */
const LINE_RE = new RegExp(
  String.raw`^\s*(?:(\d{1,3})[.)]?\s+)?(.+?)\s+(${NUM}\s*(?:km|mi))\s+(\d{1,3})\s+(${NUM}\s*(?:km|mi))\s+(\d{1,2}:\d{2}(?::\d{2})?\s*(?:\/\s*(?:km|mi))?|[-–—]+)\s+(${NUM}\s*(?:m|ft)?|[-–—]+)\s*$`,
  "i",
);

function rowFromParts(rank: number, name: string, dist: string, runs: string, longest: string, pace: string, elev: string): ManualRow | null {
  const distanceM = parseDistance(dist);
  const longestM = parseDistance(longest);
  const avgPace = parsePace(pace);
  const elevationM = parseElevation(elev);
  const runCount = Number(runs);
  const cleanName = name.replace(/\s+/g, " ").trim();
  if (distanceM === null || longestM === null || avgPace === undefined || elevationM === null || !Number.isInteger(runCount) || !cleanName) return null;
  return { rank, name: cleanName, distanceM, runs: runCount, longestM, avgPaceSPerKm: avgPace, elevationM };
}

export type ParseResult = { rows: ManualRow[]; skipped: string[] };

export function parseLeaderboardText(text: string): ParseResult {
  const lines = text.replace(/\r/g, "").split("\n").map((l) => l.trim()).filter(Boolean);
  // 1) one row per line (tab separated or space separated)
  const lineRows: ManualRow[] = [];
  const skipped: string[] = [];
  for (const line of lines) {
    const tabCells = line.split(/\t| {2,}/).map((c) => c.trim()).filter(Boolean);
    let row: ManualRow | null = null;
    if (tabCells.length >= 7) {
      const tail = tabCells.slice(-5);
      const head = tabCells.slice(0, -5);
      const rank = /^\d{1,3}$/.test(head[0]) && head.length > 1 ? Number(head.shift()) : 0;
      row = rowFromParts(rank, head.join(" "), tail[0], tail[1], tail[2], tail[3], tail[4]);
    } else if (tabCells.length === 6) {
      row = rowFromParts(0, tabCells[0], tabCells[1], tabCells[2], tabCells[3], tabCells[4], tabCells[5]);
    }
    if (!row) {
      const m = line.match(LINE_RE);
      if (m) row = rowFromParts(m[1] ? Number(m[1]) : 0, m[2], m[3], m[4], m[5], m[6], m[7]);
    }
    if (row) lineRows.push(row);
    else if (!HEADER_RE.test(line) && lines.length > 0) skipped.push(line);
  }
  if (lineRows.length > 0) return { rows: renumber(lineRows), skipped: skipped.filter((s) => !isNoise(s)) };

  // 2) one cell per line (typical when copying the web table): scan for the 5-cell numeric tail.
  const cells = cellsOf(text);
  const rows: ManualRow[] = [];
  let pending: string[] = [];
  for (let i = 0; i < cells.length; i++) {
    if (parseDistance(cells[i]) !== null && i + 4 < cells.length && pending.length > 0) {
      const [dist, runs, longest, pace, elev] = cells.slice(i, i + 5);
      const nameCells = [...pending];
      const rank = /^\d{1,3}$/.test(nameCells[0]) && nameCells.length > 1 ? Number(nameCells.shift()) : 0;
      // the name is the last cell before the numbers; earlier cells are avatars/initials/badges
      const row = rowFromParts(rank, nameCells[nameCells.length - 1].replace(/^\d{1,3}[.)]?\s+/, ""), dist, runs, longest, pace, elev);
      if (row) {
        if (nameCells.length > 1) skipped.push(...nameCells.slice(0, -1));
        rows.push(row);
        pending = [];
        i += 4;
        continue;
      }
    }
    pending.push(cells[i]);
    if (pending.length > 4) skipped.push(pending.shift()!);
  }
  if (pending.length) skipped.push(...pending);
  return { rows: renumber(rows), skipped: skipped.filter((s) => !isNoise(s)) };
}

function isNoise(s: string): boolean {
  return HEADER_RE.test(s) || /^(rank\s+athlete|athlete\s+distance)/i.test(s);
}

function renumber(rows: ManualRow[]): ManualRow[] {
  return rows.map((r, i) => ({ ...r, rank: r.rank > 0 ? r.rank : i + 1 }));
}

/* --------------------------- name matching -------------------------- */

export type AthleteRef = { id: string; name: string; stravaName?: string };

export function normalizeName(s: string): string {
  return s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();
}

/**
 * Maps a Strava display name ("Bayu D.", or a full name) to a crown athlete id.
 * Returns null when there is no match or the match is ambiguous (never guesses).
 */
export function matchAthlete(displayName: string, athletes: AthleteRef[]): string | null {
  const target = normalizeName(displayName);
  if (!target) return null;
  const explicit = athletes.filter((a) => a.stravaName && normalizeName(a.stravaName) === target);
  if (explicit.length === 1) return explicit[0].id;
  const exact = athletes.filter((a) => normalizeName(a.name) === target);
  if (exact.length === 1) return exact[0].id;

  const raw = displayName.trim();
  const initialMatch = raw.match(/^(.*\S)\s+([A-Za-zÀ-ÿ])\.?$/);
  if (!initialMatch) return null;
  const first = normalizeName(initialMatch[1]);
  const initial = normalizeName(initialMatch[2]);
  if (!first) return null;
  const firstWords = first.split(" ");
  const candidates = athletes.filter((a) => {
    const words = normalizeName(a.name).split(" ");
    if (words.length <= firstWords.length) return false;
    if (!firstWords.every((w, i) => words[i] === w)) return false;
    return words.slice(firstWords.length).some((w) => w.startsWith(initial));
  });
  return candidates.length === 1 ? candidates[0].id : null;
}

/* ------------------------------ merging ----------------------------- */

export type ConnectedAthlete = {
  stravaAthleteId: string;
  crownAthleteId: string | null;
  displayName: string;
  shareConsent: boolean;
  runs: { distanceM: number; movingTimeS: number; elevationM: number; isRun: boolean }[];
};

export type WeeklyEntry = WeeklyStats & {
  key: string;
  name: string;
  crownAthleteId: string | null;
  source: "strava_api" | "manual";
  rank: number;
};

/**
 * Merge per runner: connected + consented athletes use API data; everyone else uses the
 * manual leaderboard snapshot. A manual row is dropped when it belongs to a runner whose
 * API data is shown (same crownAthleteId, or same Strava short name).
 */
export function mergeWeekly(connected: ConnectedAthlete[], manual: (ManualRow & { crownAthleteId?: string | null })[]): WeeklyEntry[] {
  const entries: WeeklyEntry[] = [];
  const coveredCrown = new Set<string>();
  const coveredNames = new Set<string>();
  for (const c of connected) {
    if (!c.shareConsent) continue;
    const stats = aggregateRuns(c.runs);
    entries.push({ ...stats, key: c.crownAthleteId ?? `strava:${c.stravaAthleteId}`, name: c.displayName, crownAthleteId: c.crownAthleteId, source: "strava_api", rank: 0 });
    if (c.crownAthleteId) coveredCrown.add(c.crownAthleteId);
    coveredNames.add(normalizeName(c.displayName));
  }
  for (const m of manual) {
    const crownId = m.crownAthleteId ?? null;
    if (crownId && coveredCrown.has(crownId)) continue;
    if (coveredNames.has(normalizeName(m.name))) continue;
    entries.push({
      key: crownId ?? `manual:${normalizeName(m.name)}`,
      name: m.name,
      crownAthleteId: crownId,
      source: "manual",
      rank: 0,
      distanceM: m.distanceM,
      runs: m.runs,
      longestM: m.longestM,
      movingTimeS: m.avgPaceSPerKm !== null ? Math.round((m.avgPaceSPerKm * m.distanceM) / 1000) : 0,
      elevationM: m.elevationM,
      avgPaceSPerKm: m.avgPaceSPerKm,
    });
    if (crownId) coveredCrown.add(crownId);
  }
  entries.sort((a, b) => b.distanceM - a.distanceM || a.name.localeCompare(b.name));
  return entries.map((e, i) => ({ ...e, rank: i + 1 }));
}
