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

Only **admins** may paste/save/overwrite running data; every other member is read-only. Admin = the owner email
or `role: "admin"` in `crown-athletes`, the same rule as `requireAdmin` (server-auth) and `isAdmin()` (firestore.rules).

- **Server (the real gate):** `POST /api/strava/manual-snapshot` verifies the Firebase ID token and checks admin.
- **UI:** the paste form and the "missing week" banner only show for admins.
- **Firestore rules (defense in depth):** the API writes with the Admin SDK, which bypasses rules. The rules only
  matter if a browser ever writes directly: `crown-strava-weekly` (and `revisions/`) are readable by members
  (`hasProfile() || isAdmin()`) and writable only if `crown-strava-editors/{uid}` exists. `crown-strava-editors`
  itself is closed to clients (managed in the Firebase console / Admin SDK). Allowlist doc for Bayu:
  `crown-strava-editors/{his Firebase Auth uid}` (any content, e.g. `{ note: "Catatan Lari editor" }`).

Read routes:
- `GET /api/strava/weekly` — members with a crown-athletes profile or the owner (like `hasProfile()`): list of
  weeks + missing-week status; `?week=2026-W49` returns one week (`rawText` only for admins).

## Automatic save by a scheduled Claude job (ingest key)

So the weekly paste does not depend on anyone's laptop, a scheduled Claude cloud session can read Strava's
"Last Week" tab (TinyFish browser profile "Strava Crown", signed in by Bayu) and save it through the same route:
`POST /api/strava/manual-snapshot` with header `x-strava-ingest-key: $STRAVA_INGEST_KEY` instead of a Firebase ID token.

- `STRAVA_INGEST_KEY` (Vercel env, Production, 32+ random chars, e.g. `openssl rand -hex 32`). Unset = the header is
  always refused. The same value is saved as a network secret for `app.crownallstar.com` in the Claude cloud
  environment, so it never appears in chat or code.
- The key can only preview and add a week that is **not saved yet** (409 if it exists, never overwrites) and refuses
  text with unreadable rows (422). It cannot read anything else and cannot delete. Saved as
  `pastedBy {uid: "claude-ingest", name: "Claude (otomatis)"}`; admins can re-paste/overwrite as usual.
- If the Strava sign-in in the TinyFish profile expires the job fails, the Telegram reminder still fires on Mon/Tue,
  and Bayu signs in again in the profile.

## Reminder cron (Telegram + banner)

`GET /api/cron/strava-reminder` with `Authorization: Bearer $CRON_SECRET` (same auth as kas-sync). It reads
Firestore only (never writes) and returns `{week, missing, remind, daysLeft, telegram}`. When last week's snapshot
is missing on Mon/Tue WIB, the Telegram bot posts to the admin group: week, period, the Sunday 23:59 WIB deadline
and the link to /dashboard/lari. `telegram` is `null` (nothing to send), `{status: "sent"}`, `{status: "skipped"}`
(env not set yet: only a log line) or `{status: "failed"}` (the cron answers 502 so it shows up in Vercel's cron logs).
Admins also see a large banner on /dashboard/lari (amber, red in the last 2 days) with a "Tempel sekarang" button
that opens the paste tab for that week. Mon and Tue both send if the week is still missing.

The sender is generic: `sendTelegramMessage({ text, chatId?, html?, silent? })` in `src/lib/telegram.ts`
(never throws, never logs the token). A future reminder (e.g. athlete birthdays) only needs its own message text
and cron; pass `chatId` to post to another group.

### Telegram setup (admin, once)

1. In Telegram open **@BotFather** → `/newbot` → pick a name and a username ending in `bot`. BotFather replies with the
   token (`123456789:AA...`). Keep it secret.
2. Add the bot to the admin group. (Optional: BotFather → `/setprivacy` → Disable is not needed, the bot only sends.)
3. Send any message in the group, then open `https://api.telegram.org/bot<TOKEN>/getUpdates` in a browser and copy
   `message.chat.id` (a negative number, supergroups start with `-100`). Empty result: send another message, or
   remove and re-add the bot.
4. Vercel → project → Settings → Environment Variables (Production): `TELEGRAM_BOT_TOKEN` and `TELEGRAM_ADMIN_CHAT_ID`,
   then redeploy.
5. Test: `curl -H "Authorization: Bearer $CRON_SECRET" https://app.crownallstar.com/api/cron/strava-reminder`
   (sends only on Mon/Tue when a week is missing).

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

1. Vercel env (Production): `CRON_SECRET` must exist (kas-sync used it). `STRAVA_EDITOR_EMAILS` is no longer read.
   For the Telegram reminder: `TELEGRAM_BOT_TOKEN`, `TELEGRAM_ADMIN_CHAT_ID` (see Telegram setup above).
   For the automatic save: `STRAVA_INGEST_KEY` (see above).
2. Create `crown-strava-editors/<uid>` only if a browser should ever write directly (Firebase console or Admin SDK).
3. Back up the live rules, then from the Mac: `firebase deploy --only firestore:rules --project gorillatix`.
4. Merge the PR → Vercel deploys (cron included).
