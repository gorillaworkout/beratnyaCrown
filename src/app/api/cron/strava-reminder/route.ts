import { NextResponse } from "next/server";
import { bearerMatches } from "@/lib/cron-auth";
import { reminderStatus } from "@/lib/strava-week";
import { SEASON_START_WEEK } from "@/lib/strava-season";
import { existingWeekKeys, getDb } from "@/lib/strava-store";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * Check only (no Strava calls, no writes). Same auth as kas-sync: Authorization: Bearer $CRON_SECRET.
 * Run Mon/Tue WIB: if last week's snapshot is missing, log a warning (the app has no notification
 * channel yet; the /dashboard/lari page shows the same status to editors).
 */
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) {
    console.error("Strava reminder: CRON_SECRET is not set.");
    return NextResponse.json({ error: "CRON_SECRET is not set." }, { status: 500 });
  }
  if (!bearerMatches(request.headers.get("authorization"), secret)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    const status = reminderStatus(new Date(), await existingWeekKeys(await getDb()), undefined, SEASON_START_WEEK);
    if (status.remind) {
      console.warn(`Strava reminder: leaderboard ${status.week} belum disimpan. Editor: tempel tab "Last Week" di /dashboard/lari sebelum reset Minggu 23:59 WIB.`);
    }
    return NextResponse.json({ ok: true, ...status });
  } catch {
    console.error("Strava reminder: check failed.");
    return NextResponse.json({ error: "Check failed" }, { status: 500 });
  }
}
