// Pure Strava helpers (no Firebase, no Next) so they can be unit-tested with node:test.
import { createHmac, timingSafeEqual } from "crypto";

export const STRAVA_OAUTH_BASE = "https://www.strava.com/oauth";
// Strava will move the API to https://api-v3.strava.com from 2027-01-04 (changelog 2026-06-01).
export const DEFAULT_STRAVA_API_BASE = "https://www.strava.com/api/v3";
export const DEFAULT_CLUB_ID = "2427630";
export const DEFAULT_CLUB_TIMEZONE = "Asia/Jakarta";
export const RUN_SPORT_TYPES = new Set(["Run", "TrailRun", "VirtualRun"]);
export const STRAVA_SCOPE = "read,activity:read";

export type StravaConfig = {
  clientId: string;
  clientSecret: string;
  verifyToken: string;
  apiBase: string;
  clubId: string;
  timezone: string;
};

export function stravaConfig(env: Record<string, string | undefined> = process.env): StravaConfig | null {
  const clientId = env.STRAVA_CLIENT_ID?.trim();
  const clientSecret = env.STRAVA_CLIENT_SECRET?.trim();
  if (!clientId || !clientSecret) return null;
  return {
    clientId,
    clientSecret,
    verifyToken: env.STRAVA_WEBHOOK_VERIFY_TOKEN?.trim() ?? "",
    apiBase: (env.STRAVA_API_BASE?.trim() || DEFAULT_STRAVA_API_BASE).replace(/\/$/, ""),
    clubId: env.STRAVA_CLUB_ID?.trim() || DEFAULT_CLUB_ID,
    timezone: env.STRAVA_CLUB_TIMEZONE?.trim() || DEFAULT_CLUB_TIMEZONE,
  };
}

/* ------------------------------ weeks ------------------------------ */

/** Calendar date (YYYY-MM-DD) of an instant in the given IANA timezone. */
export function zonedDate(instant: Date, timezone: string): string {
  return new Intl.DateTimeFormat("sv-SE", { timeZone: timezone }).format(instant);
}

export function addDays(date: string, days: number): string {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

/** Monday (YYYY-MM-DD) of the Mon–Sun week containing a calendar date. */
export function mondayOf(date: string): string {
  const [y, m, d] = date.split("-").map(Number);
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay(); // 0 = Sunday
  return addDays(date, dow === 0 ? -6 : 1 - dow);
}

/** Week (Monday date) an instant belongs to; Strava club weeks run Mon 00:00 – Sun 23:59 in club time. */
export function weekStartOf(instant: Date, timezone = DEFAULT_CLUB_TIMEZONE): string {
  return mondayOf(zonedDate(instant, timezone));
}

export function isValidWeekStart(value: unknown): value is string {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && mondayOf(value) === value;
}

/** UTC instant of local midnight at the given date in timezone (works for fixed-offset zones like WIB and DST zones). */
export function zonedMidnightUtc(date: string, timezone: string): Date {
  const [y, m, d] = date.split("-").map(Number);
  const guess = Date.UTC(y, m - 1, d);
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit",
  }).formatToParts(new Date(guess));
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  const asUtc = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second"));
  return new Date(guess - (asUtc - guess));
}

/** [start, end) instants of a week, in epoch seconds, for /athlete/activities after/before. */
export function weekBoundsEpoch(weekStart: string, timezone: string): { after: number; before: number } {
  const after = Math.floor(zonedMidnightUtc(weekStart, timezone).getTime() / 1000);
  const before = Math.floor(zonedMidnightUtc(addDays(weekStart, 7), timezone).getTime() / 1000);
  return { after, before };
}

/* ---------------------------- activities --------------------------- */

export type StravaActivity = {
  id: number | string;
  id_str?: string;
  name?: string;
  type?: string;
  sport_type?: string;
  start_date?: string;
  start_date_local?: string;
  distance?: number;
  moving_time?: number;
  elapsed_time?: number;
  total_elevation_gain?: number;
  private?: boolean;
  visibility?: string;
  athlete?: { id?: number | string };
};

export type RunRecord = {
  activityId: string;
  stravaAthleteId: string;
  name: string;
  sportType: string;
  startDate: string;
  weekStart: string;
  distanceM: number;
  movingTimeS: number;
  elapsedTimeS: number;
  elevationM: number;
  isRun: boolean;
  private: boolean;
};

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);

export function toRunRecord(activity: StravaActivity, timezone = DEFAULT_CLUB_TIMEZONE, ownerId?: string | number): RunRecord | null {
  const activityId = String(activity.id_str ?? activity.id ?? "");
  const athleteId = String(activity.athlete?.id ?? ownerId ?? "");
  const startDate = activity.start_date;
  if (!activityId || !athleteId || !startDate) return null;
  const start = new Date(startDate);
  if (Number.isNaN(start.getTime())) return null;
  const sportType = activity.sport_type || activity.type || "Unknown";
  return {
    activityId,
    stravaAthleteId: athleteId,
    name: (activity.name ?? "").slice(0, 200),
    sportType,
    startDate: start.toISOString(),
    weekStart: weekStartOf(start, timezone),
    distanceM: num(activity.distance),
    movingTimeS: num(activity.moving_time),
    elapsedTimeS: num(activity.elapsed_time),
    elevationM: num(activity.total_elevation_gain),
    isRun: RUN_SPORT_TYPES.has(sportType),
    private: activity.private === true || activity.visibility === "only_me",
  };
}

