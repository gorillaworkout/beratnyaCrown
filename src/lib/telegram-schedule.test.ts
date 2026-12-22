import assert from "node:assert/strict";
import test from "node:test";
import { CANCEL_DATA, decodeAction, defaultTimes, encodeAction, parseScheduleCommand, planAction, type Action, type ScheduleDoc } from "./telegram-schedule.ts";

const TODAY = "2026-12-21"; // Monday
const athletes = [
  { id: "a", city: "Jakarta" }, { id: "b", city: "Jakarta" }, { id: "c", city: "Bandung" },
  { id: "d", city: "" }, { id: "e", city: "Jakarta", kasExempt: true }, { id: "f", city: "Bandung", vakum: true },
];
const plan = (action: Action, schedules: ScheduleDoc[] = [], events: string[] = []) =>
  planAction({ action, today: TODAY, schedules, eventDates: new Set(events), athletes, by: "Bayu" });

test("parse: intent, city, weekday, time range", () => {
  assert.deepEqual(parseScheduleCommand("latihan jakarta tambahan sabtu 19:00-22:00", TODAY),
    { intent: "tambahan", city: "Jakarta", date: "2026-12-26", timeStart: "19:00", timeEnd: "22:00", ignored: false });
  const libur = parseScheduleCommand("/jadwal libur bandung besok", TODAY);
  assert.equal(libur.intent, "libur"); assert.equal(libur.city, "Bandung"); assert.equal(libur.date, "2026-12-22");
});

test("parse: missing intent is asked, ordinary chat ignored, mention stripped", () => {
  const p = parseScheduleCommand("@CrownAllstarBot latihan jakarta tambahan", TODAY);
  assert.equal(p.intent, "tambahan"); assert.equal(p.date, null);
  assert.equal(parseScheduleCommand("latihan jakarta 27/12", TODAY).intent, null);
  assert.equal(parseScheduleCommand("selamat pagi semua", TODAY).ignored, true);
});

test("parse: dates", () => {
  const d = (s: string) => parseScheduleCommand(`latihan jakarta ${s}`, TODAY).date;
  assert.equal(d("hari ini"), "2026-12-21");
  assert.equal(d("lusa"), "2026-12-23");
  assert.equal(d("senin"), "2026-12-21");
  assert.equal(d("sabtu depan"), "2027-01-02");
  assert.equal(d("27/12"), "2026-12-27");
  assert.equal(d("5 jan"), "2027-01-05"); // already passed this year -> next year
  assert.equal(d("2027-02-30"), null);
  assert.equal(parseScheduleCommand("latihan jakarta tambahan rabu jam 20", TODAY).timeStart, "20:00");
});

test("default times follow the Jadwal page", () => {
  assert.deepEqual(defaultTimes("2026-12-27", "Jakarta"), { timeStart: "10:00", timeEnd: "13:00" }); // Sunday
  assert.deepEqual(defaultTimes("2026-12-23", "Bandung"), { timeStart: "17:30", timeEnd: "22:00" });
  assert.deepEqual(defaultTimes("2026-12-23", "Jakarta"), { timeStart: "19:00", timeEnd: "22:00" });
});

test("callback data round-trips and fits 64 bytes", () => {
  const t: Action = { kind: "tambahan", date: "2026-12-26", city: "Jakarta", timeStart: "19:00", timeEnd: "22:00" };
  const l: Action = { kind: "libur", date: "2026-12-23", city: "Bandung" };
  for (const a of [t, l]) for (const step of ["p", "c"] as const) {
    const data = encodeAction(step, a);
    assert.ok(Buffer.byteLength(data) <= 64);
    assert.deepEqual(decodeAction(data), { step, action: a });
  }
  assert.equal(decodeAction("s1|c|l|20261332|B"), null);
  assert.equal(decodeAction("s1|c|t|20261226|J|2500|2200"), null);
  assert.equal(decodeAction(CANCEL_DATA), null);
});

test("tambahan Jakarta: one create, kas impact counts Jakarta + no-city athletes, not exempt/vakum", () => {
  const r = plan({ kind: "tambahan", date: "2026-12-24", city: "Jakarta", timeStart: "19:00", timeEnd: "22:00" });
  assert.ok(r.ok);
  if (!r.ok) return;
  assert.equal(r.writes.length, 1);
  assert.equal(r.writes[0].op, "create");
  assert.equal(r.writes[0].data.status, "tambahan");
  assert.equal(r.billedCount, 3); // a, b, d
  assert.match(r.kasImpact, /Rp39\.000/);
});

test("tambahan Bandung on a regular day keeps the regular session (like planExtraSession in Jadwal)", () => {
  const r = plan({ kind: "tambahan", date: "2026-12-23", city: "Bandung", timeStart: "19:00", timeEnd: "22:00" });
  assert.ok(r.ok && r.writes.length === 2 && r.writes[0].data.status === "latihan" && r.writes[1].data.status === "tambahan");
});

test("tambahan on a holiday warns, Gabungan refused when a session exists", () => {
  const r = plan({ kind: "tambahan", date: "2026-12-25", city: "Jakarta", timeStart: "19:00", timeEnd: "22:00" });
  assert.ok(r.ok && r.warning?.includes("Natal"));
  const g = plan({ kind: "tambahan", date: "2026-12-23", city: "Gabungan", timeStart: "19:00", timeEnd: "22:00" });
  assert.equal(g.ok, false);
});

