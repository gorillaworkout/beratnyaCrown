// Server-only Firestore access for the manual Strava leaderboard archive (firebase-admin, dynamic import like kas-sync).
import type { Firestore } from "firebase-admin/firestore";
import type { WeeklyEntry } from "@/lib/strava-manual";
import { CLUB_ID, CLUB_TIMEZONE, weekRange } from "@/lib/strava-week";

/** crown-strava-weekly/{YYYY-Www}; older pastes of the same week in crown-strava-weekly/{key}/revisions/{n}. */
export const WEEKLY = "crown-strava-weekly";

export async function getDb(): Promise<Firestore> {
  const { adminDb } = await import("@/lib/firebase-admin");
  return adminDb;
}

export type WeeklyDoc = {
  weekKey: string;
  weekStart: string;
  weekEnd: string;
  timezone: string;
  clubId: string;
  source: "manual";
  entries: WeeklyEntry[];
  totals: { distanceM: number; runs: number; runners: number };
  rawText: string;
  revision: number;
  pastedBy: { uid: string; name: string };
  pastedAt: unknown;
};

/** Saves a week; an existing paste is copied to revisions/{revision} first (raw text history kept). */
export async function saveWeek(
  db: Firestore,
  input: { weekKey: string; entries: WeeklyEntry[]; totals: WeeklyDoc["totals"]; rawText: string; pastedBy: { uid: string; name: string } },
): Promise<{ revision: number }> {
  const { FieldValue } = await import("firebase-admin/firestore");
  const ref = db.collection(WEEKLY).doc(input.weekKey);
  return db.runTransaction(async (tx) => {
    const prev = await tx.get(ref);
    const prevRevision = prev.exists ? Number(prev.data()?.revision ?? 1) : 0;
    if (prev.exists) tx.set(ref.collection("revisions").doc(String(prevRevision)), { ...prev.data(), archivedAt: FieldValue.serverTimestamp() });
    const { start, end } = weekRange(input.weekKey);
    tx.set(ref, {
      weekKey: input.weekKey,
      weekStart: start,
      weekEnd: end,
      timezone: CLUB_TIMEZONE,
      clubId: CLUB_ID,
      source: "manual",
      entries: input.entries,
      totals: input.totals,
      rawText: input.rawText,
      revision: prevRevision + 1,
      pastedBy: input.pastedBy,
      pastedAt: FieldValue.serverTimestamp(),
    });
    return { revision: prevRevision + 1 };
  });
}

export async function loadAthleteRefs(db: Firestore) {
  const snap = await db.collection("crown-athletes").get();
  return snap.docs
    .map((d) => ({ id: d.id, name: String(d.data().name ?? "").trim(), stravaName: typeof d.data().stravaName === "string" ? d.data().stravaName : undefined }))
    .filter((a) => a.name);
}

export async function existingWeekKeys(db: Firestore): Promise<Set<string>> {
  const snap = await db.collection(WEEKLY).select("weekKey").get();
  return new Set(snap.docs.map((d) => d.id));
}
