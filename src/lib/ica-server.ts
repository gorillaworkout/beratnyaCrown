import { FieldValue } from "firebase-admin/firestore";
import type { DecodedIdToken } from "firebase-admin/auth";
import { adminAuth, adminDb } from "@/lib/firebase-admin";
import { OWNER_EMAIL } from "@/lib/access";
import { ICA_ATTEMPT_LIMIT, ICA_ATTEMPT_WINDOW_MS, parseIcaProfile, type IcaProfile } from "@/lib/ica";

// Identitas disimpan terpisah dari crown-athletes karena berisi tanggal lahir,
// sedangkan crown-athletes bisa dibaca semua anggota.
export const identityRef = (uid: string) => adminDb.collection("crown-ica-identities").doc(uid);
/** Penanda satu nomor ID untuk satu akun: { uid }. */
export const codeRef = (memberCode: string) => adminDb.collection("crown-ica-codes").doc(memberCode);
export const athleteRef = (uid: string) => adminDb.collection("crown-athletes").doc(uid);

export class IcaError extends Error {
  constructor(public status: number, message: string, public code = "") {
    super(message);
  }
}

export async function requireUser(request: Request): Promise<DecodedIdToken> {
  const match = (request.headers.get("authorization") ?? "").match(/^Bearer (.+)$/);
  if (!match) throw new IcaError(401, "Silakan login kembali.");
  try {
    return await adminAuth.verifyIdToken(match[1], true);
  } catch {
    throw new IcaError(401, "Silakan login kembali.");
  }
}

export const isOwner = (user: DecodedIdToken) => user.email === OWNER_EMAIL;

/**
 * Cari satu nomor ID di ICA. Project ICA HANYA DIBACA: satu GET dengan kunci publik (anon),
 * jangan pernah menambah method lain atau service role key di sini.
 */
export async function findIcaProfile(memberCode: string): Promise<IcaProfile | null> {
  const url = process.env.ICA_SUPABASE_URL;
  const key = process.env.ICA_SUPABASE_ANON_KEY;
  const unavailable = new IcaError(503, "Data ICA sedang tidak bisa dibuka. Coba lagi beberapa menit.");
  if (!url || !key) {
    console.error("ICA_SUPABASE_URL / ICA_SUPABASE_ANON_KEY belum diisi.");
    throw unavailable;
  }
  const query = new URLSearchParams({ select: "id,display_name,member_code,birth_date", member_code: `eq.${memberCode}`, limit: "2" });
  let rows: unknown;
  try {
    const response = await fetch(`${url}/rest/v1/profiles?${query}`, {
      method: "GET",
      headers: { apikey: key, Authorization: `Bearer ${key}` },
      cache: "no-store",
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    rows = await response.json();
  } catch (error) {
    console.error("ICA lookup failed", error);
    throw unavailable;
  }
  if (!Array.isArray(rows) || rows.length === 0) return null;
  if (rows.length > 1) throw new IcaError(409, "Nomor ID ini tercatat ganda di ICA. Hubungi admin Crown.");
  return parseIcaProfile(rows[0]);
}

export async function countAttempt(uid: string): Promise<void> {
  const ref = adminDb.collection("crown-ratelimits").doc(`ica-${uid}`);
  const allowed = await adminDb.runTransaction(async (tx) => {
    const data = (await tx.get(ref)).data();
    const now = Date.now();
    const fresh = !data || now >= Number(data.resetAt);
    const count = fresh ? 1 : Number(data.count) + 1;
    if (count > ICA_ATTEMPT_LIMIT) return false;
    tx.set(ref, { count, resetAt: fresh ? now + ICA_ATTEMPT_WINDOW_MS : data.resetAt });
    return true;
  });
  if (!allowed) throw new IcaError(429, "Terlalu banyak percobaan. Coba lagi 15 menit lagi.");
}

/** Buka akses. Data atlet yang sudah ada hanya ditambah penanda; nama, kas, dan lainnya tidak disentuh. */
export function unlockAthlete(
  tx: FirebaseFirestore.Transaction,
  athlete: FirebaseFirestore.DocumentSnapshot,
  fallback: { email: string; name: string; photoURL?: string },
) {
  if (athlete.exists) tx.update(athlete.ref, { icaVerified: true });
  else {
    tx.create(athlete.ref, {
      email: fallback.email,
      name: fallback.name,
      photoURL: fallback.photoURL ?? "",
      role: "athlete",
      createdAt: new Date().toISOString(),
      targetWeight: 0,
      icaVerified: true,
    });
  }
}

export const historyEntry = (action: string, by: string, memberCode = "") =>
  FieldValue.arrayUnion({ action, by, memberCode, at: new Date().toISOString() });

export function icaErrorResponse(error: unknown): Response {
  if (error instanceof IcaError) return Response.json({ error: error.message, code: error.code }, { status: error.status });
  console.error("ICA verification failed", error);
  return Response.json({ error: "Gagal memproses. Coba lagi." }, { status: 500 });
}
