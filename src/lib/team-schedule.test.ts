import assert from "node:assert/strict";
import test from "node:test";
import { hasSessionFor, holidayWarningFor, isRegularTrainingDay, listTrainingSessions, monthBounds, needsBandungOffMarker, planExtraSession } from "./team-schedule.ts";

test("a stored Jakarta session keeps Bandung's regular session", () => {
  const sessions = listTrainingSessions(
    [{ id: "jkt", date: "2026-10-07", city: "Jakarta", status: "latihan" }],
    "2026-10-07",
    "2026-10-07",
  );
  assert.deepEqual(sessions.map((session) => [session.city, session.virtual]), [["Jakarta", false], ["Bandung", true]]);
});

test("a Bandung or Gabungan document replaces the regular session, a city-less one counts as Bandung", () => {
  for (const city of ["Bandung", "Gabungan", undefined]) {
    const sessions = listTrainingSessions([{ id: "x", date: "2026-10-07", city, status: "libur" }], "2026-10-07", "2026-10-07");
    assert.deepEqual(sessions, [], String(city));
  }
});

test("Sunday stops being a regular day on 2026-12-06", () => {
  assert.equal(isRegularTrainingDay("2026-11-29"), true);
  assert.equal(isRegularTrainingDay("2026-12-06"), false);
  assert.equal(isRegularTrainingDay("2026-12-09"), true);
  assert.equal(isRegularTrainingDay("2026-12-12"), true);
  const added = listTrainingSessions([{ id: "s", date: "2026-12-13", city: "Bandung", status: "tambahan" }], "2026-12-13", "2026-12-13");
  assert.equal(added.length, 1);
});

test("event days have no regular session", () => {
  assert.deepEqual(listTrainingSessions([], "2026-12-09", "2026-12-09", new Set(["2026-12-09"])), []);
});

test("hasSessionFor: own city, Gabungan for everyone, no city joins every session", () => {
  const sessions = [{ date: "2026-12-09", city: "Jakarta" }, { date: "2026-12-12", city: "Gabungan" }];
  assert.equal(hasSessionFor(sessions, "2026-12-09", "Bandung"), false);
  assert.equal(hasSessionFor(sessions, "2026-12-09", "Jakarta"), true);
  assert.equal(hasSessionFor(sessions, "2026-12-09", ""), true);
  assert.equal(hasSessionFor(sessions, "2026-12-12", "Bandung"), true);
});

test("regular Bandung days are virtual until a document exists, and national holidays are not", () => {
  const sessions = listTrainingSessions([], "2026-05-27", "2026-05-30");
  assert.deepEqual(sessions.map((session) => session.date), ["2026-05-30"]);
  assert.equal(sessions[0].id, "virtual:Bandung:2026-05-30");
});

test("an explicit training override still happens on a national holiday", () => {
  const sessions = listTrainingSessions(
    [{ id: "idul", date: "2026-05-27", city: "Bandung", status: "tambahan" }],
    "2026-05-27",
    "2026-05-27",
  );
  assert.equal(sessions.length, 1);
  assert.equal(sessions[0].status, "tambahan");
});

test("a rest document suppresses the virtual regular session", () => {
  const sessions = listTrainingSessions(
    [{ id: "off", date: "2026-10-07", city: "Bandung", status: "libur" }],
    "2026-10-07",
    "2026-10-07",
  );
  assert.deepEqual(sessions, []);
});

test("month bounds stay on the calendar month", () => {
  assert.deepEqual(monthBounds("2026-02"), { start: "2026-02-01", end: "2026-02-28" });
  assert.deepEqual(monthBounds("2026-10"), { start: "2026-10-01", end: "2026-10-31" });
});

test("holiday warning names the public holiday (Bundel A)", () => {
  assert.equal(
    holidayWarningFor("2026-12-25", []),
    "adalah hari libur: Hari Raya Natal",
  );
  assert.equal(
    holidayWarningFor("2026-12-25", [{ date: "2026-12-25", status: "latihan" }]),
    "adalah hari libur: Hari Raya Natal",
  );
});

