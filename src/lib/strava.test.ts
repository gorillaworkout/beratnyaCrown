import assert from "node:assert/strict";
import test from "node:test";
import {
  aggregateRuns, authorizeUrl, ensureFreshToken, exchangeCode, formatPace, getActivity, hasActivityScope, isDeauthorization,
  isValidWeekStart, listActivities, parseWebhookEvent, signState, stravaConfig, stravaShortName, toRunRecord, verifyState,
  verifySubscription, weekBoundsEpoch, weekStartOf, type FetchLike, type StravaConfig,
} from "./strava.ts";

const cfg: StravaConfig = { clientId: "123", clientSecret: "shh-secret", verifyToken: "vt", apiBase: "https://www.strava.com/api/v3", clubId: "2427630", timezone: "Asia/Jakarta" };

function mockFetch(responses: { status: number; body: unknown }[]) {
  const calls: { url: string; init?: any }[] = [];
  const impl: FetchLike = async (url, init) => {
    calls.push({ url, init });
    const r = responses.shift();
    if (!r) throw new Error("unexpected fetch " + url);
    return { ok: r.status >= 200 && r.status < 300, status: r.status, json: async () => r.body };
  };
  return { impl, calls };
}

test("config is null without client id/secret and uses defaults otherwise", () => {
  assert.equal(stravaConfig({}), null);
  const c = stravaConfig({ STRAVA_CLIENT_ID: "1", STRAVA_CLIENT_SECRET: "2" })!;
  assert.equal(c.clubId, "2427630");
  assert.equal(c.timezone, "Asia/Jakarta");
  assert.equal(c.apiBase, "https://www.strava.com/api/v3");
});

test("weeks are Monday–Sunday in Asia/Jakarta", () => {
  // Sunday 2026-12-06 23:30 WIB = 16:30 UTC -> still week of Mon 2026-11-30
  assert.equal(weekStartOf(new Date("2026-12-06T16:30:00Z")), "2026-11-30");
  // Sunday 17:00 UTC = Monday 00:00 WIB -> next week
  assert.equal(weekStartOf(new Date("2026-12-06T17:00:00Z")), "2026-12-07");
  // Tuesday 2026-12-01 06:00 WIB
  assert.equal(weekStartOf(new Date("2026-11-30T23:00:00Z")), "2026-11-30");
  assert.ok(isValidWeekStart("2026-11-30"));
  assert.ok(!isValidWeekStart("2026-12-01"));
  const b = weekBoundsEpoch("2026-11-30", "Asia/Jakarta");
  assert.equal(new Date(b.after * 1000).toISOString(), "2026-11-29T17:00:00.000Z");
  assert.equal(new Date(b.before * 1000).toISOString(), "2026-12-06T17:00:00.000Z");
});

test("activity -> run record and weekly aggregation (runs only)", () => {
  const run = toRunRecord({ id: 99, sport_type: "Run", start_date: "2026-12-01T22:00:00Z", distance: 10000, moving_time: 3300, elapsed_time: 3500, total_elevation_gain: 40, athlete: { id: 7 } })!;
  assert.equal(run.weekStart, "2026-11-30");
  assert.equal(run.isRun, true);
  assert.equal(run.stravaAthleteId, "7");
  const ride = toRunRecord({ id: 100, sport_type: "Ride", start_date: "2026-12-02T00:00:00Z", distance: 40000, moving_time: 5000, athlete: { id: 7 } })!;
  assert.equal(ride.isRun, false);
  const trail = toRunRecord({ id: "101", id_str: "101", type: "TrailRun", start_date: "2026-12-03T00:00:00Z", distance: 5000, moving_time: 1800, total_elevation_gain: 100 }, "Asia/Jakarta", 7)!;
  const s = aggregateRuns([run, ride, trail]);
  assert.deepEqual(s, { distanceM: 15000, runs: 2, longestM: 10000, movingTimeS: 5100, elevationM: 140, avgPaceSPerKm: 340 });
  assert.equal(formatPace(s.avgPaceSPerKm), "5:40 /km");
  assert.equal(formatPace(null), "—");
  assert.equal(toRunRecord({ id: 1 } as any), null);
});

test("short name matches Strava's 'First L.' format", () => {
  assert.equal(stravaShortName("Bayu", "darmawan"), "Bayu D.");
  assert.equal(stravaShortName("Bayu", ""), "Bayu");
});

