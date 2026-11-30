# Strava club weekly leaderboard archive (Catatan Lari)

Club: https://www.strava.com/clubs/2427630 (Crown, ~30 runners). Strava resets the club leaderboard
every week (Mon 00:00 – Sun 23:59, club timezone = WIB / Asia/Jakarta). This feature keeps every week.

## Why this design (verified against Strava docs, Nov 2026)

- Strava has **never** had a club-leaderboard API endpoint.
- **Club Activities / Club Members / Club Admins endpoints were removed on 2026-09-01**
  (https://developers.strava.com/docs/changelog/). Polling `/clubs/{id}/activities` is no longer possible.
- New apps start in "Single Player Mode" (athlete capacity 1). From the API Settings dashboard the owner can
  self-upgrade to **10 athletes**; more than 10 needs app review
  (https://developers.strava.com/docs/getting-started/, https://developers.strava.com/docs/rate-limits/).
  Upgraded limits: read 200 req/15 min & 2,000/day; overall 400/15 min & 4,000/day.
- Webhooks push activity create/update/delete + athlete deauthorization; the callback must answer 200
  within 2 s (https://developers.strava.com/docs/webhooks/). One subscription per app.
- The API base URL moves to https://api-v3.strava.com from 2027-01-04 → set `STRAVA_API_BASE` then.

So it is a **hybrid**:

1. **Connected runners (max 10)** – OAuth (`read,activity:read`) + webhook + daily resync via
   `GET /athlete/activities`. Exact per-activity data, our own weekly totals. Shown only if the runner
   ticked the consent box (Strava API Agreement); they can hide it or disconnect any time.
2. **Everyone else** – an admin pastes the Strava club leaderboard "Last Week" tab text on
   `/dashboard/lari`. The parser reads rank, name, distance, runs, longest, avg pace, elevation
   (tab-separated, one-cell-per-line, or space-separated; km/mi, m/ft, `42,5` or `42.5`).
   Names like "Bayu D." are matched to `crown-athletes` (unique match only, never guessed);
   unmatched names are kept as-is. An athlete doc may get an optional `stravaName` field to force a match.
3. The weekly view merges both per runner: consented API data wins, the manual row fills the rest;
   each row has a source label (Strava / Manual).

**Limitation:** OAuth data only exists for runners who connected. Strava's web leaderboard for weeks
that nobody pasted cannot be recovered later. Paste "Last Week" every Monday (before the next reset).
Scraping strava.com is against the ToS and is not done.

## Firestore collections (project gorillatix)

| Collection | Doc id | Contents | Client access |
|---|---|---|---|
| `crown-strava-connections` | Strava athlete id | crownAthleteId, displayName ("First L."), scope, OAuth tokens, shareConsent, revoked | none (server only) |
| `crown-runs` | Strava activity id | stravaAthleteId, crownAthleteId, sportType, startDate, weekStart, distanceM, movingTimeS, elapsedTimeS, elevationM, isRun, deleted | none (served via API) |
| `crown-strava-manual-snapshots` | `{clubId}_{weekStart}` | parsed rows (+crownAthleteId), rawText, revision, updatedBy; older pastes in `revisions/` | none |
| `crown-strava-weekly` | `{clubId}_{weekStart}` | merged `entries[]` (rank, name, source, distance, runs, longest, pace, elevation), finalizedAt | none |
| `crown-strava-events` | `{type}_{id}_{aspect}_{time}` | webhook queue (pending/done) | none |

All reads go through `/api/strava/*` with the Firebase ID token (members only), so **no Firestore rules
deploy is needed**; `firestore.rules` gets explicit deny lines for documentation only.
`weekStart` = Monday (YYYY-MM-DD) in WIB. Runs = sport types Run, TrailRun, VirtualRun.

## Routes

- `POST /api/strava/connect` (member, `{consent}`) → Strava authorize URL (signed state, 10 min).
- `GET  /api/strava/callback` → token exchange, store connection, backfill this + last week.
  Redirect URI = `STRAVA_REDIRECT_BASE` or the request origin + `/api/strava/callback`.
- `GET/POST /api/strava/webhook` → subscription validation / events (queued, processed within 1.2 s budget).
- `GET  /api/strava/weekly?week=YYYY-MM-DD` (member) → merged leaderboard.
- `GET/PATCH /api/strava/me` (member) → my connection; toggle consent; disconnect (revokes via `/oauth/revoke`).
- `POST /api/strava/manual-snapshot` (admin) → preview, or `save: true` to store.
- `GET  /api/cron/strava-sync` (`Authorization: Bearer $CRON_SECRET`, same as kas-sync) → retry queued
  webhook events, refresh tokens, resync this + last week per connected runner, rewrite both weekly
  archives (last week finalized; current week finalized when it runs on Sunday WIB). Idempotent.

## Env vars (Vercel → Project → Settings → Environment Variables)

| Name | Required | Notes |
|---|---|---|
| `STRAVA_CLIENT_ID` | yes | Strava API app |
| `STRAVA_CLIENT_SECRET` | yes | Strava API app (also signs the OAuth state) |
| `STRAVA_WEBHOOK_VERIFY_TOKEN` | yes for webhook | any random string; same value when creating the subscription |
| `STRAVA_CLUB_ID` | no | default 2427630 |
| `STRAVA_CLUB_TIMEZONE` | no | default Asia/Jakarta |
| `STRAVA_REDIRECT_BASE` | no | e.g. https://app.crownallstar.com (else request origin) |
| `STRAVA_API_BASE` | no | default https://www.strava.com/api/v3 |
| `CRON_SECRET` | yes | already used by kas-sync |

Without `STRAVA_CLIENT_ID/SECRET` everything still works with manual snapshots; Strava routes reply "not configured".

## Scheduling the sync

`vercel.json` has `55 16 * * *` (23:55 WIB daily). On the Vercel Hobby plan crons run at most once a day
and may fire anywhere inside that hour (23:00–23:59 WIB), still before the reset. Note: commit 783c83e
removed the kas-sync Vercel cron without a stated reason, so do not rely on Vercel alone. Backup from the
Oracle VPS (not installed yet):

```bash
# once, on the VPS (ubuntu, TZ=UTC): header file with the secret, readable only by ubuntu
mkdir -p ~/.secrets ~/logs && umask 077 && read -rsp 'CRON_SECRET: ' S && printf 'Authorization: Bearer %s\n' "$S" > ~/.secrets/crown-cron-auth.header && unset S && chmod 600 ~/.secrets/crown-cron-auth.header
# crontab -e   (UTC times: every 3 h + 16:50 UTC = 23:50 WIB Sunday-safe final run)
0 */3 * * * curl -fsS -m 290 -H @/home/ubuntu/.secrets/crown-cron-auth.header https://app.crownallstar.com/api/cron/strava-sync >> /home/ubuntu/logs/strava-sync.log 2>&1
50 16 * * * curl -fsS -m 290 -H @/home/ubuntu/.secrets/crown-cron-auth.header https://app.crownallstar.com/api/cron/strava-sync >> /home/ubuntu/logs/strava-sync.log 2>&1
```

Request budget: ~10 athletes × ≤3 calls per run → 9 runs/day ≈ 270 calls, far below 2,000/day.

## One-time setup after deploy

1. Create the app at https://www.strava.com/settings/api: Authorization Callback Domain = `app.crownallstar.com`.
   Upgrade athlete capacity to 10 in the API Settings dashboard.
2. Set the env vars above in Vercel (Production), redeploy.
3. Register the webhook:
   `node --env-file=<file with STRAVA_* vars> scripts/strava-webhook-subscribe.mjs create https://app.crownallstar.com`
   (`view` / `delete <id>` to manage). Check: `curl 'https://app.crownallstar.com/api/strava/webhook?hub.mode=subscribe&hub.verify_token=<token>&hub.challenge=x'` → `{"hub.challenge":"x"}`.
4. Open `/dashboard/lari`, tick consent, "Hubungkan Strava". Invite up to 9 more runners.
5. Every Monday an admin pastes the "Last Week" tab for everyone else.
