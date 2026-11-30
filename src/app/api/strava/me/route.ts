import { revokeToken, stravaConfig, weekStartOf, addDays } from "@/lib/strava";
import { requireMember } from "@/lib/strava-auth";
import { COL, getDb, getFieldValue, realFetch, writeWeek, type ConnectionDoc } from "@/lib/strava-store";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

async function myConnection(uid: string) {
  const db = await getDb();
  const snap = await db.collection(COL.connections).where("crownAthleteId", "==", uid).where("revoked", "==", false).limit(1).get();
  return { db, doc: snap.docs[0] ?? null };
}

/** GET: my Strava connection status (never returns tokens). */
export async function GET(request: Request) {
  const member = await requireMember(request);
  if (member instanceof Response) return member;
  const { doc } = await myConnection(member.uid);
  const c = doc?.data() as ConnectionDoc | undefined;
  return Response.json({
    configured: Boolean(stravaConfig()),
    isAdmin: member.isAdmin,
    connection: c ? { stravaAthleteId: c.stravaAthleteId, displayName: c.displayName, shareConsent: c.shareConsent === true, scope: c.scope } : null,
  });
}

/** PATCH { shareConsent: boolean } toggles consent; { disconnect: true } revokes at Strava and forgets tokens. */
export async function PATCH(request: Request) {
  const member = await requireMember(request);
  if (member instanceof Response) return member;
  const body = await request.json().catch(() => ({}));
  const { db, doc } = await myConnection(member.uid);
  if (!doc) return Response.json({ error: "Belum terhubung ke Strava." }, { status: 404 });
  const FieldValue = await getFieldValue();
  const c = doc.data() as ConnectionDoc;
  if (body?.disconnect === true) {
    const cfg = stravaConfig();
    if (cfg && c.refreshToken) await revokeToken(cfg, c.refreshToken, realFetch).catch(() => false);
    await doc.ref.set({ revoked: true, accessToken: "", refreshToken: "", shareConsent: false, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
  } else if (typeof body?.shareConsent === "boolean") {
    await doc.ref.update({ shareConsent: body.shareConsent, consentAt: body.shareConsent ? FieldValue.serverTimestamp() : null, updatedAt: FieldValue.serverTimestamp() });
  } else {
    return Response.json({ error: "Tidak ada perubahan." }, { status: 400 });
  }
  const cfg = stravaConfig();
  if (cfg) {
    const current = weekStartOf(new Date(), cfg.timezone);
    for (const w of [addDays(current, -7), current]) await writeWeek(db, cfg, w).catch(() => null);
  }
  return Response.json({ ok: true });
}
