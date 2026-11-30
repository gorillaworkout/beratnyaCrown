# Catatan Lari: Strava club weekly leaderboard archive (manual)

Club: https://www.strava.com/clubs/2427630. Strava resets the club leaderboard every week at
**Sunday 23:59 WIB**. This feature keeps every week permanently by having an admin paste the leaderboard text.
No Strava API is used (the API needs a paid Strava subscription) and strava.com is never scraped.

## Week key

`weekKey` = ISO week in WIB (Asia/Jakarta): Monday 00:00 – Sunday 23:59, e.g. `2026-W49` = 30 Nov – 6 Dec 2026.
Sun 23:59:59 WIB belongs to the old week; Mon 00:00 WIB starts the new one (tested in `src/lib/strava-week.test.ts`).

## Weekly routine (admin)

1. **Every Monday** (or before Sunday 23:59 WIB at the latest) open Strava → club → Leaderboard → tab **"Last Week"**.
   That tab only shows the previous week, so it is available for **about one week after the reset**. After the
   next Sunday 23:59 WIB reset it is gone for good and cannot be recovered.
2. Select the table from rank 1 to the last row, copy, and open **/dashboard/lari** ("Catatan Lari" in the sidebar).
3. Paste. The week defaults to last week; use the arrows to pick another week.
4. **Cek dulu** (preview): check the rows, totals, skipped text, and the "Atlet Crown" column. Change a mapping in the
   dropdown if needed (pick "tidak dicocokkan" to keep the name only).
5. **Simpan**. If the week already exists you are asked to confirm; the previous version is kept as history.

The event starts Tue 2026-12-01, so the first snapshot is **2026-W49, pasted on Mon 2026-12-07**.

Parser tolerates: tab-separated rows, one cell per line (typical browser copy), space-separated lines, units or
pace on their own line (`42,5` + `km`, `5:32` + `/km`), `42.5` / `42,5`, `1,234 m` / `1.234 m`, km/mi, m/ft,
`--` for empty pace/elevation, English or Indonesian headers, avatar-initial cells, non-breaking spaces.
It never invents rows: anything it cannot read is listed as skipped.

Name mapping (optional): Strava shows "First L.". It is matched to `crown-athletes.name` only when exactly one
athlete fits (or an athlete has an optional `stravaName` field). Unmatched names are saved as typed.

## Data (Firestore project gorillatix)

`crown-strava-weekly/{weekKey}`:
`weekKey, weekStart, weekEnd, timezone: "Asia/Jakarta", clubId: "2427630", source: "manual",
entries[] {rank, name, distanceM, runs, longestM, avgPaceSPerKm, elevationM, crownAthleteId, crownName},
totals {distanceM, runs, runners}, rawText, revision, pastedBy {uid, name}, pastedAt`.

Re-paste: the old document is copied to `crown-strava-weekly/{weekKey}/revisions/{revision}` (with `archivedAt`)
in the same transaction, so raw text history is never lost.

Access goes through API routes with the Firebase ID token, so **no Firestore rules deploy is required**
(collections without a rule are denied to clients by default):
- `POST /api/strava/manual-snapshot` — admins only (`requireAdmin`, same as savings): preview / `save: true`.
- `GET /api/strava/weekly` — members with a crown-athletes profile or the owner (like `hasProfile()`): list of
  weeks + missing-week status; `?week=2026-W49` returns one week (`rawText` only for admins).

Optional rules diff (documentation only; deploy from the Mac after backing up the live rules):
```diff
+    // Catatan Lari: server-only (firebase-admin via /api/strava/*)
+    match /crown-strava-weekly/{doc=**} { allow read, write: if false; }
     match /crown-counters/{doc}    { allow read, write: if false; }
```

## Reminder cron (check only)

`GET /api/cron/strava-reminder` with `Authorization: Bearer $CRON_SECRET` (same auth as kas-sync). It returns
`{week, missing, remind, daysLeft}` and logs a warning when last week's snapshot is missing on Mon/Tue WIB.
The app has no notification channel (no email/WA/Lark/push code), so the alert is a log line plus the amber
banner admins see on /dashboard/lari. It writes nothing and calls no external service.

Not installed. Commit 783c83e ("hapus cron kas-sync dari vercel.json") removed the kas-sync Vercel cron
(daily `30 1 * * *`) without a stated reason, so choose one:

Vercel (`vercel.json`; 02:00 UTC = 09:00 WIB, Monday and Tuesday; fine on Hobby):
```json
"crons": [{ "path": "/api/cron/strava-reminder", "schedule": "0 2 * * 1,2" }]
```

Oracle VPS crontab (VPS clock is UTC). Create the header file once without echoing the secret:
```bash
mkdir -p ~/.secrets ~/logs && umask 077 && read -rsp 'CRON_SECRET: ' S && printf 'Authorization: Bearer %s\n' "$S" > ~/.secrets/crown-cron-auth.header && unset S && chmod 600 ~/.secrets/crown-cron-auth.header
```
```
0 2 * * 1,2 curl -fsS -m 60 -H @/home/ubuntu/.secrets/crown-cron-auth.header https://app.crownallstar.com/api/cron/strava-reminder >> /home/ubuntu/logs/strava-reminder.log 2>&1
```

## Deploy

1. Merge the PR → Vercel deploys. Env: only `CRON_SECRET` (already used by kas-sync) for the cron; nothing else.
2. Optional: rules diff above; optional: one of the cron options.
