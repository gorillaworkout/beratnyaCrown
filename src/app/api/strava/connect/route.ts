import { authorizeUrl, signState, stravaConfig } from "@/lib/strava";
import { requireMember } from "@/lib/strava-auth";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** POST { consent: boolean } with Firebase ID token -> { url } to Strava's OAuth page. */
export async function POST(request: Request) {
  const cfg = stravaConfig();
  if (!cfg) return Response.json({ error: "Strava belum dikonfigurasi (STRAVA_CLIENT_ID/SECRET)." }, { status: 503 });
  const member = await requireMember(request);
  if (member instanceof Response) return member;
  const body = await request.json().catch(() => ({}));
  const consent = body?.consent === true;
  const state = signState({ uid: member.uid, consent, exp: Date.now() + 10 * 60_000 }, cfg.clientSecret);
  const base = (process.env.STRAVA_REDIRECT_BASE?.trim() || new URL(request.url).origin).replace(/\/$/, "");
  const redirectUri = `${base}/api/strava/callback`;
  return Response.json({ url: authorizeUrl(cfg, redirectUri, state) });
}
