import { OWNER_EMAIL } from "@/lib/access";
import { secretMatches } from "@/lib/cron-auth";

export type Member = { uid: string; name: string; isEditor: boolean };

async function verify(request: Request) {
  const match = (request.headers.get("authorization") ?? "").match(/^Bearer (.+)$/);
  if (!match) return null;
  const { adminAuth } = await import("@/lib/firebase-admin");
  try {
    return await adminAuth.verifyIdToken(match[1], true);
  } catch {
    return null;
  }
}

/** Same rule as requireAdmin in server-auth and isAdmin() in firestore.rules: the owner, or an ICA-verified "admin". */
const isAdmin = (email: string | undefined, data: { role?: unknown; icaVerified?: unknown } | undefined) =>
  email === OWNER_EMAIL || (data?.role === "admin" && data.icaVerified === true);

/**
 * Read access: any logged-in user with an ICA-verified crown-athletes profile, or the owner
 * (mirrors hasProfile() || isAdmin() in firestore.rules). isEditor = admin.
 */
export async function requireMember(request: Request): Promise<Member | Response> {
  const decoded = await verify(request);
  if (!decoded) return Response.json({ error: "Silakan login kembali." }, { status: 401 });
  const { adminDb } = await import("@/lib/firebase-admin");
  const snap = await adminDb.collection("crown-athletes").doc(decoded.uid).get();
  if (snap.data()?.icaVerified !== true && decoded.email !== OWNER_EMAIL) return Response.json({ error: "Isi nomor ID ICA dulu untuk membuka data Crown." }, { status: 403 });
  return {
    uid: decoded.uid,
    name: String(snap.data()?.name || decoded.name || decoded.email || "Anggota"),
    isEditor: isAdmin(decoded.email, snap.data()),
  };
}

/** Write access to running data: admins only. */
export async function requireStravaEditor(request: Request): Promise<Member | Response> {
  const decoded = await verify(request);
  if (!decoded) return Response.json({ error: "Silakan login kembali." }, { status: 401 });
  const { adminDb } = await import("@/lib/firebase-admin");
  const snap = await adminDb.collection("crown-athletes").doc(decoded.uid).get();
  if (!isAdmin(decoded.email, snap.data())) {
    return Response.json({ error: "Hanya admin yang boleh menempel atau mengubah data lari." }, { status: 403 });
  }
  return { uid: decoded.uid, name: String(snap.data()?.name || decoded.name || decoded.email || "Editor"), isEditor: true };
}

/** Header for the scheduled Claude job that saves Strava's "Last Week" leaderboard (no Firebase login). */
export const INGEST_HEADER = "x-strava-ingest-key";
export const INGEST_EDITOR = { uid: "claude-ingest", name: "Claude (otomatis)" };

/**
 * Admin (Firebase ID token) or the ingest key (STRAVA_INGEST_KEY, 32+ chars, Vercel env).
 * ingest = true means the machine caller: it may preview and add a missing week, never overwrite one.
 */
export async function requireStravaWriter(request: Request): Promise<(Member & { ingest: boolean }) | Response> {
  if (request.headers.has(INGEST_HEADER)) {
    if (!secretMatches(request.headers.get(INGEST_HEADER), process.env.STRAVA_INGEST_KEY)) {
      return Response.json({ error: "Kunci ingest tidak valid." }, { status: 401 });
    }
    return { ...INGEST_EDITOR, isEditor: true, ingest: true };
  }
  const admin = await requireStravaEditor(request);
  return admin instanceof Response ? admin : { ...admin, ingest: false };
}
