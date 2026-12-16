import { FieldValue } from "firebase-admin/firestore";
import { adminAuth, adminDb } from "@/lib/firebase-admin";
import { OWNER_EMAIL } from "@/lib/access";
import type { IcaRow, IcaStatus } from "@/lib/ica";
import { IcaError, athleteRef, codeRef, historyEntry, icaErrorResponse, identityRef, unlockAthlete } from "@/lib/ica-server";
import { requireAdminOrResponse } from "@/lib/server-auth";

export const dynamic = "force-dynamic";
const forbidden = "Hanya admin yang boleh melihat data ID ICA.";

export async function GET(request: Request) {
  const admin = await requireAdminOrResponse(request, { forbidden });
  if (admin instanceof Response) return admin;
  try {
    const [athletes, identities, disputes] = await Promise.all([
      adminDb.collection("crown-athletes").get(),
      adminDb.collection("crown-ica-identities").get(),
      adminDb.collection("crown-ica-disputes").where("open", "==", true).get(),
    ]);
    const athleteById = new Map(athletes.docs.map((d) => [d.id, d.data()]));
    const identityById = new Map(identities.docs.map((d) => [d.id, d.data()]));
    const rows: IcaRow[] = [...new Set([...athleteById.keys(), ...identityById.keys()])].map((uid) => {
      const a = athleteById.get(uid);
      const i = identityById.get(uid);
      const verified = a?.icaVerified === true;
      const status: IcaStatus = verified ? "verified" : i?.status === "verified" ? "none" : i?.status ?? "none";
      return {
        uid,
        email: i?.email || a?.email || "",
        gmailName: i?.gmailName ?? "",
        crownName: a?.name ?? "",
        status,
        source: i?.source ?? "",
        icaName: i?.icaName ?? "",
        memberCode: i?.memberCode ?? "",
        birthDate: i?.birthDate ?? "",
        claimedName: i?.claimedName ?? "",
        disputedBy: disputes.docs.filter((d) => d.data().holderUid === uid).map((d) => String(d.data().reporterEmail)),
      };
    });
    return Response.json({ rows });
  } catch (error) {
    return icaErrorResponse(error);
  }
}

/** { uid, action: "approve" | "revoke" | "dismiss" }. Tidak ada data yang dihapus: revoke hanya menutup akses. */
export async function POST(request: Request) {
  const admin = await requireAdminOrResponse(request, { forbidden: "Hanya admin yang boleh mengubah akses anggota." });
  if (admin instanceof Response) return admin;
  try {
    const body = (await request.json().catch(() => null)) ?? {};
    const { uid, action } = body;
    if (typeof uid !== "string" || !uid || uid.includes("/") || !["approve", "revoke", "dismiss"].includes(action)) {
      throw new IcaError(400, "Permintaan tidak valid.");
    }
    if (action === "revoke") {
      if (uid === admin.uid) throw new IcaError(400, "Kamu tidak bisa mencabut aksesmu sendiri.");
      const target = await adminAuth.getUser(uid).catch(() => null);
      if (target?.email === OWNER_EMAIL) throw new IcaError(400, "Akun owner tidak bisa dicabut.");
    }
    await adminDb.runTransaction(async (tx) => {
      const [athlete, identity] = await tx.getAll(athleteRef(uid), identityRef(uid));
      const current = identity.data();
      const disputes = await tx.get(adminDb.collection("crown-ica-disputes").where("holderUid", "==", uid));
      const base = { updatedAt: FieldValue.serverTimestamp() };

      if (action === "approve") {
        if (current?.status !== "pending") throw new IcaError(409, "Akun ini tidak sedang menunggu persetujuan.");
        unlockAthlete(tx, athlete, { email: current.email ?? "", name: current.claimedName, photoURL: current.photoURL });
        tx.update(identityRef(uid), { ...base, status: "verified", history: historyEntry("approve", admin.email) });
        return;
      }
      if (action === "revoke") {
        if (!athlete.exists && !identity.exists) throw new IcaError(404, "Akun tidak ditemukan.");
        const holder = current?.memberCode ? await tx.get(codeRef(current.memberCode)) : null;
        if (athlete.exists) tx.update(athleteRef(uid), { icaVerified: false });
        // Nomornya dilepas supaya pemilik aslinya bisa memakainya, dan akun ini tidak bisa mengambilnya lagi.
        if (holder?.data()?.uid === uid) tx.update(holder.ref, { uid: null, updatedAt: FieldValue.serverTimestamp() });
        tx.set(
          identityRef(uid),
          {
            ...base,
            uid,
            status: "revoked",
            ...(current?.memberCode && current.source === "ica" ? { blockedCodes: FieldValue.arrayUnion(current.memberCode) } : {}),
            history: historyEntry("revoke", admin.email, current?.memberCode ?? ""),
          },
          { merge: true },
        );
      }
      for (const d of disputes.docs) tx.update(d.ref, { open: false, resolvedBy: admin.email, resolution: action });
    });
    return Response.json({ ok: true });
  } catch (error) {
    return icaErrorResponse(error);
  }
}
