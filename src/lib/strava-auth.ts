const OWNER_EMAIL = "darmawanbayu1@gmail.com";

export type Member = { uid: string; name: string; isAdmin: boolean };

/** Any logged-in user with a crown-athletes profile (or the owner). Mirrors hasProfile() in firestore.rules. */
export async function requireMember(request: Request): Promise<Member | Response> {
  const match = (request.headers.get("authorization") ?? "").match(/^Bearer (.+)$/);
  if (!match) return Response.json({ error: "Silakan login kembali." }, { status: 401 });
  const { adminAuth, adminDb } = await import("@/lib/firebase-admin");
  let decoded;
  try {
    decoded = await adminAuth.verifyIdToken(match[1], true);
  } catch {
    return Response.json({ error: "Silakan login kembali." }, { status: 401 });
  }
  const snap = await adminDb.collection("crown-athletes").doc(decoded.uid).get();
  const isOwner = decoded.email === OWNER_EMAIL;
  if (!snap.exists && !isOwner) return Response.json({ error: "Akun belum terdaftar sebagai anggota Crown." }, { status: 403 });
  return {
    uid: decoded.uid,
    name: String(snap.data()?.name || decoded.name || decoded.email || "Anggota"),
    isAdmin: isOwner || snap.data()?.role === "admin",
  };
}