export type WeeklyStats = {
  distanceM: number;
  runs: number;
  longestM: number;
  movingTimeS: number;
  elevationM: number;
  /** seconds per km, null when distance is 0 */
  avgPaceSPerKm: number | null;
};

export function aggregateRuns(runs: Pick<RunRecord, "distanceM" | "movingTimeS" | "elevationM" | "isRun">[]): WeeklyStats {
  const stats = { distanceM: 0, runs: 0, longestM: 0, movingTimeS: 0, elevationM: 0 };
  for (const r of runs) {
    if (!r.isRun) continue;
    stats.distanceM += r.distanceM;
    stats.runs += 1;
    stats.longestM = Math.max(stats.longestM, r.distanceM);
    stats.movingTimeS += r.movingTimeS;
    stats.elevationM += r.elevationM;
  }
  return { ...stats, avgPaceSPerKm: stats.distanceM > 0 ? Math.round(stats.movingTimeS / (stats.distanceM / 1000)) : null };
}

export function formatPace(sPerKm: number | null): string {
  if (sPerKm === null || !Number.isFinite(sPerKm)) return "—";
  const s = Math.round(sPerKm);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")} /km`;
}

/** "Bayu Darmawan" -> "Bayu D." (the format Strava shows on club leaderboards). */
export function stravaShortName(first?: string, last?: string): string {
  const f = (first ?? "").trim();
  const l = (last ?? "").trim();
  return l ? `${f} ${l[0].toUpperCase()}.`.trim() : f;
}

/* ------------------------------ OAuth ------------------------------ */

function b64url(buf: Buffer): string {
  return buf.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function signState(payload: { uid: string; consent: boolean; exp: number }, secret: string): string {
  const body = b64url(Buffer.from(JSON.stringify(payload)));
  const sig = b64url(createHmac("sha256", secret).update(body).digest());
  return `${body}.${sig}`;
}

export function verifyState(state: string | null, secret: string, nowMs = Date.now()): { uid: string; consent: boolean } | null {
  if (!state || !secret) return null;
  const [body, sig] = state.split(".");
  if (!body || !sig) return null;
  const expected = Buffer.from(b64url(createHmac("sha256", secret).update(body).digest()));
  const given = Buffer.from(sig);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(body.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8"));
    if (typeof parsed.uid !== "string" || typeof parsed.exp !== "number" || parsed.exp < nowMs) return null;
    return { uid: parsed.uid, consent: parsed.consent === true };
  } catch {
    return null;
  }
}

export function authorizeUrl(cfg: Pick<StravaConfig, "clientId">, redirectUri: string, state: string): string {
  const q = new URLSearchParams({
    client_id: cfg.clientId,
    redirect_uri: redirectUri,
    response_type: "code",
    approval_prompt: "auto",
    scope: STRAVA_SCOPE,
    state,
  });
  return `${STRAVA_OAUTH_BASE}/authorize?${q.toString()}`;
}

export function hasActivityScope(scope: string | null | undefined): boolean {
  const parts = (scope ?? "").split(/[\s,]+/);
  return parts.includes("activity:read") || parts.includes("activity:read_all");
}

export type TokenSet = { accessToken: string; refreshToken: string; expiresAt: number };
export type FetchLike = (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string | URLSearchParams }) => Promise<{
  ok: boolean;
  status: number;
  json: () => Promise<any>;
}>;

export class StravaError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/** Never put secrets or tokens into errors/logs: only status + a short Strava message. */
async function stravaFail(res: { status: number; json: () => Promise<any> }, what: string): Promise<never> {
  let detail = "";
  try {
    const body = await res.json();
    detail = typeof body?.message === "string" ? body.message.slice(0, 120) : "";
  } catch { /* ignore */ }
  throw new StravaError(res.status, `${what} failed (HTTP ${res.status}${detail ? `: ${detail}` : ""})`);
}

