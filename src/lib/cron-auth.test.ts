import assert from "node:assert/strict";
import test from "node:test";
import { secretMatches } from "./cron-auth.ts";

const key = "k".repeat(40);

test("secretMatches: exact secret only", () => {
  assert.equal(secretMatches(key, key), true);
  assert.equal(secretMatches(key + "x", key), false);
  assert.equal(secretMatches("k".repeat(39) + "j", key), false);
  assert.equal(secretMatches(null, key), false);
});

test("secretMatches: unset or short secret never matches", () => {
  assert.equal(secretMatches("", ""), false);
  assert.equal(secretMatches("abc", "abc"), false);
  assert.equal(secretMatches(key, undefined), false);
});
