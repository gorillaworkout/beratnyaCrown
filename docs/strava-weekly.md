# Catatan Lari: Strava club weekly leaderboard archive (manual)

Club: https://www.strava.com/clubs/2427630. Strava resets the club leaderboard every week at
**Sunday 23:59 WIB**. This feature keeps every week permanently by having an admin paste the leaderboard text.
No Strava API is used (the API needs a paid Strava subscription) and strava.com is never scraped.

## Week key

`weekKey` = ISO week in WIB (Asia/Jakarta): Monday 00:00 – Sunday 23:59, e.g. `2026-W49` = 30 Nov – 6 Dec 2026.
Sun 23:59:59 WIB belongs to the old week; Mon 00:00 WIB starts the new one (tested in `src/lib/strava-week.test.ts`).

## Weekly routine (editor)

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

## Saving a week from the command line

`scripts/strava-save-week.ts` saves the same document as the paste form, without the deployed app (Firebase Admin from .env / .env.local):
`node scripts/strava-save-week.ts --week 2026-W50 --file leaderboard.tsv [--map "Strava Name=<athleteId>"] [--by "Bayu"] [--save]`.
Without `--save` it only prints the preview. Known manual mapping: "Anugrah Alhamdulillah" = Zacky Anugrah gumelar.

## Leaderboard Total (season, until Kejurnas)

The top of /dashboard/lari sums every archived week per runner, from **2026-W49** (`SEASON_START_WEEK` in
`src/lib/strava-season.ts`) to the week of the next **Kejurnas** in `crown-events` (the event list on the Jadwal page,
earliest event whose name contains "Kejurnas" dated on/after the season start). No Kejurnas there yet = no end week;
add Kejurnas 2027 on the Jadwal page and the end week + countdown appear by themselves.

- Distance, runs and elevation are summed, longest run is the max, pace is weighted by distance, plus active weeks.
- A runner = the matched Crown athlete, else the Strava name. A name matched to an athlete in any week is counted
  as that athlete in weeks where it was left unmatched, so mapping a name once is enough.
- Finished weeks in the season that were never pasted are listed as missing (the total is incomplete until then).
  The running week only counts after it is pasted.
- Computed on read (`GET /api/strava/weekly?view=season`), nothing extra is stored; re-pasting a week changes the total.

## Data (Firestore project gorillatix)

`crown-strava-weekly/{weekKey}`:
`weekKey, weekStart, weekEnd, timezone: "Asia/Jakarta", clubId: "2427630", source: "manual",
entries[] {rank, name, distanceM, runs, longestM, avgPaceSPerKm, elevationM, crownAthleteId, crownName},
totals {distanceM, runs, runners}, rawText, revision, pastedBy {uid, name}, pastedAt`.

Re-paste: the old document is copied to `crown-strava-weekly/{weekKey}/revisions/{revision}` (with `archivedAt`)
in the same transaction, so raw text history is never lost.

## Who can edit

Only **editors** may paste/save/overwrite running data; every other member is read-only.

- **Server (the real gate):** `POST /api/strava/manual-snapshot` checks the verified Firebase ID token against
  env `STRAVA_EDITOR_EMAILS` (comma list, case-insensitive, `email_verified` must be true). Unset/empty = nobody
  can write (fail closed). No email is hardcoded for this feature (public repo).
- **UI:** the paste form and the "missing week" banner only show for editors.
- **Firestore rules (defense in depth):** the API writes with the Admin SDK, which bypasses rules. The rules only
  matter if a browser ever writes directly: `crown-strava-weekly` (and `revisions/`) are readable by members
  (`hasProfile() || isAdmin()`) and writable only if `crown-strava-editors/{uid}` exists. `crown-strava-editors`
  itself is closed to clients (managed in the Firebase console / Admin SDK). Allowlist doc for Bayu:
  `crown-strava-editors/{his Firebase Auth uid}` (any content, e.g. `{ note: "Catatan Lari editor" }`).

Read routes:
- `GET /api/strava/weekly` — members with a crown-athletes profile or the owner (like `hasProfile()`): list of
  weeks + missing-week status; `?week=2026-W49` returns one week (`rawText` only for editors).

## Reminder cron (check only)

`GET /api/cron/strava-reminder` with `Authorization: Bearer $CRON_SECRET` (same auth as kas-sync). It returns
`{week, missing, remind, daysLeft}` and logs a warning when last week's snapshot is missing on Mon/Tue WIB.
The app has no notification channel (no email/WA/Lark/push code), so the alert is a log line plus the amber
banner admins see on /dashboard/lari. It writes nothing and calls no external service.

`vercel.json` schedules it: `0 2 * * 1,2` = 09:00 WIB Monday and Tuesday (Vercel sends `Authorization: Bearer
$CRON_SECRET` automatically). Commit 783c83e had removed the kas-sync cron without a stated reason; kas-sync was
not re-added.

Alternative / backup: Oracle VPS crontab (VPS clock is UTC). Create the header file once without echoing the secret:
```bash
mkdir -p ~/.secrets ~/logs && umask 077 && read -rsp 'CRON_SECRET: ' S && printf 'Authorization: Bearer %s\n' "$S" > ~/.secrets/crown-cron-auth.header && unset S && chmod 600 ~/.secrets/crown-cron-auth.header
```
```
0 2 * * 1,2 curl -fsS -m 60 -H @/home/ubuntu/.secrets/crown-cron-auth.header https://app.crownallstar.com/api/cron/strava-reminder >> /home/ubuntu/logs/strava-reminder.log 2>&1
```

## Deploy

1. Vercel env (Production): `STRAVA_EDITOR_EMAILS=<Bayu's login email>`; `CRON_SECRET` must exist (kas-sync used it).
2. Create `crown-strava-editors/<Bayu uid>` (Firebase console or Admin SDK).
3. Back up the live rules, then from the Mac: `firebase deploy --only firestore:rules --project gorillatix`.
4. Merge the PR → Vercel deploys (cron included).
