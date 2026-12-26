import test from "node:test";
import assert from "node:assert/strict";
import { arrearsByAthlete, arrearsReport, arrearsRows, countsForArrears } from "./arrears.ts";
import { summarizeCityKas } from "./kas-city.ts";

const athletes = [
  { id: "a", name: "Aurel", city: "Bandung" },
  { id: "b", name: "Kijay", city: "Jakarta" },
  { id: "x", name: "Firly", city: "Bandung", kasExempt: true },
  { id: "v", name: "Vakum", city: "Jakarta", vakum: true },
];

test("outstanding is totalled per athlete with session count and oldest date", () => {
  const result = arrearsByAthlete([
    { athleteId: "a", date: "2026-12-12", totalBilled: 26_000, paidAmount: 13_000, isSettled: false },
    { athleteId: "a", date: "2026-12-09", totalBilled: 13_000, isSettled: false },
    { athleteId: "b", date: "2026-12-13", totalBilled: 13_000, isSettled: false },
  ], athletes);
  assert.deepEqual(result.get("a"), { athleteId: "a", name: "Aurel", city: "Bandung", amount: 26_000, sessions: 2, oldest: "2026-12-09" });
  assert.equal(result.get("b")?.amount, 13_000);
});

test("settled rows, kasExempt, vakum and removed athletes have no arrears", () => {
  const rows = [
    { athleteId: "a", totalBilled: 13_000, isSettled: true },
    { athleteId: "x", totalBilled: 13_000, isSettled: false },
    { athleteId: "v", totalBilled: 13_000, isSettled: false },
    { athleteId: "gone", totalBilled: 13_000, isSettled: false },
  ];
  assert.equal(arrearsRows(rows, athletes).length, 0);
  assert.equal(arrearsReport(rows, athletes).total, 0);
  assert.equal(countsForArrears(athletes[2]), false);
  assert.equal(countsForArrears(undefined), false);
});

test("city balance keeps what kasExempt and vakum athletes paid, without their unpaid rows", () => {
  const cities = new Map(athletes.map((a) => [a.id, a.city]));
  const notInArrears = new Set(["x", "v"]);
  const rows = [
    { athleteId: "a", totalBilled: 13_000, paidAmount: 13_000, isSettled: true },
    { athleteId: "x", totalBilled: 13_000, paidAmount: 13_000, isSettled: true },
    { athleteId: "x", totalBilled: 13_000, isSettled: false },
    { athleteId: "v", totalBilled: 13_000, paidAmount: 5_000, isSettled: false },
  ];
  assert.deepEqual(summarizeCityKas(rows, cities, "Bandung", notInArrears), { billed: 26_000, settled: 26_000, outstanding: 0, unknown: 0 });
  assert.deepEqual(summarizeCityKas(rows, cities, "Jakarta", notInArrears), { billed: 5_000, settled: 5_000, outstanding: 0, unknown: 0 });
  assert.equal(summarizeCityKas(rows, cities, "all", notInArrears).settled, 31_000);
});
