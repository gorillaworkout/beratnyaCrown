import assert from "node:assert/strict";
import test from "node:test";
import type { WeeklyEntry } from "./strava-manual.ts";
import { aggregateSeason, daysUntil, seasonEnd, seasonSummary, seasonWeekNumber, weeksBetween } from "./strava-season.ts";

const e = (name: string, km: number, runs: number, extra: Partial<WeeklyEntry> = {}): WeeklyEntry => ({
  rank: 0, name, distanceM: km * 1000, runs, longestM: km * 500, avgPaceSPerKm: 360, elevationM: 10, crownAthleteId: null, crownName: null, ...extra,
});

test("season end = week of the next Kejurnas on/after the season start", () => {
  const events = [
    { name: "Kejurda", date: "2027-05-30" },
    { name: "Kejurnas", date: "2026-07-26" }, // before the season, ignored
    { name: "Kejurnas 2027", date: "2027-07-25" },
    { name: "Kejurnas 2028", date: "2028-07-30" },
  ];
  assert.deepEqual(seasonEnd(events), { week: "2027-W29", date: "2027-07-25", name: "Kejurnas 2027" });
  assert.equal(seasonEnd([{ name: "Kejurnas", date: "2026-07-26" }]), null);
  assert.equal(seasonEnd([{ name: "Kejurnas", date: 123 }]), null);
});

test("weeksBetween crosses the year boundary", () => {
  assert.deepEqual(weeksBetween("2026-W52", "2027-W02"), ["2026-W52", "2026-W53", "2027-W01", "2027-W02"]);
  assert.deepEqual(weeksBetween("2026-W50", "2026-W49"), []);
});

test("sums per runner across weeks, sorted by distance", () => {
  const rows = aggregateSeason([
    { weekKey: "2026-W49", entries: [e("Bayu D.", 20, 3), e("Rina S.", 30, 4)] },
    { weekKey: "2026-W50", entries: [e("Bayu D.", 25, 4, { longestM: 15000 })] },
  ], "2026-W49", null);
  assert.deepEqual(rows.map((r) => [r.rank, r.name, r.distanceM, r.runs, r.weeks]), [[1, "Bayu D.", 45000, 7, 2], [2, "Rina S.", 30000, 4, 1]]);
  assert.equal(rows[0].longestM, 15000);
  assert.equal(rows[0].elevationM, 20);
});

test("ignores weeks outside the season", () => {
  const rows = aggregateSeason([
    { weekKey: "2026-W48", entries: [e("Bayu D.", 99, 9)] },
    { weekKey: "2026-W49", entries: [e("Bayu D.", 10, 1)] },
    { weekKey: "2027-W30", entries: [e("Bayu D.", 99, 9)] },
  ], "2026-W49", "2027-W29");
  assert.equal(rows[0].distanceM, 10000);
});

test("matched athlete wins over name, and links unmatched weeks with the same name", () => {
  const rows = aggregateSeason([
    { weekKey: "2026-W49", entries: [e("Bayu D.", 10, 1)] },
    { weekKey: "2026-W50", entries: [e("bayu d.", 10, 1, { crownAthleteId: "a1", crownName: "Bayu Darmawan" })] },
    { weekKey: "2026-W51", entries: [e("Bayu Darmawan", 10, 1, { crownAthleteId: "a1", crownName: "Bayu Darmawan" })] },
  ], "2026-W49", null);
  assert.equal(rows.length, 1);
  assert.deepEqual([rows[0].crownAthleteId, rows[0].crownName, rows[0].distanceM, rows[0].weeks], ["a1", "Bayu Darmawan", 30000, 3]);
});

test("pace is weighted by distance; missing pace is skipped", () => {
  const rows = aggregateSeason([
    { weekKey: "2026-W49", entries: [e("A", 10, 1, { avgPaceSPerKm: 300 })] },
    { weekKey: "2026-W50", entries: [e("A", 30, 1, { avgPaceSPerKm: 400 })] },
    { weekKey: "2026-W51", entries: [e("A", 5, 1, { avgPaceSPerKm: null })] },
  ], "2026-W49", null);
  assert.equal(rows[0].avgPaceSPerKm, 375);
});

test("equal distance and runs share a rank", () => {
  const rows = aggregateSeason([{ weekKey: "2026-W49", entries: [e("A", 10, 2), e("B", 10, 2), e("C", 5, 1)] }], "2026-W49", null);
  assert.deepEqual(rows.map((r) => r.rank), [1, 1, 3]);
});

test("summary lists finished weeks that were never pasted, not the running week", () => {
  const s = seasonSummary([
    { weekKey: "2026-W49", entries: [e("A", 10, 1)] },
    { weekKey: "2026-W51", entries: [e("A", 5, 1)] },
  ], { endWeek: null, lastFinishedWeek: "2026-W52" });
  assert.deepEqual(s.missingWeeks, ["2026-W50", "2026-W52"]);
  assert.deepEqual(s.countedWeeks, ["2026-W49", "2026-W51"]);
  assert.deepEqual(s.totals, { distanceM: 15000, runs: 2, runners: 1 });
  // before the first week is over nothing is missing yet
  assert.deepEqual(seasonSummary([], { endWeek: null, lastFinishedWeek: "2026-W48" }).missingWeeks, []);
  // after Kejurnas only weeks up to the end count
  assert.deepEqual(seasonSummary([], { endWeek: "2026-W50", lastFinishedWeek: "2027-W10" }).missingWeeks, ["2026-W49", "2026-W50"]);
});

test("daysUntil", () => {
  assert.equal(daysUntil("2026-12-05", "2026-12-05"), 0);
  assert.equal(daysUntil("2026-12-05", "2027-01-01"), 27);
  assert.equal(daysUntil("2026-12-05", "2026-12-01"), -4);
});

test("seasonWeekNumber counts from the season start, across the year boundary", () => {
  assert.equal(seasonWeekNumber("2026-W49"), 1);
  assert.equal(seasonWeekNumber("2026-W53"), 5);
  assert.equal(seasonWeekNumber("2027-W01"), 6);
  assert.equal(seasonWeekNumber("2026-W48"), 0);
});

test("each season row carries its weekly history, oldest week first", () => {
  const e = (name: string, km: number, rank: number) => ({ rank, name, distanceM: km * 1000, runs: 1, longestM: km * 1000, avgPaceSPerKm: 600, elevationM: 0, crownAthleteId: null, crownName: null });
  const rows = aggregateSeason([
    { weekKey: "2026-W50", entries: [e("Mira", 10, 1)] },
    { weekKey: "2026-W49", entries: [e("Mira", 23, 1), e("Deszra", 9, 2)] },
  ], "2026-W49", null);
  assert.deepEqual(rows[0].history.map((h) => [h.weekKey, h.distanceM, h.rank]), [["2026-W49", 23000, 1], ["2026-W50", 10000, 1]]);
  assert.equal(rows[1].history.length, 1);
});
