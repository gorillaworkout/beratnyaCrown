import { createHash } from "node:crypto";
import { FieldValue } from "firebase-admin/firestore";
import { adminDb } from "@/lib/firebase-admin";
import { listTrainingSessions, type StoredSchedule } from "@/lib/team-schedule";
import { sessionIncludes } from "@/lib/kas-city";
import { authErrorResponse, requireAdmin } from "@/lib/server-auth";
import { isValidRequestId } from "@/lib/savings-client";
import { kasOutstanding } from "@/lib/kas-payment";
import { canPayKas, settlePatch } from "@/lib/kas-settlement";

export async function POST(request: Request) {
  try {
    const admin = await requireAdmin(request);
    const body = await request.json().catch(() => null);
    const dates: string[] = Array.isArray(body?.dates)
      ? Array.from(new Set<string>((body.dates as unknown[]).filter((date): date is string => typeof date === "string")))
      : [];
    const today = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Jakarta" }).format(new Date());
    if (!isValidRequestId(body?.requestId) || typeof body?.athleteId !== "string" || !body.athleteId) {
      return Response.json({ error: "Data pembayaran tidak valid." }, { status: 400 });
    }
    if (dates.length < 1 || dates.length > 60 || dates.some((date) => !/^\d{4}-\d{2}-\d{2}$/.test(date))) {
      return Response.json({ error: "Pilih 1–60 tanggal (tunggakan atau latihan mendatang)." }, { status: 400 });
    }

    const normalizedDates = [...dates].sort();
    const fingerprint = createHash("sha256").update(JSON.stringify({ athleteId: body.athleteId, dates: normalizedDates })).digest("hex");
    const requestRef = adminDb.collection("crown-kas-bulk-requests").doc(body.requestId);
    const athleteRef = adminDb.collection("crown-athletes").doc(body.athleteId);
    const kasQuery = adminDb.collection("crown-kas-daily").where("athleteId", "==", body.athleteId);
    const scheduleQuery = adminDb.collection("crown-schedules");
    const eventQuery = adminDb.collection("crown-events");

    const created = await adminDb.runTransaction(async (transaction) => {
      // Semua lookup berada di transaction. Writer bersamaan mengulang callback,
      // sehingga satu athlete+date tidak bisa lolos dari uniqueness check.
      const [duplicate, athlete, kasRecords, schedules, events] = await Promise.all([
        transaction.get(requestRef),
        transaction.get(athleteRef),
        transaction.get(kasQuery),
        transaction.get(scheduleQuery),
        transaction.get(eventQuery),
      ]);
      if (duplicate.exists) {
        if (duplicate.data()?.fingerprint !== fingerprint) throw new Error("REQUEST_ID_CONFLICT");
        return false;
      }
      if (!athlete.exists || !canPayKas({ id: athlete.id, ...athlete.data() })) throw new Error("ATHLETE_INVALID");

      const recordsByDate = new Map<string, typeof kasRecords.docs>();
      kasRecords.docs.forEach((doc) => {
        const date = doc.data().date;
        recordsByDate.set(date, [...(recordsByDate.get(date) ?? []), doc]);
      });
      const owes = (date: string) => (recordsByDate.get(date) ?? []).some((doc) => kasOutstanding(doc.data()) > 0);

      // A row that still owes money is settled (arrears). Other dates from today on are prepaid and must be training
      // dates for the athlete; today counts, since kas-sync bills it only after midnight. Past dates must owe.
      const futureDates = normalizedDates.filter((date) => date >= today && !owes(date));
      const city = String(athlete.data()?.city ?? "").trim();
      if (futureDates.length > 0) {
        const stored = schedules.docs.map((doc) => ({ ...(doc.data() as Omit<StoredSchedule, "id">), id: doc.id }));
        const eventDates = new Set(events.docs.map((doc) => doc.data().date).filter((date): date is string => typeof date === "string"));
        const sessions = listTrainingSessions(stored, futureDates[0], futureDates[futureDates.length - 1], eventDates);
        // A prepaid date must be a session this athlete trains in: their city and, when the session names divisions, theirs.
        const who = { city, divisions: athlete.data()?.divisions, division: athlete.data()?.division };
        if (futureDates.some((date) => !sessions.some((session) => session.date === date && sessionIncludes(session, who)))) {
          throw new Error("INVALID_TRAINING_DATE");
        }
      }

      normalizedDates.forEach((date) => {
        const matches = recordsByDate.get(date) ?? [];
        if (matches.length > 1) throw new Error("DUPLICATE_KAS_RECORD");
        const existing = matches[0];
        const old = existing?.data();
        const patch = existing ? settlePatch(old ?? {}, "web", admin.name) : null;
        if (existing && patch) {
          transaction.set(existing.ref, { ...patch, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
          return;
        }
        if (date < today) {
          // Past dates are arrears only: there must be an existing row that still owes.
          throw new Error("NOTHING_OWED");
        }
        const ref = existing?.ref ?? adminDb.collection("crown-kas-daily").doc(`${body.athleteId}_${date}`);
        const totalBilled = Math.max(old?.totalBilled ?? 0, 13_000);
        const legacyPaid = old?.paidAmount ?? (old?.isSettled ? old?.totalBilled ?? 0 : 0);
        const paidAmount = Math.max(legacyPaid, 13_000);
        transaction.set(ref, {
          date,
          athleteId: body.athleteId,
          name: athlete.data()?.name ?? "",
          division: athlete.data()?.division ?? "",
          paidKas: true,
          paidAmount,
          totalBilled,
          isSettled: paidAmount >= totalBilled,
          updatedVia: "web",
          updatedBy: admin.name,
          updatedAt: FieldValue.serverTimestamp(),
          ...(old ? {} : {
            billedCity: city,
            isLate: false,
            noNews: false,
            isExcused: false,
            isExcusedWork: false,
            isExcusedOther: false,
            createdAt: FieldValue.serverTimestamp(),
          }),
        }, { merge: true });
      });
      transaction.set(requestRef, {
        athleteId: body.athleteId,
        dates: normalizedDates,
        fingerprint,
        createdByUid: admin.uid,
        createdByName: admin.name,
        createdAt: FieldValue.serverTimestamp(),
      });
      return true;
    });

    return Response.json({ updated: normalizedDates.length, duplicate: !created }, { status: created ? 201 : 200 });
  } catch (error) {
    const authResponse = authErrorResponse(error);
    if (authResponse) return authResponse;
    const message = error instanceof Error ? error.message : "";
    if (message === "ATHLETE_INVALID") return Response.json({ error: "Atlet tidak ditemukan, bebas kas, atau vakum." }, { status: 400 });
    if (message === "INVALID_TRAINING_DATE") return Response.json({ error: "Tanggal harus berasal dari Calendar atlet tersebut." }, { status: 400 });
    if (message === "NOTHING_OWED") return Response.json({ error: "Ada tanggal lampau yang tidak punya tunggakan. Muat ulang lalu coba lagi." }, { status: 409 });
    if (message === "REQUEST_ID_CONFLICT") return Response.json({ error: "Permintaan pembayaran berubah. Muat ulang lalu coba lagi." }, { status: 409 });
    if (message === "DUPLICATE_KAS_RECORD") return Response.json({ error: "Ada data kas ganda. Rapikan data sebelum pembayaran." }, { status: 409 });
    console.error("Failed to bulk pay kas", error);
    return Response.json({ error: "Gagal menyimpan pembayaran kas." }, { status: 500 });
  }
}
