import assert from "node:assert/strict";
import test from "node:test";
import { planKasSync, type SyncAthlete, type SyncRow } from "./kas-sync-plan.ts";
import type { StoredSchedule } from "./team-schedule.ts";

// December 2026: Wed 9, Thu 10, Sat 12, Sun 13, Wed 16, Sat 19. Sunday stopped being regular on the 6th.
const bdg = (id: string, extra: Partial<SyncAthlete> = {}): SyncAthlete => ({ id, name: id, city: "Bandung", joinDate: "2026-01-01", ...extra });
const jkt = (id: string, extra: Partial<SyncAthlete> = {}): SyncAthlete => ({ id, name: id, city: "Jakarta", joinDate: "2026-01-01", ...extra });
const doc = (date: string, status: string, city?: string): StoredSchedule => ({ id: `${date}-${status}-${city ?? "none"}`, date, status, city });

const untouched = (athleteId: string, date: string, extra: Partial<SyncRow> = {}): SyncRow => ({
  id: `${athleteId}_${date}`,
  athleteId,
  date,
  paidKas: true,
  totalBilled: 13000,
  isLate: false,
  noNews: false,
  isExcused: false,
  isExcusedWork: false,
  isExcusedOther: false,
  isSettled: false,
  ...extra,
});
const prepaid = (athleteId: string, date: string, extra: Partial<SyncRow> = {}): SyncRow =>
  untouched(athleteId, date, { paidAmount: 13000, isSettled: true, ...extra });

function run(input: { schedules?: StoredSchedule[]; events?: string[]; athletes: SyncAthlete[]; rows?: SyncRow[]; today: string }) {
  return planKasSync({
    schedules: input.schedules ?? [],
    eventDates: new Set(input.events ?? []),
    athletes: input.athletes,
    rows: input.rows ?? [],
    today: input.today,
  });
}

const created = (plan: ReturnType<typeof planKasSync>) => plan.creates.map((row) => row.id).sort();

/** Applies a plan to an in-memory copy of crown-kas-daily, like the route does in Firestore. */
function apply(rows: SyncRow[], plan: ReturnType<typeof planKasSync>): SyncRow[] {
  const gone = new Set([...plan.deletes, ...plan.preJoinDeletes, ...plan.moves.map((move) => move.deleteId)]);
  const added = [...plan.creates, ...plan.moves.flatMap((move) => move.creates)].map((row) => ({ id: row.id, ...row.data }) as SyncRow);
  return [...rows.filter((row) => !gone.has(row.id)), ...added];
}

test("regular Wednesday bills Bandung and city-less athletes, not Jakarta", () => {
  const plan = run({ athletes: [bdg("b1"), jkt("j1"), bdg("n1", { city: "" })], today: "2026-12-10" });
  assert.deepEqual(created(plan), ["b1_2026-12-09", "n1_2026-12-09"]);
  const row = plan.creates.find((item) => item.id === "b1_2026-12-09")!.data;
  assert.equal(row.totalBilled, 13000);
  assert.equal(row.noNews, false);
  assert.equal(row.isSettled, false);
});

test("today's session is billed only after the day ends", () => {
  assert.deepEqual(created(run({ athletes: [bdg("b1")], today: "2026-12-09" })), []);
  assert.deepEqual(created(run({ athletes: [bdg("b1")], today: "2026-12-10" })), ["b1_2026-12-09"]);
});

test("a Jakarta session on a regular day bills Jakarta; Bandung keeps its own regular session", () => {
  const plan = run({ schedules: [doc("2026-12-09", "latihan", "Jakarta")], athletes: [bdg("b1"), jkt("j1")], today: "2026-12-10" });
  assert.deepEqual(created(plan), ["b1_2026-12-09", "j1_2026-12-09"]);
});

test("libur: a marker with or without a city cancels Bandung; a Jakarta libur leaves Bandung training", () => {
  for (const city of ["Bandung", undefined]) {
    const plan = run({ schedules: [doc("2026-12-09", "libur", city)], athletes: [bdg("b1")], today: "2026-12-10" });
    assert.deepEqual(created(plan), [], String(city));
  }
  const plan = run({ schedules: [doc("2026-12-09", "libur", "Jakarta")], athletes: [bdg("b1"), jkt("j1")], today: "2026-12-10" });
  assert.deepEqual(created(plan), ["b1_2026-12-09"]);
});

