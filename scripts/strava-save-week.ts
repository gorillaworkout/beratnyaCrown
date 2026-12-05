// Saves one week of the Strava club leaderboard (text copied or read from the "Last Week" tab) to
// crown-strava-weekly/{weekKey}, same document shape and revision history as POST /api/strava/manual-snapshot.
//
//   node scripts/strava-save-week.ts --week 2026-W50 --file /path/leaderboard.tsv            preview only
//   node scripts/strava-save-week.ts --week 2026-W50 --file /path/leaderboard.tsv --save     write
//   --map "Anugrah Alhamdulillah=<crown-athletes id>"   force a match (repeatable); "--map Name=" keeps the name only
//   --by "Bayu"                                          shown as "ditempel oleh" (default: script)
// Run from the repo root (reads .env and .env.local for the Firebase Admin credentials).
import fs from "node:fs";
import dotenv from "dotenv";
import { cert, initializeApp } from "firebase-admin/app";
import { FieldValue, getFirestore } from "firebase-admin/firestore";
import { buildEntries, parseLeaderboardText, totals } from "../src/lib/strava-manual.ts";
import { CLUB_ID, CLUB_TIMEZONE, isValidWeekKey, lastWeekKey, weekRange } from "../src/lib/strava-week.ts";

const args = process.argv.slice(2);
const opt = (name: string) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const weekKey = opt("--week") ?? lastWeekKey();
const file = opt("--file");
const save = args.includes("--save");
const by = opt("--by") ?? "script";
const maps = args.flatMap((a, i) => (a === "--map" ? [args[i + 1]] : []));
if (!isValidWeekKey(weekKey) || !file) {
  console.error("Usage: node scripts/strava-save-week.ts --week YYYY-Www --file leaderboard.tsv [--map 'Name=athleteId'] [--by name] [--save]");
  process.exit(1);
}

const env = Object.assign({}, ...[".env", ".env.local"].filter((f) => fs.existsSync(f)).map((f) => dotenv.parse(fs.readFileSync(f))));
initializeApp({ credential: cert({ projectId: env.NEXT_PUBLIC_FIREBASE_PROJECT_ID, clientEmail: env.FIREBASE_CLIENT_EMAIL, privateKey: String(env.FIREBASE_PRIVATE_KEY).replace(/\\n/g, "\n") }) });
const db = getFirestore();

const text = fs.readFileSync(file, "utf8");
const parsed = parseLeaderboardText(text);
const athletes = (await db.collection("crown-athletes").get()).docs
  .map((d) => ({ id: d.id, name: String(d.data().name ?? "").trim(), stravaName: typeof d.data().stravaName === "string" ? d.data().stravaName : undefined }))
  .filter((a) => a.name);
const overrides: Record<string, string | null> = {};
for (const m of maps) {
  const [name, id] = m.split("=");
  if (id && !athletes.some((a) => a.id === id)) throw new Error(`--map: unknown athlete id ${id}`);
  overrides[name.trim()] = id ? id.trim() : null;
}
const entries = buildEntries(parsed.rows, athletes, overrides);
const sum = totals(entries);
const { start, end } = weekRange(weekKey);

console.log(`${weekKey} (${start} – ${end}): ${entries.length} pelari, ${(sum.distanceM / 1000).toFixed(1)} km, ${sum.runs} lari`);
if (parsed.skipped.length) console.log("Dilewati:", parsed.skipped);
for (const e of entries) console.log(`${String(e.rank).padStart(2)}. ${e.name} – ${(e.distanceM / 1000).toFixed(1)} km, ${e.runs} lari -> ${e.crownName ?? "(nama Strava saja)"}`);

if (!save) { console.log("\nPreview saja. Tambah --save untuk menyimpan."); process.exit(0); }
if (!entries.length) throw new Error("Tidak ada baris terbaca, tidak disimpan.");

const ref = db.collection("crown-strava-weekly").doc(weekKey);
const revision = await db.runTransaction(async (tx) => {
  const prev = await tx.get(ref);
  const prevRevision = prev.exists ? Number(prev.data()?.revision ?? 1) : 0;
  if (prev.exists) tx.set(ref.collection("revisions").doc(String(prevRevision)), { ...prev.data(), archivedAt: FieldValue.serverTimestamp() });
  tx.set(ref, {
    weekKey, weekStart: start, weekEnd: end, timezone: CLUB_TIMEZONE, clubId: CLUB_ID, source: "manual",
    entries, totals: sum, rawText: text, revision: prevRevision + 1,
    pastedBy: { uid: "script", name: by }, pastedAt: FieldValue.serverTimestamp(),
  });
  return prevRevision + 1;
});
console.log(`\nTersimpan: crown-strava-weekly/${weekKey}, versi ${revision}.`);