test("holiday warning catches a stored libur marker, incl. 2027 dates isHoliday does not know (Bundel A)", () => {
  assert.equal(
    holidayWarningFor("2027-02-06", [{ id: "x", date: "2027-02-06", status: "libur" }]),
    "ditandai libur di jadwal",
  );
  assert.equal(
    holidayWarningFor("2026-12-23", [{ id: "x", date: "2026-12-23", status: "libur" }]),
    "ditandai libur di jadwal",
  );
});

test("holiday warning stays silent on a normal training day (Bundel A)", () => {
  assert.equal(holidayWarningFor("2026-11-14", []), null);
  assert.equal(
    holidayWarningFor("2026-11-14", [{ id: "x", date: "2026-11-14", status: "latihan" }]),
    null,
  );
  // Libur di tanggal lain tidak ikut-ikutan.
  assert.equal(
    holidayWarningFor("2026-11-14", [{ id: "x", date: "2026-11-15", status: "libur" }]),
    null,
  );
});

test("deleting the only Bandung session on a regular day needs a libur marker, or the regular session comes back", () => {
  const jakarta = { city: "Jakarta", status: "latihan" };
  assert.equal(needsBandungOffMarker("2026-12-09", { city: "Bandung", status: "latihan" }, [jakarta]), true);
  assert.equal(needsBandungOffMarker("2026-12-09", { city: "Bandung", status: "tambahan" }, []), true);
  // Another Bandung document is left, a non-regular day, or an event day: nothing comes back.
  assert.equal(needsBandungOffMarker("2026-12-09", { city: "Bandung", status: "latihan" }, [{ city: "Bandung", status: "tambahan" }]), false);
  assert.equal(needsBandungOffMarker("2026-12-10", { city: "Bandung", status: "tambahan" }, []), false);
  assert.equal(needsBandungOffMarker("2026-12-12", { city: "Bandung", status: "latihan" }, [], new Set(["2026-12-12"])), false);
  // Deleting a Jakarta session or a libur marker never needs one.
  assert.equal(needsBandungOffMarker("2026-12-09", jakarta, []), false);
  assert.equal(needsBandungOffMarker("2026-12-09", { city: "Bandung", status: "libur" }, []), false);
});

test("moving Bandung's session to Jakarta needs a libur marker; moving it to Gabungan does not", () => {
  assert.equal(needsBandungOffMarker("2026-12-12", { city: "Bandung", status: "latihan" }, [{ city: "Jakarta", status: "latihan" }]), true);
  assert.equal(needsBandungOffMarker("2026-12-12", { city: "Bandung", status: "latihan" }, [{ city: "Gabungan", status: "latihan" }]), false);
  // The regular entry Jadwal draws without a document counts as a Bandung session.
  assert.equal(needsBandungOffMarker("2026-12-12", { city: undefined, status: "latihan" }, [{ city: "Jakarta", status: "latihan" }]), true);
});

test("extra Bandung session on a regular day keeps the regular session as its own document", () => {
  assert.deepEqual(planExtraSession("2026-12-09", [], "Bandung"), { ok: true, city: "Bandung", keepRegular: true });
  // Regular session already stored, or a Jakarta extra: nothing to keep.
  assert.deepEqual(planExtraSession("2026-12-09", [{ city: "Bandung", status: "latihan" }], "Bandung"), { ok: true, city: "Bandung", keepRegular: false });
  assert.deepEqual(planExtraSession("2026-12-09", [], "Jakarta"), { ok: true, city: "Jakarta", keepRegular: false });
  // Not a regular day, or the day is off for Bandung.
  assert.deepEqual(planExtraSession("2026-12-10", [], "Bandung"), { ok: true, city: "Bandung", keepRegular: false });
  assert.deepEqual(planExtraSession("2026-12-09", [{ city: "Bandung", status: "libur" }], "Bandung"), { ok: true, city: "Bandung", keepRegular: false });
});

