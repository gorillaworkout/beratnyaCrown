import { NextResponse } from "next/server";
import { parseWebhookEvent, stravaConfig, verifySubscription, webhookEventId } from "@/lib/strava";
import { COL, getDb, getFieldValue, processEvent, writeWeek } from "@/lib/strava-store";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Strava subscription validation: echo hub.challenge when hub.verify_token matches STRAVA_WEBHOOK_VERIFY_TOKEN. */
export async function GET(request: Request) {
  const cfg = stravaConfig();
  const challenge = verifySubscription(new URL(request.url).searchParams, cfg?.verifyToken ?? "");
  if (!challenge) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  return NextResponse.json({ "hub.challenge": challenge });
}

/**
 * Strava requires a 200 within 2 seconds. We queue the event in Firestore first, then try to
 * process it inside a short time budget. Anything unfinished stays `pending` and the daily
 * /api/cron/strava-sync run picks it up (it also does a full resync, so nothing is lost).
 */
export async function POST(request: Request) {
  const cfg = stravaConfig();
  const event = parseWebhookEvent(await request.json().catch(() => null));
  if (!cfg || !event) return NextResponse.json({ ok: true, ignored: true });
  try {
    const db = await getDb();
    const FieldValue = await getFieldValue();
    const ref = db.collection(COL.events).doc(webhookEventId(event));
    await ref.set({ ...event, status: "pending", receivedAt: FieldValue.serverTimestamp() }, { merge: true });
    const work = (async () => {
      const week = await processEvent(db, cfg, event);
      if (week) await writeWeek(db, cfg, week);
      await ref.update({ status: "done", processedAt: FieldValue.serverTimestamp() });
    })().catch(async (e) => {
      await ref.update({ status: "pending", lastError: e instanceof Error ? e.message.slice(0, 200) : "unknown" }).catch(() => null);
    });
    await Promise.race([work, new Promise((r) => setTimeout(r, 1200))]);
  } catch {
    console.error("Strava webhook: failed to queue event.");
  }
  return NextResponse.json({ ok: true });
}
