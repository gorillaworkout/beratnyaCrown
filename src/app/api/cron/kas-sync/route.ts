import { NextResponse } from "next/server";
import { FieldValue } from "firebase-admin/firestore";
import { bearerMatches } from "@/lib/cron-auth";
import { athleteJoinDate, chunkList, jakartaDateString, KAS_SYNC_BATCH } from "@/lib/jakarta-date";
import type { StoredSchedule } from "@/lib/team-schedule";
import { planKasSync, type SyncAthlete, type SyncRow } from "@/lib/kas-sync-plan";

// Dynamic import to avoid build issues
let adminDb: any = null;
async function getAdminDb() {
  if (!adminDb) {
    const { adminDb: db } = await import("@/lib/firebase-admin");
    adminDb = db;
  }
  return adminDb;
}

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 300; // 5 min timeout for backfill

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) {
    console.error("Kas sync: CRON_SECRET is not set.");
    return NextResponse.json({ error: "CRON_SECRET is not set." }, { status: 500 });
  }
  if (!bearerMatches(request.headers.get("authorization"), secret)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const db = await getAdminDb();
    if (!db) {
      return NextResponse.json({ error: "Firebase admin not available" }, { status: 500 });
    }

    const today = jakartaDateString();
    const [schedSnap, eventSnap, athSnap, kasSnap] = await Promise.all([
      db.collection("crown-schedules").get(),
      db.collection("crown-events").get(),
      db.collection("crown-athletes").get(),
      db.collection("crown-kas-daily").get(),
    ]);
    const schedules: StoredSchedule[] = schedSnap.docs.map((d: any) => ({ ...d.data(), id: d.id }));
    const eventDates = new Set<string>(eventSnap.docs.map((d: any) => d.data().date).filter((date: unknown): date is string => typeof date === "string"));
    // Every athlete, exempt and vakum included: their join dates still guard cleanup. The planner skips them for billing.
    const athletes: SyncAthlete[] = athSnap.docs.map((d: any) => {
      const data = d.data();
      return { ...data, id: d.id, joinDate: athleteJoinDate({ createTime: d.createTime, createdAt: data.createdAt }) };
    });
    const rows: SyncRow[] = kasSnap.docs.map((d: any) => ({ ...d.data(), id: d.id }));
    const plan = planKasSync({ schedules, eventDates, athletes, rows, today });

    const recordsRef = db.collection("crown-kas-daily");
    const stamp = () => ({ createdAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() });

    for (const group of chunkList(plan.creates, KAS_SYNC_BATCH)) {
      const batch = db.batch();
      for (const row of group) batch.set(recordsRef.doc(row.id), { ...row.data, ...stamp() });
      await batch.commit();
    }

    const toDelete = [...new Set([...plan.deletes, ...plan.preJoinDeletes])];
    for (const group of chunkList(toDelete, KAS_SYNC_BATCH)) {
      const batch = db.batch();
      for (const id of group) batch.delete(recordsRef.doc(id));
      await batch.commit();
    }

    // A move's creates and delete share one batch, so a payment is never doubled or lost halfway
    // (150 moves x up to 3 writes stays under Firestore's 500-write limit).
    for (const group of chunkList(plan.moves, 150)) {
      const batch = db.batch();
      for (const move of group) {
        for (const row of move.creates) batch.set(recordsRef.doc(row.id), { ...row.data, ...stamp() });
        batch.delete(recordsRef.doc(move.deleteId));
      }
      await batch.commit();
    }

    return NextResponse.json({
      ok: true,
      trainingDates: new Set(plan.sessions.map((session) => session.date)).size,
      sessions: plan.sessions.length,
      athletes: plan.billedAthletes,
      created: plan.creates.length,
      deleted: plan.deletes.length,
      preJoinDeleted: plan.preJoinDeletes.length,
      rolled: plan.moves.reduce((total, move) => total + move.creates.length, 0),
    });
  } catch (error: any) {
    console.error("Kas sync cron error:", error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}