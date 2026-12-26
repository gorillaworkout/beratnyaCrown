import test from "node:test";
import assert from "node:assert/strict";
import { rotationShirtIndex, shirtFor, SHIRT_COLORS } from "./shirt-color.ts";

// The original page computed this with local-time Date objects; these pin the same results.
test("rotation starts at Merah on Wednesday 1 April 2026 and moves one shirt per session", () => {
  assert.equal(SHIRT_COLORS[rotationShirtIndex("2026-04-01")].name, "Merah");
  assert.equal(SHIRT_COLORS[rotationShirtIndex("2026-04-04")].name, "Hitam");
  assert.equal(SHIRT_COLORS[rotationShirtIndex("2026-04-05")].name, "Biru");
  assert.equal(SHIRT_COLORS[rotationShirtIndex("2026-04-08")].name, "Orange");
});

test("non-session days fall back to their distance from the start date", () => {
  assert.equal(rotationShirtIndex("2026-04-02"), 1);
  assert.equal(rotationShirtIndex("2026-04-09"), 0);
});

test("a shirt saved on the schedule wins over the rotation", () => {
  assert.deepEqual(shirtFor("2026-04-01", { name: "Pink", hex: "#ec4899" }), { name: "Pink", hex: "#ec4899" });
  assert.equal(shirtFor("2026-04-01", null).name, "Merah");
});
