// Server-only Firestore persistence for Strava runs. Uses firebase-admin (dynamic import, like kas-sync).
import type { Firestore } from "firebase-admin/firestore";
import {
  addDays, ensureFreshToken, getActivity, listActivities, stravaShortName, toRunRecord, weekBoundsEpoch, weekStartOf,
  type FetchLike, type RunRecord, type StravaConfig, type TokenSet, type WebhookEvent, isDeauthorization,
} from "@/lib/strava";
import { matchAthlete, mergeWeekly, type AthleteRef, type ConnectedAthlete, type ManualRow, type WeeklyEntry } from "@/lib/strava-manual";

export const COL = {
  connections: "crown-strava-connections", // server-only (holds OAuth tokens)
  runs: "crown-runs",
  weekly: "crown-strava-weekly",
  manual: "crown-strava-manual-snapshots",
  events: "crown-strava-events", // server-only webhook queue
} as const;

export async function getDb(): Promise<Firestore> {
  const { adminDb } = await import("@/lib/firebase-admin");
  return adminDb;
}

export async function getFieldValue() {
  return (await import("firebase-admin/firestore")).FieldValue;
}

export const realFetch: FetchLike = (url, init) => fetch(url, init as RequestInit) as any;

export type ConnectionDoc = {
  stravaAthleteId: string;
  crownAthleteId: string;
  crownName: string;
  displayName: string;
  scope: string;
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
  shareConsent: boolean;
  revoked: boolean;
};

export function weeklyDocId(clubId: string, weekStart: string) {
  return `${clubId}_${weekStart}`;
}

async function freshTokens(db: Firestore, cfg: StravaConfig, conn: ConnectionDoc, fetchImpl: FetchLike): Promise<string> {
  const current: TokenSet = { accessToken: conn.accessToken, refreshToken: conn.refreshToken, expiresAt: conn.expiresAt };
  const { tokens, refreshed } = await ensureFreshToken(cfg, current, fetchImpl);
  if (refreshed) {
    const FieldValue = await getFieldValue();
    await db.collection(COL.connections).doc(conn.stravaAthleteId).update({ ...tokens, updatedAt: FieldValue.serverTimestamp() });
  }
  return tokens.accessToken;
}

async function writeRun(db: Firestore, run: RunRecord, conn: ConnectionDoc) {
  const FieldValue = await getFieldValue();
  await db.collection(COL.runs).doc(run.activityId).set(
    { ...run, crownAthleteId: conn.crownAthleteId, source: "strava_api", deleted: false, updatedAt: FieldValue.serverTimestamp() },
    { merge: true },
  );
}

async function markRunDeleted(db: Firestore, activityId: string): Promise<string | null> {
  const ref = db.collection(COL.runs).doc(activityId);
  const snap = await ref.get();
  if (!snap.exists) return null;
  const FieldValue = await getFieldValue();
  await ref.update({ deleted: true, updatedAt: FieldValue.serverTimestamp() });
  return (snap.data()?.weekStart as string) ?? null;
}

