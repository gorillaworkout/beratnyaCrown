import assert from "node:assert/strict";
import test from "node:test";
import { buildEntries, matchAthlete, parseLeaderboardText, parseLocaleNumber, totals } from "./strava-manual.ts";

test("locale numbers", () => {
  assert.equal(parseLocaleNumber("42.5"), 42.5);
  assert.equal(parseLocaleNumber("42,5"), 42.5);
  assert.equal(parseLocaleNumber("1,234"), 1234);
  assert.equal(parseLocaleNumber("1,234.5"), 1234.5);
  assert.equal(parseLocaleNumber("1.234,5"), 1234.5);
});

test("tab-separated rows (copied table)", () => {
  const text = "Rank\tAthlete\tDistance\tRuns\tLongest\tAvg. Pace\tElev. Gain\n1\tBayu D.\t42.5 km\t5\t12.3 km\t5:32 /km\t120 m\n2\tSiti A.\t30,1 km\t3\t15,0 km\t6:05 /km\t1,020 m\n3\tJoko W.\t5.0 km\t1\t5.0 km\t--\t--\n";
  const { rows } = parseLeaderboardText(text);
  assert.equal(rows.length, 3);
  assert.deepEqual(rows[0], { rank: 1, name: "Bayu D.", distanceM: 42500, runs: 5, longestM: 12300, avgPaceSPerKm: 332, elevationM: 120 });
  assert.equal(rows[1].distanceM, 30100);
  assert.equal(rows[1].elevationM, 1020);
  assert.equal(rows[2].avgPaceSPerKm, null);
  assert.equal(rows[2].elevationM, 0);
});

test("one cell per line (copied from the web page), with avatar initials noise", () => {
  const text = `Last Week\nRank\nAthlete\nDistance\nRuns\nLongest\nAvg. Pace\nElev. Gain\n1\nBD\nBayu D.\n42.5 km\n5\n12.3 km\n5:32 /km\n120 m\n2\nPutri Ayu L.\n21.1 km\n2\n21.1 km\n6:10 /km\n35 m\n`;
  const { rows, skipped } = parseLeaderboardText(text);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].name, "Bayu D.");
  assert.equal(rows[0].rank, 1);
  assert.equal(rows[1].name, "Putri Ayu L.");
  assert.equal(rows[1].rank, 2);
  assert.equal(rows[1].avgPaceSPerKm, 370);
  assert.ok(skipped.includes("BD"));
});

test("space-separated single lines and miles/feet", () => {
  const { rows } = parseLeaderboardText("1 Bayu D. 26.2 mi 3 13.1 mi 8:00 /mi 328 ft\n2. Ana B. 10 km 1 10 km 1:00:00 /km 0 m");
  assert.equal(rows.length, 2);
  assert.equal(rows[0].distanceM, 42165);
  assert.equal(rows[0].elevationM, 100);
  assert.equal(rows[0].avgPaceSPerKm, 298);
  assert.equal(rows[1].name, "Ana B.");
  assert.equal(rows[1].avgPaceSPerKm, 3600);
});

test("garbage text gives no rows (never invents data)", () => {
  const { rows, skipped } = parseLeaderboardText("hello world\nnothing here");
  assert.equal(rows.length, 0);
  assert.ok(skipped.length > 0);
});

const athletes = [
  { id: "a1", name: "Bayu Darmawan" },
  { id: "a2", name: "Putri Ayu Lestari" },
  { id: "a3", name: "Siti Aminah" },
  { id: "a4", name: "Siti Anisa" },
  { id: "a5", name: "Joko Widodo", stravaName: "JW Runner" },
];

test("name matching: First L., exact, explicit stravaName, ambiguous -> null", () => {
  assert.equal(matchAthlete("Bayu D.", athletes), "a1");
  assert.equal(matchAthlete("bayu d", athletes), "a1");
  assert.equal(matchAthlete("Putri Ayu L.", athletes), "a2");
  assert.equal(matchAthlete("Putri L.", athletes), "a2");
  assert.equal(matchAthlete("Siti A.", athletes), null); // ambiguous
  assert.equal(matchAthlete("Siti Aminah", athletes), "a3");
  assert.equal(matchAthlete("JW Runner", athletes), "a5");
  assert.equal(matchAthlete("Unknown X.", athletes), null);
});

test("units/pace in separate cells, Indonesian headers, dotted thousands elevation", () => {
  const text = "Peringkat\nAtlet\nJarak\nLari\nTerpanjang\nRata-Rata Laju\nPeningkatan Elev.\n1\nBayu D.\n42,5\nkm\n5\n12,3\nkm\n5:32\n/km\n1.234\nm\n";
  const { rows } = parseLeaderboardText(text);
  assert.deepEqual(rows, [{ rank: 1, name: "Bayu D.", distanceM: 42500, runs: 5, longestM: 12300, avgPaceSPerKm: 332, elevationM: 1234 }]);
});

test("non-breaking spaces and CRLF from browsers", () => {
  const { rows } = parseLeaderboardText("1\tBayu D.\t42.5\u00a0km\t5\t12.3\u00a0km\t5:32\u00a0/km\t120\u00a0m\r\n");
  assert.equal(rows.length, 1);
  assert.equal(rows[0].distanceM, 42500);
});

test("buildEntries maps optional names, honours overrides, keeps unmatched", () => {
  const { rows } = parseLeaderboardText("1\tBayu D.\t42.5 km\t5\t12.3 km\t5:32 /km\t120 m\n2\tSiti A.\t30 km\t3\t15 km\t6:00 /km\t20 m\n3\tRandom R.\t5 km\t1\t5 km\t--\t--");
  const e = buildEntries(rows, athletes, { "Siti A.": "a4", "Bayu D.": null, "Random R.": "nope" });
  assert.deepEqual(e.map((x) => [x.name, x.crownAthleteId, x.crownName]), [["Bayu D.", null, null], ["Siti A.", "a4", "Siti Anisa"], ["Random R.", null, null]]);
  assert.equal(buildEntries(rows, athletes)[0].crownAthleteId, "a1");
  assert.deepEqual(totals(e), { distanceM: 77500, runs: 9, runners: 3 });
});

test("matches full names of different length, only when exactly one athlete fits", () => {
  const athletes = [
    { id: "mira", name: "Mira" },
    { id: "fat", name: "fatikha resmadisty alviantina rossy" },
    { id: "mei", name: "Meiselia Adetari Rahmah" },
    { id: "ren", name: "Renaldy Hardyanto" },
    { id: "rd", name: "Raden Dani Trisnadi" },
    { id: "re", name: "Raden Estha" },
    { id: "zak", name: "Zacky Anugrah gumelar" },
  ];
  assert.equal(matchAthlete("Mira Nurhasanah", athletes), "mira");
  assert.equal(matchAthlete("fatikha resma", athletes), "fat");
  assert.equal(matchAthlete("meiselia adetari", athletes), "mei");
  assert.equal(matchAthlete("Renaldy Hardyant", athletes), "ren");
  assert.equal(matchAthlete("Raden", athletes), null); // two Radens
  assert.equal(matchAthlete("Anugrah Alhamdulillah", athletes), null); // first word differs
  assert.equal(matchAthlete("Mia Aulia", athletes), null);
  assert.equal(matchAthlete("Renaldy Ha", athletes), null); // cut-off word shorter than 3 letters
});
