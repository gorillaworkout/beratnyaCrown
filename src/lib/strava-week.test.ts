import assert from "node:assert/strict";
import test from "node:test";
import { isValidWeekKey, lastWeekKey, reminderStatus, shiftWeekKey, weekKeyOf, weekKeyOfDate, weekRange, weekStartOfKey } from "./strava-week.ts";

test("event week: 2026-W49 = Mon 30 Nov – Sun 6 Dec 2026", () => {
  assert.equal(weekKeyOfDate("2026-12-01"), "2026-W49");
  assert.deepEqual(weekRange("2026-W49"), { start: "2026-11-30", end: "2026-12-06" });
});

test("Sun 23:59 WIB stays in the week, Mon 00:00 WIB starts the next", () => {
  // Sun 2026-12-06 23:59:59 WIB = 16:59:59 UTC
  assert.equal(weekKeyOf(new Date("2026-12-06T16:59:59Z")), "2026-W49");
  // Mon 2026-12-07 00:00:00 WIB = Sun 17:00:00 UTC (still Sunday in UTC!)
  assert.equal(weekKeyOf(new Date("2026-12-06T17:00:00Z")), "2026-W50");
  // Mon 2026-11-30 00:00 WIB = Sun 29 Nov 17:00 UTC
  assert.equal(weekKeyOf(new Date("2026-11-29T17:00:00Z")), "2026-W49");
  assert.equal(weekKeyOf(new Date("2026-11-29T16:59:59Z")), "2026-W48");
});

test("ISO year boundaries", () => {
  assert.equal(weekKeyOfDate("2026-12-31"), "2026-W53"); // 2026 has 53 ISO weeks (Thu 1 Jan 2026)
  assert.equal(weekKeyOfDate("2027-01-03"), "2026-W53");
  assert.equal(weekKeyOfDate("2027-01-04"), "2027-W01");
  assert.equal(weekKeyOfDate("2025-12-29"), "2026-W01");
  assert.equal(weekStartOfKey("2026-W01"), "2025-12-29");
  assert.equal(shiftWeekKey("2026-W53", 1), "2027-W01");
  assert.equal(shiftWeekKey("2027-W01", -1), "2026-W53");
});

test("week key validation", () => {
  assert.ok(isValidWeekKey("2026-W49"));
  assert.ok(isValidWeekKey("2026-W53"));
  assert.ok(!isValidWeekKey("2027-W53")); // 2027 has 52 weeks
  assert.ok(!isValidWeekKey("2026-W00"));
  assert.ok(!isValidWeekKey("2026-49"));
  assert.ok(!isValidWeekKey(49));
});

test("last week + reminder on Monday/Tuesday only when missing", () => {
  const monMorning = new Date("2026-12-07T02:00:00Z"); // Mon 09:00 WIB
  assert.equal(lastWeekKey(monMorning), "2026-W49");
  assert.deepEqual(reminderStatus(monMorning, new Set()), { week: "2026-W49", missing: true, remind: true, daysLeft: 7 });
  assert.equal(reminderStatus(monMorning, new Set(["2026-W49"])).remind, false);
  const tue = new Date("2026-12-08T02:00:00Z");
  assert.equal(reminderStatus(tue, new Set()).remind, true);
  const wed = new Date("2026-12-09T02:00:00Z");
  assert.deepEqual(reminderStatus(wed, new Set()), { week: "2026-W49", missing: true, remind: false, daysLeft: 5 });
  // Sunday 23:59 WIB: "last week" is still W48
  assert.equal(lastWeekKey(new Date("2026-12-06T16:59:00Z")), "2026-W48");
});

test("weeks before the season start are not reported missing", () => {
  // Sat 2026-12-05 WIB: last week = 2026-W48, season starts 2026-W49
  const now = new Date("2026-12-05T10:00:00Z");
  assert.equal(reminderStatus(now, new Set(), undefined, "2026-W49").missing, false);
  assert.equal(reminderStatus(now, new Set(), undefined, "2026-W48").missing, true);
  assert.equal(reminderStatus(now, new Set()).missing, true);
});
