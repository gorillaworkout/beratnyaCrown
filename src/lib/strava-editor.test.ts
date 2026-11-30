import assert from "node:assert/strict";
import test from "node:test";
import { isStravaEditor, parseEditorEmails } from "./strava-editor.ts";

const ENV = " Editor@Example.com , second@example.com,,not-an-email ";

test("allowed: listed email, verified, case-insensitive", () => {
  assert.equal(isStravaEditor({ email: "editor@example.com", email_verified: true }, ENV), true);
  assert.equal(isStravaEditor({ email: "EDITOR@EXAMPLE.COM", email_verified: true }, ENV), true);
  assert.equal(isStravaEditor({ email: "second@example.com", email_verified: true }, ENV), true);
});

test("denied: other member, unverified email, missing email or token", () => {
  assert.equal(isStravaEditor({ email: "member@example.com", email_verified: true }, ENV), false);
  assert.equal(isStravaEditor({ email: "editor@example.com", email_verified: false }, ENV), false);
  assert.equal(isStravaEditor({ email: "editor@example.com" }, ENV), false);
  assert.equal(isStravaEditor({ email_verified: true }, ENV), false);
  assert.equal(isStravaEditor(null, ENV), false);
});

test("unset or empty env denies everyone (fail closed)", () => {
  const t = { email: "editor@example.com", email_verified: true };
  assert.equal(isStravaEditor(t, undefined), false);
  assert.equal(isStravaEditor(t, ""), false);
  assert.equal(isStravaEditor(t, " , "), false);
});

test("parser keeps only email-like entries", () => {
  assert.deepEqual([...parseEditorEmails(ENV)], ["editor@example.com", "second@example.com"]);
});
