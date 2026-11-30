import { addDays, isValidWeekStart, stravaConfig, weekStartOf, DEFAULT_CLUB_ID, DEFAULT_CLUB_TIMEZONE } from "@/lib/strava";
import { matchAthlete, parseLeaderboardText } from "@/lib/strava-manual";
import { authErrorResponse, requireAdmin } from "@/lib/server-auth";
import { COL, getDb, getFieldValue, loadAthleteRefs, weeklyDocId, writeWeek } from "@/lib/strava-store";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const MAX_TEXT = 100_000;

function clubCfg() {
  return stravaConfig() ?? { clientId: "", clientSecret: "", verifyToken: "", apiBase: "", clubId: process.env.STRAVA_CLUB_ID || DEFAULT_CLUB_ID, timezone: process.env.STRAVA_CLUB_TIMEZONE || DEFAULT_CLUB_TIMEZONE };
}

/**
 * Admin: POST { text, week?, save?: boolean, overrides?: { [name]: crownAthleteId | null } }.
 * Without save it only previews (parse + name matching). With save it stores the snapshot for the week
 * (default: last week, i.e. Strava's "Last Week" tab) and rewrites the weekly archive.
 */
export async function POST(request: Request) {
  let admin;
  try {
    admin = await requireAdmin(request);
  } catch (error) {
    const res = authErrorResponse(error, { forbidden: "Hanya admin yang boleh menyimpan snapshot leaderboard." });
    if (res) return res;
    throw error;
  }
  const body = await request.json().catch(() => null);
  const text = typeof body?.text === "string" ? body.text : "";
  if (!text.trim() || text.length > MAX_TEXT) return Response.json({ error: "Tempel teks leaderboard Strava dulu." }, { status: 400 });
  const cfg = clubCfg();
  const week = isValidWeekStart(body?.week) ? body.week : addDays(weekStartOf(new Date(), cfg.timezone), -7);

  const db = await getDb();
  const athletes = await loadAthleteRefs(db);
  const overrides = body?.overrides && typeof body.overrides === "object" ? (body.overrides as Record<string, unknown>) : {};
  const validIds = new Set(athletes.map((a) => a.id));
  const { rows, skipped } = parseLeaderboardText(text);
  const matched = rows.map((r) => {
    const o = overrides[r.name];
    const crownAthleteId = o === null ? null : typeof o === "string" && validIds.has(o) ? o : matchAthlete(r.name, athletes);
    return { ...r, crownAthleteId, crownName: athletes.find((a) => a.id === crownAthleteId)?.name ?? null };
  });

  if (body?.save !== true) {
    return Response.json({ week, rows: matched, skipped: skipped.slice(0, 50), athletes: athletes.map((a) => ({ id: a.id, name: a.name })) });
  }
  if (matched.length === 0) return Response.json({ error: "Tidak ada baris leaderboard yang terbaca." }, { status: 400 });
  const FieldValue = await getFieldValue();
  const ref = db.collection(COL.manual).doc(weeklyDocId(cfg.clubId, week));
  const prev = await ref.get();
  await ref.set({
    clubId: cfg.clubId,
    weekStart: week,
    weekEnd: addDays(week, 6),
    rows: matched.map(({ crownName: _n, ...r }) => r),
    rawText: text,
    revision: (prev.data()?.revision ?? 0) + 1,
    updatedBy: { uid: admin.uid, name: admin.name },
    updatedAt: FieldValue.serverTimestamp(),
    ...(prev.exists ? {} : { createdAt: FieldValue.serverTimestamp() }),
  });
  // keep the previous paste as history instead of losing it
  if (prev.exists) await ref.collection("revisions").doc(String(prev.data()?.revision ?? 0)).set(prev.data()!);
  const count = await writeWeek(db, cfg, week);
  return Response.json({ ok: true, week, saved: matched.length, entries: count });
}
