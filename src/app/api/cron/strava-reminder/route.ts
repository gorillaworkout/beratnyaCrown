import { NextResponse } from "next/server";
import { bearerMatches } from "@/lib/cron-auth";
import { reminderStatus } from "@/lib/strava-week";
import { SEASON_START_WEEK } from "@/lib/strava-season";
import { existingWeekKeys, getDb } from "@/lib/strava-store";
import { DEFAULT_APP_URL, stravaReminderText } from "@/lib/strava-reminder";
import { sendTelegramMessage, type TelegramResult } from "@/lib/telegram";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * Same auth as kas-sync: Authorization: Bearer $CRON_SECRET. Runs Mon/Tue 09:00 WIB (vercel.json).
 * Reads Firestore only (no writes). If last week's snapshot is missing, the bot posts to the admin
 * Telegram group (TELEGRAM_BOT_TOKEN + TELEGRAM_ADMIN_CHAT_ID); without those env vars it only logs.
 * Admins also see the banner on /dashboard/lari.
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

  let status: ReturnType<typeof reminderStatus>;
  try {
    status = reminderStatus(new Date(), await existingWeekKeys(await getDb()), undefined, SEASON_START_WEEK);
  } catch {
    console.error("Strava reminder: check failed.");
    return NextResponse.json({ error: "Check failed" }, { status: 500 });
  }
  if (!status.remind) return NextResponse.json({ ok: true, ...status, telegram: null });

  console.warn(`Strava reminder: leaderboard ${status.week} belum disimpan.`);
  const telegram: TelegramResult = await sendTelegramMessage({
    text: stravaReminderText(status, process.env.NEXT_PUBLIC_BASE_URL || DEFAULT_APP_URL),
  });
  if (telegram.status === "skipped") console.warn(`Strava reminder: Telegram skipped (${telegram.reason}).`);
  if (telegram.status === "failed") {
    console.error(`Strava reminder: Telegram failed (${telegram.error}).`);
    // non-2xx so the failed run is visible in Vercel's cron logs
    return NextResponse.json({ ok: false, ...status, telegram }, { status: 502 });
  }
  return NextResponse.json({ ok: true, ...status, telegram });
}
