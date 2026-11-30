import { OWNER_EMAIL } from "@/lib/access";
import { isStravaEditor } from "@/lib/strava-editor";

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

/**
 * Read access: any logged-in user with a crown-athletes profile, or the owner
 * (mirrors hasProfile() || isAdmin() in firestore.rules). isEditor = STRAVA_EDITOR_EMAILS allowlist.
 */
export async function requireMember(request: Request): Promise<Member | Response> {
  const decoded = await verify(request);
  if (!decoded) return Response.json({ error: "Silakan login kembali." }, { status: 401 });
  const { adminDb } = await import("@/lib/firebase-admin");
  const snap = await adminDb.collection("crown-athletes").doc(decoded.uid).get();
  if (!snap.exists && decoded.email !== OWNER_EMAIL) return Response.json({ error: "Akun belum terdaftar sebagai anggota Crown." }, { status: 403 });
  return {
    uid: decoded.uid,
    name: String(snap.data()?.name || decoded.name || decoded.email || "Anggota"),
    isEditor: isStravaEditor(decoded, process.env.STRAVA_EDITOR_EMAILS),
  };
}

/** Write access to running data: only emails in STRAVA_EDITOR_EMAILS (verified). Unset env = nobody. */
export async function requireStravaEditor(request: Request): Promise<Member | Response> {
  const decoded = await verify(request);
  if (!decoded) return Response.json({ error: "Silakan login kembali." }, { status: 401 });
  if (!isStravaEditor(decoded, process.env.STRAVA_EDITOR_EMAILS)) {
    return Response.json({ error: "Hanya editor Catatan Lari yang boleh menempel atau mengubah data." }, { status: 403 });
  }
  const { adminDb } = await import("@/lib/firebase-admin");
  const snap = await adminDb.collection("crown-athletes").doc(decoded.uid).get();
  return { uid: decoded.uid, name: String(snap.data()?.name || decoded.name || decoded.email || "Editor"), isEditor: true };
}