test("event days are not billed unless a session is stored for that day", () => {
  assert.deepEqual(created(run({ events: ["2026-12-12"], athletes: [bdg("b1")], today: "2026-12-13" })), ["b1_2026-12-09"]);
  const plan = run({ events: ["2026-12-12"], schedules: [doc("2026-12-12", "latihan", "Bandung")], athletes: [bdg("b1")], today: "2026-12-13" });
  assert.deepEqual(created(plan), ["b1_2026-12-09", "b1_2026-12-12"]);
});

test("a training stored on a national holiday is billed", () => {
  const plan = run({ schedules: [doc("2026-12-25", "tambahan", "Bandung")], athletes: [bdg("b1")], today: "2026-12-26" });
  assert.ok(created(plan).includes("b1_2026-12-25"));
});

test("Sunday is billed only when a session was added for it", () => {
  assert.deepEqual(created(run({ athletes: [bdg("b1")], today: "2026-12-14" })), ["b1_2026-12-09", "b1_2026-12-12"]);
  const plan = run({ schedules: [doc("2026-12-13", "tambahan", "Bandung")], athletes: [bdg("b1"), jkt("j1")], today: "2026-12-14" });
  assert.deepEqual(created(plan), ["b1_2026-12-09", "b1_2026-12-12", "b1_2026-12-13"]);
});

test("extra Thursday session: its city only, and Gabungan bills everyone", () => {
  const jakartaOnly = run({ schedules: [doc("2026-12-10", "tambahan", "Jakarta")], athletes: [bdg("b1"), jkt("j1")], today: "2026-12-11" });
  assert.deepEqual(created(jakartaOnly), ["b1_2026-12-09", "j1_2026-12-10"]);
  const all = run({ schedules: [doc("2026-12-10", "tambahan", "Gabungan")], athletes: [bdg("b1"), jkt("j1")], today: "2026-12-11" });
  assert.deepEqual(created(all), ["b1_2026-12-09", "b1_2026-12-10", "j1_2026-12-10"]);
});

test("two sessions on one date give a city-less athlete one row", () => {
  const plan = run({
    schedules: [doc("2026-12-09", "latihan", "Jakarta"), doc("2026-12-09", "tambahan", "Bandung"), doc("2026-12-09", "latihan", "Bandung")],
    athletes: [bdg("n1", { city: null })],
    today: "2026-12-10",
  });
  assert.deepEqual(created(plan), ["n1_2026-12-09"]);
});

test("join date, vakum and kas-exempt athletes are respected", () => {
  const plan = run({
    athletes: [bdg("late", { joinDate: "2026-12-10" }), bdg("vakum", { vakum: true }), bdg("free", { kasExempt: true }), bdg("onDay", { joinDate: "2026-12-12" })],
    today: "2026-12-13",
  });
  assert.deepEqual(created(plan), ["late_2026-12-12", "onDay_2026-12-12"]);
});

test("an existing row is never overwritten or billed twice", () => {
  const rows = [untouched("b1", "2026-12-09", { noNews: true, totalBilled: 26000 })];
  const plan = run({ athletes: [bdg("b1")], rows, today: "2026-12-10" });
  assert.deepEqual(plan.creates, []);
});

test("running the sync again the next minute changes nothing", () => {
  const input = { schedules: [doc("2026-12-10", "tambahan", "Gabungan")], athletes: [bdg("b1"), jkt("j1")], today: "2026-12-13" };
  const after = apply([], run(input));
  const again = run({ ...input, rows: after });
  assert.deepEqual([again.creates, again.deletes, again.preJoinDeletes, again.moves], [[], [], [], []]);
});

test("dates before 2026-12-06 are frozen: never created, deleted or moved", () => {
  // Removing an old event or libur marker must not bill everyone for that old day.
  const plan = run({
    athletes: [bdg("b1")],
    rows: [untouched("b1", "2026-11-27"), prepaid("b1", "2026-11-26")],
    today: "2026-12-07",
  });
  assert.deepEqual(created(plan), []);
  assert.deepEqual([plan.deletes, plan.preJoinDeletes, plan.moves], [[], [], []]);
});

