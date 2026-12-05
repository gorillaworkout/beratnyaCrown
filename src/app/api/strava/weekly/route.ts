import { isValidWeekKey, lastWeekKey, reminderStatus, weekKeyOf, zonedDate } from "@/lib/strava-week";
import { daysUntil, SEASON_START_WEEK, seasonEnd, seasonSummary, type SeasonWeek } from "@/lib/strava-season";
import { requireMember } from "@/lib/strava-auth";
import { getDb, WEEKLY } from "@/lib/strava-store";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const iso = (v: unknown) => (v && typeof (v as { toDate?: unknown }).toDate === "function" ? (v as { toDate: () => Date }).toDate().toISOString() : null);

/**
 * Members/admins (crown-athletes profile, like hasProfile() in firestore.rules).
 * GET            -> list of archived weeks + reminder status for last week
 * GET ?week=KEY  -> one week (entries); rawText only for editors
 * GET ?view=season -> cumulative leaderboard from SEASON_START_WEEK to the next Kejurnas (crown-events)
 */
export async function GET(request: Request) {
  const member = await requireMember(request);
  if (member instanceof Response) return member;
  const db = await getDb();
  const params = new URL(request.url).searchParams;
  const week = params.get("week");

  if (params.get("view") === "season") {
    const [weeksSnap, eventsSnap] = await Promise.all([
      db.collection(WEEKLY).select("weekKey", "entries").get(),
      db.collection("crown-events").get(),
    ]);
    const end = seasonEnd(eventsSnap.docs.map((d) => d.data()));
    const weeks = weeksSnap.docs.map((s) => ({ weekKey: s.id, entries: (s.data().entries ?? []) as SeasonWeek["entries"] }));
    const summary = seasonSummary(weeks, { endWeek: end?.week ?? null, lastFinishedWeek: lastWeekKey() });
    const today = zonedDate(new Date());
    return Response.json({
      ...summary,
      currentWeek: weekKeyOf(new Date()),
      kejurnas: end ? { ...end, daysLeft: daysUntil(today, end.date) } : null,
    });
  }

  if (isValidWeekKey(week)) {
    const snap = await db.collection(WEEKLY).doc(week).get();
    if (!snap.exists) return Response.json({ weekKey: week, exists: false });
    const d = snap.data()!;
    return Response.json({
      exists: true,
      weekKey: d.weekKey, weekStart: d.weekStart, weekEnd: d.weekEnd, entries: d.entries ?? [], totals: d.totals,
      revision: d.revision, pastedBy: d.pastedBy?.name ?? null, pastedAt: iso(d.pastedAt), source: d.source,
      ...(member.isEditor ? { rawText: d.rawText } : {}),
    });
  }

  const snap = await db.collection(WEEKLY).select("weekKey", "weekStart", "weekEnd", "totals", "revision", "pastedAt", "pastedBy").get();
  const weeks = snap.docs
    .map((s) => {
      const d = s.data();
      return { weekKey: s.id, weekStart: d.weekStart, weekEnd: d.weekEnd, totals: d.totals, revision: d.revision, pastedAt: iso(d.pastedAt), pastedBy: d.pastedBy?.name ?? null };
    })
    .sort((a, b) => b.weekKey.localeCompare(a.weekKey));
  const status = reminderStatus(new Date(), new Set(weeks.map((w) => w.weekKey)), undefined, SEASON_START_WEEK);
  return Response.json({ weeks, lastWeek: lastWeekKey(), status, isEditor: member.isEditor });
}