test("OAuth state is signed, expires and rejects tampering", () => {
  const now = 1_000_000;
  const st = signState({ uid: "u1", consent: true, exp: now + 1000 }, "k");
  assert.deepEqual(verifyState(st, "k", now), { uid: "u1", consent: true });
  assert.equal(verifyState(st, "other", now), null);
  assert.equal(verifyState(st, "k", now + 2000), null);
  assert.equal(verifyState(st.replace(/^./, "x"), "k", now), null);
  assert.equal(verifyState(null, "k", now), null);
  const url = new URL(authorizeUrl(cfg, "https://x.test/api/strava/callback", st));
  assert.equal(url.origin + url.pathname, "https://www.strava.com/oauth/authorize");
  assert.equal(url.searchParams.get("scope"), "read,activity:read");
  assert.equal(url.searchParams.get("client_id"), "123");
  assert.ok(!url.toString().includes("shh-secret"));
  assert.ok(hasActivityScope("read,activity:read"));
  assert.ok(hasActivityScope("read activity:read_all"));
  assert.ok(!hasActivityScope("read"));
});

test("code exchange returns tokens + athlete; errors never contain the secret", async () => {
  const ok = mockFetch([{ status: 200, body: { access_token: "a", refresh_token: "r", expires_at: 50, athlete: { id: 7, firstname: "Bayu", lastname: "D" }, scope: "read,activity:read" } }]);
  const res = await exchangeCode(cfg, "code1", ok.impl);
  assert.equal(res.athlete.id, 7);
  assert.equal(res.tokens.refreshToken, "r");
  assert.equal(ok.calls[0].url, "https://www.strava.com/oauth/token");
  const bad = mockFetch([{ status: 400, body: { message: "Bad Request", errors: [{ field: "client_secret" }] } }]);
  await assert.rejects(exchangeCode(cfg, "x", bad.impl), (e: Error) => /HTTP 400: Bad Request/.test(e.message) && !e.message.includes("shh-secret"));
});

test("token refresh only when near expiry and keeps rotated refresh token", async () => {
  const none = mockFetch([]);
  const fresh = await ensureFreshToken(cfg, { accessToken: "a", refreshToken: "r", expiresAt: 10_000 }, none.impl, 1000);
  assert.equal(fresh.refreshed, false);
  const m = mockFetch([{ status: 200, body: { access_token: "a2", refresh_token: "r2", expires_at: 30_000 } }]);
  const r = await ensureFreshToken(cfg, { accessToken: "a", refreshToken: "r", expiresAt: 1100 }, m.impl, 1000);
  assert.deepEqual(r, { tokens: { accessToken: "a2", refreshToken: "r2", expiresAt: 30_000 }, refreshed: true });
  assert.equal((m.calls[0].init.body as URLSearchParams).get("grant_type"), "refresh_token");
});

test("getActivity treats 404/403 as gone; listActivities paginates", async () => {
  const gone = mockFetch([{ status: 404, body: {} }]);
  assert.equal(await getActivity(cfg, "a", "5", gone.impl), null);
  const page1 = Array.from({ length: 100 }, (_, i) => ({ id: i }));
  const m = mockFetch([{ status: 200, body: page1 }, { status: 200, body: [{ id: 100 }] }]);
  const all = await listActivities(cfg, "tok", 1, 2, m.impl);
  assert.equal(all.length, 101);
  assert.match(m.calls[1].url, /page=2/);
  assert.equal(m.calls[0].init.headers.Authorization, "Bearer tok");
});

test("webhook validation + event parsing", () => {
  const p = new URLSearchParams({ "hub.mode": "subscribe", "hub.verify_token": "vt", "hub.challenge": "abc" });
  assert.equal(verifySubscription(p, "vt"), "abc");
  assert.equal(verifySubscription(p, "nope"), null);
  assert.equal(verifySubscription(p, ""), null);
  const e = parseWebhookEvent({ aspect_type: "create", event_time: 1516126040, object_id: 1360128428, object_type: "activity", owner_id: 134815, subscription_id: 120475 });
  assert.ok(e && e.object_id === 1360128428);
  assert.equal(parseWebhookEvent({ object_type: "segment" }), null);
  const d = parseWebhookEvent({ aspect_type: "update", event_time: 1, object_id: 134815, object_type: "athlete", owner_id: 134815, subscription_id: 1, updates: { authorized: "false" } })!;
  assert.ok(isDeauthorization(d));
});

test("revokeToken uses Basic auth and the refresh token", async () => {
  const { revokeToken } = await import("./strava.ts");
  const m = mockFetch([{ status: 200, body: {} }]);
  assert.equal(await revokeToken(cfg, "rt", m.impl), true);
  assert.equal(m.calls[0].url, "https://www.strava.com/oauth/revoke");
  assert.equal(m.calls[0].init.headers.Authorization, "Basic " + Buffer.from("123:shh-secret").toString("base64"));
  assert.equal((m.calls[0].init.body as URLSearchParams).get("token"), "rt");
});