test("a day changed to libur after billing: untouched rows go, paid or edited rows stay", () => {
  const rows = [
    untouched("b1", "2026-12-09"),
    untouched("b2", "2026-12-09", { totalBilled: 26000, noNews: true }),
    untouched("b3", "2026-12-09", { paidAmount: 5000 }),
    untouched("b4", "2026-12-09", { isLate: true, totalBilled: 18000 }),
    untouched("gone", "2026-12-09"),
  ];
  const plan = run({ schedules: [doc("2026-12-09", "libur")], athletes: [bdg("b1"), bdg("b2"), bdg("b3"), bdg("b4")], rows, today: "2026-12-10" });
  assert.deepEqual(plan.deletes.sort(), ["b1_2026-12-09", "b2_2026-12-09"]);
});

test("a Jakarta-only libur removes Jakarta rows and keeps Bandung rows", () => {
  const rows = [untouched("b1", "2026-12-09"), untouched("j1", "2026-12-09")];
  const plan = run({ schedules: [doc("2026-12-09", "libur", "Jakarta")], athletes: [bdg("b1"), jkt("j1")], rows, today: "2026-12-10" });
  assert.deepEqual(plan.deletes, ["j1_2026-12-09"]);
});

test("new rows remember the city they were billed for", () => {
  const plan = run({ athletes: [bdg("b1"), bdg("n1", { city: "" })], today: "2026-12-10" });
  const byId = new Map(plan.creates.map((row) => [row.id, row.data]));
  assert.equal(byId.get("b1_2026-12-09")?.billedCity, "Bandung");
  assert.equal(byId.get("n1_2026-12-09")?.billedCity, "");
});

test("an athlete who moves from Bandung to Jakarta keeps the Bandung sessions already billed", () => {
  const rows = [untouched("b1", "2026-12-09", { billedCity: "Bandung" })];
  const plan = run({ athletes: [jkt("b1")], rows, today: "2026-12-13" });
  assert.deepEqual(plan.deletes, []);
  assert.deepEqual(plan.moves, []);
  // Rows from before billedCity existed fall back to the athlete's current city.
  const legacy = run({ athletes: [jkt("b1")], rows: [untouched("b1", "2026-12-09")], today: "2026-12-13" });
  assert.deepEqual(legacy.deletes, ["b1_2026-12-09"]);
});

test("untouched rows before the join date are removed", () => {
  const plan = run({ athletes: [bdg("b1", { joinDate: "2026-12-10" })], rows: [untouched("b1", "2026-12-09"), prepaid("b1", "2026-12-08")], today: "2026-12-11" });
  assert.deepEqual(plan.preJoinDeletes, ["b1_2026-12-09"]);
});

test("prepaid date turned libur: payment moves to the next free session of the athlete's city", () => {
  const rows = [prepaid("b1", "2026-12-09"), prepaid("b1", "2026-12-12")];
  const plan = run({ schedules: [doc("2026-12-09", "libur", "Bandung"), doc("2026-12-10", "latihan", "Jakarta")], athletes: [bdg("b1")], rows, today: "2026-12-10" });
  assert.equal(plan.moves.length, 1);
  assert.equal(plan.moves[0].deleteId, "b1_2026-12-09");
  // Thursday is Jakarta-only and Saturday is already paid, so the payment lands on Wednesday the 16th.
  assert.deepEqual(plan.moves[0].creates.map((row) => row.id), ["b1_2026-12-16"]);
  assert.equal(plan.moves[0].creates[0].data.isSettled, true);
  assert.equal(plan.moves[0].creates[0].data.paidAmount, 13000);
});

test("partial payments on a cancelled date are left for an admin", () => {
  const rows = [untouched("b1", "2026-12-09", { paidAmount: 5000 })];
  const plan = run({ schedules: [doc("2026-12-09", "libur", "Bandung")], athletes: [bdg("b1")], rows, today: "2026-12-10" });
  assert.deepEqual([plan.moves, plan.deletes], [[], []]);
});

test("reschedule Wednesday to Thursday before it happens: the prepaid session follows, no double bill", () => {
  const schedules = [doc("2026-12-09", "libur", "Bandung"), doc("2026-12-10", "tambahan", "Bandung")];
  const athletes = [bdg("b1"), bdg("b2")];
  let rows: SyncRow[] = [prepaid("b1", "2026-12-09")];
  for (const today of ["2026-12-10", "2026-12-11", "2026-12-12", "2026-12-13"]) rows = apply(rows, run({ schedules, athletes, rows, today }));
  const b1 = rows.filter((row) => row.athleteId === "b1").map((row) => [row.date, row.isSettled]).sort();
  const b2 = rows.filter((row) => row.athleteId === "b2").map((row) => [row.date, row.isSettled]).sort();
  assert.deepEqual(b1, [["2026-12-10", true], ["2026-12-12", false]]);
  assert.deepEqual(b2, [["2026-12-10", false], ["2026-12-12", false]]);
});

