import { NextResponse } from "next/server";
import { exchangeCode, hasActivityScope, stravaConfig, stravaShortName, verifyState, weekStartOf, addDays } from "@/lib/strava";
import { COL, getDb, getFieldValue, realFetch, syncWeeks, writeWeek } from "@/lib/strava-store";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

function back(request: Request, status: string) {
  return NextResponse.redirect(new URL(`/dashboard/lari?strava=${status}`, request.url));
}

export async function GET(request: Request) {
  const cfg = stravaConfig();
  if (!cfg) return back(request, "not_configured");
  const params = new URL(request.url).searchParams;
  if (params.get("error")) return back(request, "denied");
  const state = verifyState(params.get("state"), cfg.clientSecret);
  const code = params.get("code");
  if (!state || !code) return back(request, "invalid");
  if (!hasActivityScope(params.get("scope"))) return back(request, "scope");

  try {
    const { tokens, athlete, scope } = await exchangeCode(cfg, code, realFetch);
    const db = await getDb();
    const FieldValue = await getFieldValue();
    const crown = await db.collection("crown-athletes").doc(state.uid).get();
    const stravaAthleteId = String(athlete.id);
    // One Strava account per crown athlete: if this crown athlete connected another Strava account before, revoke it here.
    const prior = await db.collection(COL.connections).where("crownAthleteId", "==", state.uid).get();
    for (const d of prior.docs) if (d.id !== stravaAthleteId) await d.ref.set({ revoked: true, accessToken: "", refreshToken: "" }, { merge: true });
    await db.collection(COL.connections).doc(stravaAthleteId).set(
      {
        stravaAthleteId,
        crownAthleteId: state.uid,
        crownName: String(crown.data()?.name ?? ""),
        displayName: stravaShortName(athlete.firstname, athlete.lastname),
        scope: scope ?? params.get("scope") ?? "",
        ...tokens,
        shareConsent: state.consent,
        consentAt: state.consent ? FieldValue.serverTimestamp() : null,
        revoked: false,
        connectedAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true },
    );
    // Backfill this week + last week right away (best effort; the cron repeats it daily).
    const current = weekStartOf(new Date(), cfg.timezone);
    const weeks = [addDays(current, -7), current];
    await syncWeeks(db, cfg, weeks).catch(() => null);
    for (const w of weeks) await writeWeek(db, cfg, w).catch(() => null);
    return back(request, "connected");
  } catch (e) {
    console.error("Strava callback failed:", e instanceof Error ? e.message : "unknown error");
    return back(request, "error");
  }
}
