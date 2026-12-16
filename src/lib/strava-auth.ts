import { OWNER_EMAIL } from "@/lib/access";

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