export async function exchangeCode(cfg: StravaConfig, code: string, fetchImpl: FetchLike) {
  const res = await fetchImpl(`${STRAVA_OAUTH_BASE}/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: cfg.clientId, client_secret: cfg.clientSecret, code, grant_type: "authorization_code" }),
  });
  if (!res.ok) await stravaFail(res, "Strava token exchange");
  const body = await res.json();
  if (!body?.access_token || !body?.refresh_token || !body?.athlete?.id) throw new StravaError(502, "Strava token exchange returned an incomplete response");
  return {
    tokens: { accessToken: body.access_token, refreshToken: body.refresh_token, expiresAt: Number(body.expires_at) } as TokenSet,
    athlete: body.athlete as { id: number; firstname?: string; lastname?: string },
    scope: typeof body.scope === "string" ? body.scope : null,
  };
}

/** Returns current tokens, refreshing when they expire within 5 minutes. Refresh tokens rotate: persist the result. */
export async function ensureFreshToken(cfg: StravaConfig, tokens: TokenSet, fetchImpl: FetchLike, nowS = Math.floor(Date.now() / 1000)): Promise<{ tokens: TokenSet; refreshed: boolean }> {
  if (tokens.expiresAt - 300 > nowS) return { tokens, refreshed: false };
  const res = await fetchImpl(`${STRAVA_OAUTH_BASE}/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: cfg.clientId, client_secret: cfg.clientSecret, grant_type: "refresh_token", refresh_token: tokens.refreshToken }),
  });
  if (!res.ok) await stravaFail(res, "Strava token refresh");
  const body = await res.json();
  if (!body?.access_token) throw new StravaError(502, "Strava token refresh returned an incomplete response");
  return {
    tokens: { accessToken: body.access_token, refreshToken: body.refresh_token || tokens.refreshToken, expiresAt: Number(body.expires_at) },
    refreshed: true,
  };
}

export async function getActivity(cfg: StravaConfig, accessToken: string, id: string, fetchImpl: FetchLike): Promise<StravaActivity | null> {
  const res = await fetchImpl(`${cfg.apiBase}/activities/${encodeURIComponent(id)}`, { headers: { Authorization: `Bearer ${accessToken}` } });
  if (res.status === 404 || res.status === 403) return null; // deleted or made private
  if (!res.ok) await stravaFail(res, "Strava get activity");
  return res.json();
}

export async function listActivities(cfg: StravaConfig, accessToken: string, after: number, before: number, fetchImpl: FetchLike, maxPages = 5): Promise<StravaActivity[]> {
  const out: StravaActivity[] = [];
  for (let page = 1; page <= maxPages; page++) {
    const q = new URLSearchParams({ after: String(after), before: String(before), per_page: "100", page: String(page) });
    const res = await fetchImpl(`${cfg.apiBase}/athlete/activities?${q}`, { headers: { Authorization: `Bearer ${accessToken}` } });
    if (!res.ok) await stravaFail(res, "Strava list activities");
    const batch = (await res.json()) as StravaActivity[];
    if (!Array.isArray(batch)) break;
    out.push(...batch);
    if (batch.length < 100) break;
  }
  return out;
}

/* ----------------------------- webhook ----------------------------- */

export type WebhookEvent = {
  object_type: "activity" | "athlete";
  object_id: number;
  aspect_type: "create" | "update" | "delete";
  owner_id: number;
  subscription_id: number;
  event_time: number;
  updates?: Record<string, string>;
};

export function parseWebhookEvent(body: unknown): WebhookEvent | null {
  if (!body || typeof body !== "object") return null;
  const b = body as Record<string, unknown>;
  if (b.object_type !== "activity" && b.object_type !== "athlete") return null;
  if (b.aspect_type !== "create" && b.aspect_type !== "update" && b.aspect_type !== "delete") return null;
  const ids = ["object_id", "owner_id", "subscription_id", "event_time"] as const;
  if (!ids.every((k) => typeof b[k] === "number" || (typeof b[k] === "string" && /^\d+$/.test(b[k] as string)))) return null;
  return {
    object_type: b.object_type,
    aspect_type: b.aspect_type,
    object_id: Number(b.object_id),
    owner_id: Number(b.owner_id),
    subscription_id: Number(b.subscription_id),
    event_time: Number(b.event_time),
    updates: b.updates && typeof b.updates === "object" ? (b.updates as Record<string, string>) : undefined,
  };
}

export function webhookEventId(e: WebhookEvent): string {
  return `${e.object_type}_${e.object_id}_${e.aspect_type}_${e.event_time}`;
}

export function isDeauthorization(e: WebhookEvent): boolean {
  return e.object_type === "athlete" && String(e.updates?.authorized) === "false";
}

/** Validation GET: echo hub.challenge only when the verify token matches. */
export function verifySubscription(params: URLSearchParams, verifyToken: string): string | null {
  if (!verifyToken) return null;
  if (params.get("hub.mode") !== "subscribe") return null;
  const token = params.get("hub.verify_token") ?? "";
  const a = Buffer.from(token);
  const b = Buffer.from(verifyToken);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  return params.get("hub.challenge");
}

/** Recommended deauthorization endpoint (Strava, since 2026-06-01): revokes refresh + access tokens. */
export async function revokeToken(cfg: StravaConfig, token: string, fetchImpl: FetchLike): Promise<boolean> {
  const basic = Buffer.from(`${cfg.clientId}:${cfg.clientSecret}`).toString("base64");
  const res = await fetchImpl(`${STRAVA_OAUTH_BASE}/revoke`, {
    method: "POST",
    headers: { Authorization: `Basic ${basic}`, "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ token, token_type_hint: "refresh_token" }),
  });
  return res.ok;
}
