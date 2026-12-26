import test from "node:test";
import assert from "node:assert/strict";
import { canPayKas, settlePatch } from "./kas-settlement.ts";

test("a row that owes is paid in full and records who settled it", () => {
  assert.deepEqual(settlePatch({ totalBilled: 23_000, paidAmount: 13_000, isSettled: false }, "web", "Bayu"), {
    paidAmount: 23_000,
    isSettled: true,
    updatedVia: "web",
    updatedBy: "Bayu",
  });
});

test("a settled row needs no change", () => {
  assert.equal(settlePatch({ totalBilled: 13_000, paidAmount: 13_000, isSettled: true }, "telegram", "x"), null);
});

test("kasExempt, vakum and missing athletes cannot pay kas", () => {
  assert.equal(canPayKas({ id: "a" }), true);
  assert.equal(canPayKas({ id: "a", kasExempt: true }), false);
  assert.equal(canPayKas({ id: "a", vakum: true }), false);
  assert.equal(canPayKas(undefined), false);
});
