// Parser for text copied from the Strava club leaderboard ("Last Week" tab) and optional
// name matching to crown-athletes. Pure (no Firebase) so node:test can run it.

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
export function parseLocaleNumber(raw: string, integer = false): number | null {
  let s = raw.trim().replace(/\s/g, "");
  if (integer && /^\d{1,3}([.,]\d{3})+$/.test(s)) return Number(s.replace(/[.,]/g, ""));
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
const HEADER_RE = /^(rank|peringkat|athlete|atlet|distance|jarak|runs?|lari|longest|terpanjang|terjauh|avg\.?\s*pace|rata-rata\s*(pace|kecepatan|laju)|pace|laju|elev\.?\s*gain|elevation|elevasi|peningkatan\s*elev\.?|this week|last week|minggu ini|minggu lalu|leaderboard|papan peringkat|show all|tampilkan semua)$/i;
const UNIT_CELL_RE = /^(km|mi|m|ft|\/\s*km|\/\s*mi)$/i;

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
  const n = parseLocaleNumber(m[1], true);
  if (n === null) return null;
  return Math.round(m[2]?.toLowerCase() === "ft" ? n * M_PER_FT : n);
}

/** Splits pasted text into cells: tabs/newlines always separate; runs of 2+ spaces too. */
function cellsOf(text: string): string[] {
  const raw = text
    .replace(/\r/g, "")
    .split(/\t|\n| {2,}/)
    .map((c) => c.replace(/\u00a0/g, " ").trim())
    .filter((c) => c && !HEADER_RE.test(c));
  // "42.5" + "km" or "5:32" + "/km" copied as separate cells -> join the unit onto the number
  const out: string[] = [];
  for (const c of raw) {
    if (UNIT_CELL_RE.test(c) && out.length && /\d$/.test(out[out.length - 1])) out[out.length - 1] += ` ${c}`;
    else out.push(c);
  }
  return out;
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
  text = text.replace(/\u00a0/g, " ");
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
/** short[i] is a prefix of long[i] for every word, the first word is equal, and a cut-off word keeps at least 3 letters. */
function wordPrefixMatch(short: string[], long: string[]): boolean {
  if (!short[0] || short.length > long.length || short[0] !== long[0]) return false;
  return short.every((w, i) => w === long[i] || (w.length >= 3 && long[i].startsWith(w)));
}

export function matchAthlete(displayName: string, athletes: AthleteRef[]): string | null {
  const target = normalizeName(displayName);
  if (!target) return null;
  const explicit = athletes.filter((a) => a.stravaName && normalizeName(a.stravaName) === target);
  if (explicit.length === 1) return explicit[0].id;
  const exact = athletes.filter((a) => normalizeName(a.name) === target);
  if (exact.length === 1) return exact[0].id;

  const raw = displayName.trim();
  const initialMatch = raw.match(/^(.*\S)\s+([A-Za-zÀ-ÿ])\.?$/);
  if (!initialMatch) {
    // Full names that differ in length: "Mira Nurhasanah" ~ "Mira", "fatikha resma" ~ "fatikha resmadisty alviantina rossy".
    const words = target.split(" ");
    const fuzzy = athletes.filter((a) => {
      const other = normalizeName(a.name).split(" ");
      return wordPrefixMatch(words, other) || wordPrefixMatch(other, words);
    });
    return fuzzy.length === 1 ? fuzzy[0].id : null;
  }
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

/* ------------------------------ entries ----------------------------- */

export type WeeklyEntry = ManualRow & { crownAthleteId: string | null; crownName: string | null };

/**
 * Attach optional crown-athletes mapping. overrides: { [stravaName]: athleteId | null }
 * (null = force "not matched"; unknown ids are ignored). Unmatched names stay as typed.
 */
export function buildEntries(rows: ManualRow[], athletes: AthleteRef[], overrides: Record<string, unknown> = {}): WeeklyEntry[] {
  const byId = new Map(athletes.map((a) => [a.id, a.name]));
  return rows.map((r) => {
    const o = overrides[r.name];
    const crownAthleteId = o === null ? null : typeof o === "string" && byId.has(o) ? o : matchAthlete(r.name, athletes);
    return { ...r, crownAthleteId, crownName: crownAthleteId ? byId.get(crownAthleteId) ?? null : null };
  });
}

export function totals(entries: Pick<ManualRow, "distanceM" | "runs">[]): { distanceM: number; runs: number; runners: number } {
  let distanceM = 0;
  let runs = 0;
  for (const e of entries) {
    distanceM += e.distanceM;
    runs += e.runs;
  }
  return { distanceM, runs, runners: entries.length };
}