test("libur: regular Bandung day gets a libur marker; stored session is updated, never deleted", () => {
  const regular = plan({ kind: "libur", date: "2026-12-23", city: "Bandung" });
  assert.ok(regular.ok);
  if (regular.ok) assert.deepEqual([regular.writes[0].op, regular.writes[0].data.status, regular.writes[0].data.city], ["create", "libur", "Bandung"]);
  const stored: ScheduleDoc[] = [{ id: "s1", date: "2026-12-24", status: "latihan", city: "Jakarta", timeStart: "19:00", timeEnd: "22:00" }];
  const jkt = plan({ kind: "libur", date: "2026-12-24", city: "Jakarta" }, stored);
  assert.ok(jkt.ok);
  if (jkt.ok) {
    assert.deepEqual(jkt.writes, [{ op: "update", id: "s1", data: { status: "libur", note: "Latihan ditiadakan (Lewat Telegram oleh Bayu)" } }]);
    assert.ok(jkt.writes.every((w) => w.op === "create" || w.op === "update"));
  }
});

test("libur: nothing to cancel, past date and too far are refused", () => {
  assert.equal(plan({ kind: "libur", date: "2026-12-24", city: "Jakarta" }).ok, false);
  assert.equal(plan({ kind: "libur", date: "2026-12-26", city: "Bandung" }, [], ["2026-12-26"]).ok, false); // event day: no regular session
  assert.equal(plan({ kind: "libur", date: "2026-12-20", city: "Bandung" }).ok, false);
  assert.equal(plan({ kind: "tambahan", date: "2027-06-01", city: "Jakarta", timeStart: "19:00", timeEnd: "22:00" }).ok, false);
});

import { parseBirthdayQuery, parseKasQuery } from "./telegram-schedule.ts";

test("kas query: commands and natural questions, city filter, ordinary chat ignored", () => {
  assert.deepEqual(parseKasQuery("/kas"), { city: null });
  assert.deepEqual(parseKasQuery("/kas@CrownAllstarBot jakarta"), { city: "Jakarta" });
  assert.deepEqual(parseKasQuery("siapa yang ngutang kas bandung hari ini?"), { city: "Bandung" });
  assert.equal(parseKasQuery("kas hari ini sudah masuk"), false);
  assert.equal(parseKasQuery("latihan jakarta tambahan sabtu"), false);
});

test("birthday query: /ultah, days, sample", () => {
  assert.deepEqual(parseBirthdayQuery("/ultah"), { days: 30, sample: false });
  assert.deepEqual(parseBirthdayQuery("/ultah@CrownAllstarBot 60"), { days: 60, sample: false });
  assert.deepEqual(parseBirthdayQuery("/ultah tes"), { days: 30, sample: true });
  assert.deepEqual(parseBirthdayQuery("/ultah 9999"), { days: 366, sample: false });
  assert.equal(parseBirthdayQuery("ultah siapa hari ini"), false);
});

test("ubah jam: parse, callback round-trip, keep duration, stored update or regular Bandung create", () => {
  const parsed = parseScheduleCommand("/jadwal ubah jakarta sabtu jam 18:00", TODAY);
  assert.equal(parsed.intent, "ubah"); assert.equal(parsed.timeStart, "18:00"); assert.equal(parsed.timeEnd, null);
  const keep: Action = { kind: "ubah", date: "2027-01-09", city: "Jakarta", timeStart: "18:00", timeEnd: "" };
  assert.deepEqual(decodeAction(encodeAction("p", keep)), { step: "p", action: keep });

  const stored: ScheduleDoc[] = [{ id: "j1", date: "2027-01-09", city: "Jakarta", status: "latihan", timeStart: "19:00", timeEnd: "22:00" }];
  const r = plan(keep, stored);
  assert.ok(r.ok);
  assert.deepEqual(r.writes, [{ op: "update", id: "j1", data: { timeStart: "18:00", timeEnd: "21:00", note: "Jam diubah (Lewat Telegram oleh Bayu)" } }]);
  assert.deepEqual(r.action, { ...keep, timeEnd: "21:00" });
  assert.match(r.summary, /19:00–22:00 → <b>18:00–21:00<\/b>/);
  assert.match(r.kasImpact, /tidak berubah/);

  // Bandung's regular Saturday has no document: a latihan document with the new times takes its place.
  const bdg = plan({ kind: "ubah", date: "2027-01-09", city: "Bandung", timeStart: "16:00", timeEnd: "20:00" });
  assert.ok(bdg.ok);
  assert.equal(bdg.writes[0].op, "create");
  assert.deepEqual({ ...bdg.writes[0].data, dayName: undefined }, { date: "2027-01-09", dayName: undefined, isRegular: true, status: "latihan", timeStart: "16:00", timeEnd: "20:00", note: "Jam diubah (Lewat Telegram oleh Bayu)", city: "Bandung" });

  assert.equal(plan(keep).ok, false); // no Jakarta session that day
  assert.equal(plan({ ...keep, timeStart: "19:00", timeEnd: "22:00" }, stored).ok, false); // unchanged
  assert.equal(plan({ ...keep, timeEnd: "17:00" }, stored).ok, false); // end before start
  const two = [...stored, { id: "j2", date: "2027-01-09", city: "Jakarta", status: "tambahan", timeStart: "07:00", timeEnd: "09:00" }];
  assert.equal(plan(keep, two).ok, false);
});
