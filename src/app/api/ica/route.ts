import { FieldValue } from "firebase-admin/firestore";
import { adminDb } from "@/lib/firebase-admin";
import { maskName, normalizeMemberCode, type IcaProfile } from "@/lib/ica";
import {
  IcaError, athleteRef, codeRef, countAttempt, findIcaProfile, historyEntry, icaErrorResponse, identityRef, isOwner, requireUser, unlockAthlete,
} from "@/lib/ica-server";

export const dynamic = "force-dynamic";

const TAKEN = () => new IcaError(409, "Nomor ID ini sudah dipakai akun lain.", "taken");

/** Status akun sendiri: sudah terverifikasi, menunggu admin, atau belum. */
export async function GET(request: Request) {
  try {
    const user = await requireUser(request);
    const [athlete, identity] = await adminDb.getAll(athleteRef(user.uid), identityRef(user.uid));
    const verified = isOwner(user) || athlete.data()?.icaVerified === true;
    return Response.json({
      verified,
      status: verified ? "verified" : identity.data()?.status ?? "none",
      role: athlete.data()?.role ?? "athlete",
    });
  } catch (error) {
    return icaErrorResponse(error);
  }
}

/**
 * { action: "lookup" | "claim" | "report", memberCode } atau { action: "manual", name }.
 * lookup hanya mengembalikan nama yang disamarkan; tanggal lahir tidak pernah dikirim ke browser user.
 */
export async function POST(request: Request) {
  try {
    const user = await requireUser(request);
    const body = (await request.json().catch(() => null)) ?? {};
    const email = user.email ?? "";

    if (body.action === "manual") {
      const name = typeof body.name === "string" ? body.name.trim().slice(0, 100) : "";
      if (name.length < 3) throw new IcaError(400, "Isi nama lengkap kamu.");
      await adminDb.runTransaction(async (tx) => {
        const athlete = await tx.get(athleteRef(user.uid));
        if (athlete.data()?.icaVerified === true) throw new IcaError(409, "Akun ini sudah terverifikasi.");
        tx.set(
          identityRef(user.uid),
          { uid: user.uid, email, gmailName: user.name ?? "", photoURL: user.picture ?? "", status: "pending", source: "manual", claimedName: name, updatedAt: FieldValue.serverTimestamp(), history: historyEntry("manual", email) },
          { merge: true },
        );
      });
      return Response.json({ status: "pending" });
    }

    if (!["lookup", "claim", "report"].includes(body.action)) throw new IcaError(400, "Permintaan tidak dikenal.");
    const memberCode = normalizeMemberCode(body.memberCode);
    if (!memberCode) throw new IcaError(400, "Nomor ID tidak valid. Salin persis seperti di ID card ICA.");
    await countAttempt(user.uid);
    const profile = await findIcaProfile(memberCode);
    if (!profile) throw new IcaError(404, "Nomor ID tidak ditemukan di ICA. Cek lagi angkanya.", "not_found");

    if (body.action === "report") {
      await adminDb.runTransaction(async (tx) => {
        const code = await tx.get(codeRef(memberCode));
        if (!code.data()?.uid || code.data()?.uid === user.uid) throw new IcaError(409, "Nomor ID ini tidak sedang dipakai akun lain. Silakan coba masukkan lagi.");
        tx.set(
          adminDb.collection("crown-ica-disputes").doc(`${memberCode}_${user.uid}`),
          { memberCode, holderUid: code.data()?.uid, reporterUid: user.uid, reporterEmail: email, open: true, reportedAt: FieldValue.serverTimestamp() },
        );
      });
      return Response.json({ reported: true });
    }

    if (body.action === "lookup") {
      const code = await codeRef(memberCode).get();
      if (code.data()?.uid && code.data()?.uid !== user.uid) throw TAKEN();
      return Response.json({ maskedName: maskName(profile.name) });
    }

    const role = await claim(user, profile);
    return Response.json({ status: "verified", role });
  } catch (error) {
    return icaErrorResponse(error);
  }
}

async function claim(user: Awaited<ReturnType<typeof requireUser>>, profile: IcaProfile): Promise<string> {
  const code = codeRef(profile.memberCode);
  return adminDb.runTransaction(async (tx) => {
    const [athlete, identity, holder] = await tx.getAll(athleteRef(user.uid), identityRef(user.uid), code);
    if (holder.data()?.uid && holder.data()?.uid !== user.uid) throw TAKEN();
    const current = identity.data();
    if (current?.blockedCodes?.includes(profile.memberCode)) {
      throw new IcaError(403, "Admin mencabut ID ini dari akunmu. Masukkan ID milikmu sendiri atau hubungi admin.");
    }
    if (athlete.data()?.icaVerified === true && current?.memberCode && current.memberCode !== profile.memberCode) {
      throw new IcaError(409, "Akun ini sudah terhubung ke ID lain.");
    }
    tx.set(code, { uid: user.uid, updatedAt: FieldValue.serverTimestamp() });
    tx.set(
      identityRef(user.uid),
      {
        uid: user.uid,
        email: user.email ?? "",
        gmailName: user.name ?? "",
        status: "verified",
        source: "ica",
        icaId: profile.icaId,
        icaName: profile.name,
        memberCode: profile.memberCode,
        birthDate: profile.birthDate,
        updatedAt: FieldValue.serverTimestamp(),
        history: historyEntry("claim", user.email ?? "", profile.memberCode),
      },
      { merge: true },
    );
    unlockAthlete(tx, athlete, { email: user.email ?? "", name: profile.name, photoURL: user.picture });
    return String(athlete.data()?.role ?? "athlete");
  });
}
