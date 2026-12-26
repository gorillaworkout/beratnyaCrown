import assert from "node:assert/strict";
import test from "node:test";
import { parseWeekQuery, todayTrainingText, weekScheduleText } from "./telegram-week.ts";

const TODAY = "2027-01-04"; // Monday
const schedules = [
  { id: "j", date: "2027-01-06", city: "Jakarta", status: "latihan", timeStart: "19:00", timeEnd: "22:00" },
  { id: "t", date: "2027-01-08", city: "Jakarta", status: "tambahan", timeStart: "18:00", timeEnd: "21:00" },
  { id: "off", date: "2027-01-09", city: "Bandung", status: "libur" },
];

test("week query", () => {
  assert.deepEqual(parseWeekQuery("/minggu"), { city: null });
  assert.deepEqual(parseWeekQuery("/minggu@CrownAllstarBot jakarta"), { city: "Jakarta" });
  assert.deepEqual(parseWeekQuery("/pekan bdg"), { city: "Bandung" });
  assert.equal(parseWeekQuery("latihan bandung minggu depan"), false);
});

test("week: stored sessions, Bandung regular days with default times, libur, events, city filter", () => {
  const text = weekScheduleText(TODAY, schedules, [{ date: "2027-01-10", name: "Kejurnas", emoji: "🏆" }], null);
  assert.match(text, /<b>Sen 4 Jan \(hari ini\)<\/b>: tidak ada latihan/);
  assert.match(text, /Rab 6 Jan: Bandung 17:30–22:00 · Jakarta 19:00–22:00|Rab 6 Jan: Jakarta 19:00–22:00 · Bandung 17:30–22:00/);
  assert.match(text, /Jum 8 Jan: Jakarta 18:00–21:00 \(tambahan\)/);
  assert.match(text, /Sab 9 Jan: libur/);
  assert.match(text, /Min 10 Jan: 🏆 Kejurnas/);
  const jkt = weekScheduleText(TODAY, schedules, [], "Jakarta");
  assert.doesNotMatch(jkt, /Bandung/);
});

test("today reminder: sessions or null", () => {
  assert.equal(todayTrainingText(TODAY, schedules, []), null);
  const wed = todayTrainingText("2027-01-06", schedules, []);
  assert.match(wed!, /Latihan hari ini.*Rab 6 Jan/s);
  assert.match(wed!, /• Jakarta 19:00–22:00 WIB/);
  assert.match(wed!, /• Bandung 17:30–22:00 WIB/);
  assert.equal(todayTrainingText("2027-01-09", schedules, []), null);
});

test("a session for some divisions shows them", async () => {
  const { todayTrainingText } = await import("./telegram-week.ts");
  const text = todayTrainingText("2026-12-26", [{ id: "g", date: "2026-12-26", status: "latihan", city: "Gabungan", timeStart: "16:00", timeEnd: "19:00", divisions: ["Coed"] }], []);
  assert.match(text ?? "", /Gabungan \(Coed\) 16:00–19:00/);
});