test("reschedule after the Wednesday rows were made: rows move off Wednesday, Thursday is billed once", () => {
  const athletes = [bdg("b1"), bdg("b2")];
  let rows: SyncRow[] = [prepaid("b1", "2026-12-09")];
  rows = apply(rows, run({ athletes, rows, today: "2026-12-10" }));
  assert.deepEqual(rows.map((row) => row.id).sort(), ["b1_2026-12-09", "b2_2026-12-09"]);
  const schedules = [doc("2026-12-09", "libur", "Bandung"), doc("2026-12-10", "tambahan", "Bandung")];
  rows = apply(rows, run({ schedules, athletes, rows, today: "2026-12-11" }));
  const ids = rows.map((row) => row.id).sort();
  assert.deepEqual(ids, ["b1_2026-12-10", "b1_2026-12-12", "b2_2026-12-10"]);
  // b1's payment was for one session: Thursday is billed, the payment rolled to the next free session.
  assert.equal(rows.find((row) => row.id === "b1_2026-12-12")?.isSettled, true);
  assert.equal(rows.find((row) => row.id === "b1_2026-12-10")?.isSettled, false);
});

test("today's training paid in bulk before midnight is not billed again", () => {
  // Bulk pay on Wednesday the 9th writes a settled row; the sync after midnight must leave it.
  const rows = [prepaid("b1", "2026-12-09", { billedCity: "Bandung" })];
  const plan = run({ athletes: [bdg("b1"), bdg("b2")], rows, today: "2026-12-10" });
  assert.deepEqual(created(plan), ["b2_2026-12-09"]);
  assert.deepEqual([plan.deletes, plan.moves], [[], []]);
});

test("extra Bandung session next to the regular one: still one row per athlete that day", () => {
  const schedules = [doc("2026-12-09", "latihan", "Bandung"), doc("2026-12-09", "tambahan", "Bandung")];
  assert.deepEqual(created(run({ schedules, athletes: [bdg("b1")], today: "2026-12-10" })), ["b1_2026-12-09"]);
});

test("a session for some divisions bills only athletes in them, from every city when Gabungan", () => {
  // Saturday 19 Dec: one Gabungan session for Coed only; C4 and AG are off.
  const coedOnly: StoredSchedule = { ...doc("2026-12-19", "latihan", "Gabungan"), divisions: ["Coed"] };
  const plan = run({
    schedules: [coedOnly],
    athletes: [
      jkt("jCoed", { divisions: ["Coed"] }),
      bdg("bCoed", { divisions: ["Coed"] }),
      jkt("jC4", { divisions: ["C4"] }),
      bdg("bAG", { divisions: ["All Girl"] }),
      jkt("both", { divisions: ["C4", "Coed"] }),
      bdg("old", { division: "Coed" }),
      bdg("none"),
    ],
    today: "2026-12-20",
  });
  assert.deepEqual(created(plan).filter((id) => id.endsWith("2026-12-19")), ["bCoed_2026-12-19", "both_2026-12-19", "jCoed_2026-12-19", "none_2026-12-19", "old_2026-12-19"]);
});

test("a session listing every division bills like one listing none", () => {
  const all: StoredSchedule = { ...doc("2026-12-19", "latihan", "Jakarta"), divisions: ["All Girl", "Coed", "C4"] };
  const plan = run({ schedules: [all], athletes: [jkt("j1", { divisions: ["C4"] }), jkt("j2")], today: "2026-12-20" });
  assert.deepEqual(created(plan).filter((id) => id.endsWith("2026-12-19")), ["j1_2026-12-19", "j2_2026-12-19"]);
});

test("narrowing a past session's divisions never deletes its rows", () => {
  const coedOnly: StoredSchedule = { ...doc("2026-12-19", "latihan", "Gabungan"), divisions: ["Coed"] };
  const plan = run({ schedules: [coedOnly], athletes: [jkt("jC4", { divisions: ["C4"] })], rows: [untouched("jC4", "2026-12-19")], today: "2026-12-20" });
  assert.deepEqual(plan.deletes, []);
  assert.deepEqual(plan.moves, []);
});