test("the chosen city is kept even when it already trains that day", () => {
  const stored = [{ city: "Bandung", status: "latihan" }, { city: "Jakarta", status: "latihan" }];
  assert.equal(planExtraSession("2026-12-12", stored, "Jakarta").ok, true);
  const plan = planExtraSession("2026-12-12", stored, "Bandung");
  assert.equal(plan.ok && plan.city, "Bandung");
});

test("Gabungan only on a day without any session", () => {
  assert.equal(planExtraSession("2026-12-10", [], "Gabungan").ok, true);
  assert.equal(planExtraSession("2026-12-09", [], "Gabungan").ok, false);
  assert.equal(planExtraSession("2026-12-10", [{ city: "Jakarta", status: "tambahan" }], "Gabungan").ok, false);
  assert.equal(planExtraSession("2026-12-09", [{ city: "Bandung", status: "libur" }], "Gabungan").ok, true);
});

test("an extra session next to the kept regular one still bills each athlete once that day", () => {
  const stored = [
    { id: "reg", date: "2026-12-09", city: "Bandung", status: "latihan" },
    { id: "extra", date: "2026-12-09", city: "Bandung", status: "tambahan" },
  ];
  const sessions = listTrainingSessions(stored, "2026-12-09", "2026-12-09");
  assert.deepEqual(sessions.map((session) => session.id), ["reg", "extra"]);
});

test("sessionDivisions and divisionsLabel: none or all listed means every division", async () => {
  const { sessionDivisions, divisionsLabel, listTrainingSessions } = await import("./team-schedule.ts");
  assert.equal(sessionDivisions(undefined), undefined);
  assert.equal(sessionDivisions([]), undefined);
  assert.equal(sessionDivisions(["C4", "Coed", "All Girl"]), undefined);
  assert.deepEqual(sessionDivisions(["Coed", "All Girl", "x"]), ["All Girl", "Coed"]);
  assert.equal(divisionsLabel(["Coed", "All Girl"]), "AG + Coed");
  assert.equal(divisionsLabel(null), "");
  const [session] = listTrainingSessions([{ id: "a", date: "2026-12-26", status: "latihan", city: "Gabungan", divisions: ["Coed"] }], "2026-12-26", "2026-12-26");
  assert.deepEqual(session.divisions, ["Coed"]);
});

test("trainingDatesBetween counts distinct training dates up to the day before the end", async () => {
  const { trainingDatesBetween } = await import("./team-schedule.ts");
  // Wed 2026-12-16 and Sat 2026-12-19 are regular Bandung days; a Jakarta session on the 19th is the same date.
  const stored = [{ id: "j", date: "2026-12-19", status: "latihan", city: "Jakarta" }];
  assert.deepEqual(trainingDatesBetween(stored, "2026-12-14", "2026-12-20"), ["2026-12-16", "2026-12-19"]);
  assert.deepEqual(trainingDatesBetween(stored, "2026-12-14", "2026-12-19"), ["2026-12-16"]);
  assert.deepEqual(trainingDatesBetween(stored, "2026-12-20", "2026-12-20"), []);
});

test("defaultSessionTimes: Sunday 10:00 everywhere, Bandung 17:30, Jakarta and Gabungan 19:00", async () => {
  const { defaultSessionTimes } = await import("./team-schedule.ts");
  assert.deepEqual(defaultSessionTimes("2026-12-27", "Jakarta"), { timeStart: "10:00", timeEnd: "13:00" });
  assert.deepEqual(defaultSessionTimes("2026-12-26", "Bandung"), { timeStart: "17:30", timeEnd: "22:00" });
  assert.deepEqual(defaultSessionTimes("2026-12-26", "Gabungan"), { timeStart: "19:00", timeEnd: "22:00" });
  assert.equal(defaultSessionTimes("2026-12-26").timeStart, "17:30");
});
