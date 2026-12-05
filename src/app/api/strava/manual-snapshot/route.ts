import { buildEntries, parseLeaderboardText, totals } from "@/lib/strava-manual";
import { isValidWeekKey, lastWeekKey, weekKeyOf, weekRange } from "@/lib/strava-week";
import { requireStravaEditor } from "@/lib/strava-auth";
import { getDb, loadAthleteRefs, saveWeek, WEEKLY } from "@/lib/strava-store";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const MAX_TEXT = 100_000;

/**
 * Editors only (STRAVA_EDITOR_EMAILS). POST { text, weekKey?, overrides?: { [name]: athleteId | null }, save?: boolean }
 * - without save: preview (parsed rows + name matching + whether the week already exists)
 * - save: true: store crown-strava-weekly/{weekKey} (default: last week, i.e. Strava's "Last Week" tab)
 */
export async function POST(request: Request) {
  // Enforced here (server-side), not only by hiding the form: STRAVA_EDITOR_EMAILS allowlist, fail closed.
  const admin = await requireStravaEditor(request);
  if (admin instanceof Response) return admin;
  const body = await request.json().catch(() => null);
  const text = typeof body?.text === "string" ? body.text : "";
  if (!text.trim()) return Response.json({ error: "Tempel teks leaderboard Strava dulu." }, { status: 400 });
  if (text.length > MAX_TEXT) return Response.json({ error: "Teks terlalu panjang." }, { status: 400 });
  const weekKey = isValidWeekKey(body?.weekKey) ? body.weekKey : lastWeekKey();
  if (weekKey > weekKeyOf(new Date())) return Response.json({ error: "Minggu ini belum dimulai." }, { status: 400 });
  const overrides = body?.overrides && typeof body.overrides === "object" ? (body.overrides as Record<string, unknown>) : {};

  const db = await getDb();
  const athletes = await loadAthleteRefs(db);
  const { rows, skipped } = parseLeaderboardText(text);
  const entries = buildEntries(rows, athletes, overrides);
  const sum = totals(entries);

  if (body?.save !== true) {
    const existing = await db.collection(WEEKLY).doc(weekKey).get();
    return Response.json({
      weekKey,
      ...weekRange(weekKey),
      entries,
      totals: sum,
      skipped: skipped.slice(0, 50),
      exists: existing.exists,
      existingRevision: existing.exists ? existing.data()?.revision ?? 1 : 0,
      athletes: athletes.map((a) => ({ id: a.id, name: a.name })).sort((a, b) => a.name.localeCompare(b.name)),
    });
  }
  if (entries.length === 0) return Response.json({ error: "Tidak ada baris leaderboard yang terbaca." }, { status: 400 });
  const { revision } = await saveWeek(db, { weekKey, entries, totals: sum, rawText: text, pastedBy: { uid: admin.uid, name: admin.name } });
  return Response.json({ ok: true, weekKey, revision, saved: entries.length });
}