/** Handles one webhook event. Returns the affected weekStart (if any) so the caller can recompute. */
export async function processEvent(db: Firestore, cfg: StravaConfig, event: WebhookEvent, fetchImpl: FetchLike = realFetch): Promise<string | null> {
  const connRef = db.collection(COL.connections).doc(String(event.owner_id));
  if (isDeauthorization(event)) {
    const FieldValue = await getFieldValue();
    // Athlete revoked access: drop tokens; their API data stops showing (manual snapshots still apply).
    await connRef.set({ revoked: true, accessToken: "", refreshToken: "", shareConsent: false, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    return weekStartOf(new Date(event.event_time * 1000), cfg.timezone);
  }
  if (event.object_type !== "activity") return null;
  const connSnap = await connRef.get();
  const conn = connSnap.data() as ConnectionDoc | undefined;
  if (!conn || conn.revoked) return null;
  const activityId = String(event.object_id);
  if (event.aspect_type === "delete") return markRunDeleted(db, activityId);
  const token = await freshTokens(db, cfg, conn, fetchImpl);
  const activity = await getActivity(cfg, token, activityId, fetchImpl);
  if (!activity) return markRunDeleted(db, activityId);
  const run = toRunRecord(activity, cfg.timezone, conn.stravaAthleteId);
  if (!run || run.private) return run ? markRunDeleted(db, activityId) : null;
  await writeRun(db, run, conn);
  return run.weekStart;
}

/** Full resync of one or more weeks for every connected athlete (source of truth: /athlete/activities). */
export async function syncWeeks(db: Firestore, cfg: StravaConfig, weekStarts: string[], fetchImpl: FetchLike = realFetch) {
  const conns = (await db.collection(COL.connections).where("revoked", "==", false).get()).docs.map((d) => d.data() as ConnectionDoc);
  const errors: string[] = [];
  let upserted = 0;
  for (const conn of conns) {
    try {
      const token = await freshTokens(db, cfg, conn, fetchImpl);
      for (const week of weekStarts) {
        const { after, before } = weekBoundsEpoch(week, cfg.timezone);
        const acts = await listActivities(cfg, token, after - 1, before, fetchImpl);
        const seen = new Set<string>();
        for (const a of acts) {
          const run = toRunRecord(a, cfg.timezone, conn.stravaAthleteId);
          if (!run || run.private || run.weekStart !== week) continue;
          seen.add(run.activityId);
          await writeRun(db, run, conn);
          upserted++;
        }
        // Stored runs that Strava no longer lists for this week were deleted or made private.
        const stored = await db.collection(COL.runs).where("stravaAthleteId", "==", conn.stravaAthleteId).where("weekStart", "==", week).get();
        for (const d of stored.docs) if (!seen.has(d.id) && d.data().deleted !== true) await markRunDeleted(db, d.id);
      }
    } catch (e) {
      errors.push(`athlete ${conn.stravaAthleteId}: ${e instanceof Error ? e.message : "unknown error"}`);
    }
  }
  return { athletes: conns.length, upserted, errors };
}

export async function loadAthleteRefs(db: Firestore): Promise<AthleteRef[]> {
  const snap = await db.collection("crown-athletes").get();
  return snap.docs
    .map((d) => ({ id: d.id, name: String(d.data().name ?? "").trim(), stravaName: typeof d.data().stravaName === "string" ? d.data().stravaName : undefined }))
    .filter((a) => a.name);
}

export type StoredManualRow = ManualRow & { crownAthleteId: string | null };

/** Builds the merged weekly leaderboard from stored runs + the manual snapshot. */
export async function computeWeek(db: Firestore, cfg: StravaConfig, weekStart: string): Promise<{ entries: WeeklyEntry[]; manualSavedAt: string | null; connectedCount: number }> {
  const [runsSnap, connSnap, manualSnap] = await Promise.all([
    db.collection(COL.runs).where("weekStart", "==", weekStart).get(),
    db.collection(COL.connections).get(),
    db.collection(COL.manual).doc(weeklyDocId(cfg.clubId, weekStart)).get(),
  ]);
  const runsByAthlete = new Map<string, RunRecord[]>();
  for (const d of runsSnap.docs) {
    const r = d.data() as RunRecord & { deleted?: boolean };
    if (r.deleted) continue;
    runsByAthlete.set(r.stravaAthleteId, [...(runsByAthlete.get(r.stravaAthleteId) ?? []), r]);
  }
  const connected: ConnectedAthlete[] = connSnap.docs
    .map((d) => d.data() as ConnectionDoc)
    .filter((c) => !c.revoked)
    .map((c) => ({ stravaAthleteId: c.stravaAthleteId, crownAthleteId: c.crownAthleteId || null, displayName: c.displayName || c.crownName, shareConsent: c.shareConsent === true, runs: runsByAthlete.get(c.stravaAthleteId) ?? [] }));
  const manual = manualSnap.exists ? ((manualSnap.data()?.rows ?? []) as StoredManualRow[]) : [];
  const savedAt = manualSnap.exists ? manualSnap.data()?.updatedAt?.toDate?.()?.toISOString?.() ?? null : null;
  return { entries: mergeWeekly(connected, manual), manualSavedAt: savedAt, connectedCount: connected.filter((c) => c.shareConsent).length };
}

/** Persists the merged weekly archive document (the thing that survives Strava's weekly reset). */
export async function writeWeek(db: Firestore, cfg: StravaConfig, weekStart: string, opts: { finalize?: boolean } = {}) {
  const FieldValue = await getFieldValue();
  const { entries, connectedCount } = await computeWeek(db, cfg, weekStart);
  await db.collection(COL.weekly).doc(weeklyDocId(cfg.clubId, weekStart)).set(
    {
      clubId: cfg.clubId,
      weekStart,
      weekEnd: addDays(weekStart, 6),
      timezone: cfg.timezone,
      entries,
      connectedCount,
      computedAt: FieldValue.serverTimestamp(),
      ...(opts.finalize ? { finalizedAt: FieldValue.serverTimestamp() } : {}),
    },
    { merge: true },
  );
  return entries.length;
}

export { matchAthlete, stravaShortName };
