import { addDays, isValidWeekStart, stravaConfig, weekStartOf, DEFAULT_CLUB_ID, DEFAULT_CLUB_TIMEZONE } from "@/lib/strava";
import { requireMember } from "@/lib/strava-auth";
import { COL, computeWeek, getDb, weeklyDocId } from "@/lib/strava-store";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** GET ?week=YYYY-MM-DD (a Monday) -> merged leaderboard for members. Works with manual data even before Strava is configured. */
export async function GET(request: Request) {
  const member = await requireMember(request);
  if (member instanceof Response) return member;
  const cfg = stravaConfig() ?? { clientId: "", clientSecret: "", verifyToken: "", apiBase: "", clubId: process.env.STRAVA_CLUB_ID || DEFAULT_CLUB_ID, timezone: process.env.STRAVA_CLUB_TIMEZONE || DEFAULT_CLUB_TIMEZONE };
  const param = new URL(request.url).searchParams.get("week");
  const week = isValidWeekStart(param) ? param : weekStartOf(new Date(), cfg.timezone);
  const db = await getDb();
  const [{ entries, manualSavedAt, connectedCount }, archived] = await Promise.all([
    computeWeek(db, cfg, week),
    db.collection(COL.weekly).doc(weeklyDocId(cfg.clubId, week)).get(),
  ]);
  return Response.json({
    week,
    weekEnd: addDays(week, 6),
    timezone: cfg.timezone,
    clubId: cfg.clubId,
    stravaConfigured: Boolean(stravaConfig()),
    entries,
    connectedCount,
    manualSavedAt,
    finalizedAt: archived.data()?.finalizedAt?.toDate?.()?.toISOString?.() ?? null,
  });
}
