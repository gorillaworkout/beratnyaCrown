import { NextResponse } from "next/server";
import { bearerMatches } from "@/lib/cron-auth";
import { addDays, parseWebhookEvent, stravaConfig, weekStartOf, zonedDate } from "@/lib/strava";
import { COL, getDb, getFieldValue, processEvent, syncWeeks, writeWeek } from "@/lib/strava-store";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 300;

/**
 * Daily safety net (vercel.json: 55 16 * * * = 23:55 WIB):
 * 1) retry pending webhook events, 2) refresh tokens + resync this week and last week for every
 *    connected runner via /athlete/activities, 3) rewrite the merged weekly archive for both weeks,
 *    marking the current week finalized when it runs on Sunday (club time) just before Strava's reset.
 */
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) {
    console.error("Strava sync: CRON_SECRET is not set.");
    return NextResponse.json({ error: "CRON_SECRET is not set." }, { status: 500 });
  }
  if (!bearerMatches(request.headers.get("authorization"), secret)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const cfg = stravaConfig();
  if (!cfg) return NextResponse.json({ ok: true, skipped: "Strava not configured" });

  try {
    const db = await getDb();
    const FieldValue = await getFieldValue();
    const now = new Date();
    const current = weekStartOf(now, cfg.timezone);
    const previous = addDays(current, -7);

    const pending = await db.collection(COL.events).where("status", "==", "pending").limit(200).get();
    let retried = 0;
    for (const d of pending.docs) {
      const event = parseWebhookEvent(d.data());
      if (!event) { await d.ref.update({ status: "invalid" }); continue; }
      try {
        await processEvent(db, cfg, event);
        await d.ref.update({ status: "done", processedAt: FieldValue.serverTimestamp() });
        retried++;
      } catch (e) {
        await d.ref.update({ lastError: e instanceof Error ? e.message.slice(0, 200) : "unknown" });
      }
    }

    const sync = await syncWeeks(db, cfg, [previous, current]);
    const isSunday = zonedDate(now, cfg.timezone) === addDays(current, 6);
    await writeWeek(db, cfg, previous, { finalize: true });
    await writeWeek(db, cfg, current, { finalize: isSunday });

    if (sync.errors.length) console.error("Strava sync errors:", sync.errors.join("; "));
    return NextResponse.json({ ok: true, weeks: [previous, current], finalizedCurrent: isSunday, retried, ...sync });
  } catch (e) {
    console.error("Strava sync failed:", e instanceof Error ? e.message : "unknown error");
    return NextResponse.json({ error: "Strava sync failed" }, { status: 500 });
  }
}

