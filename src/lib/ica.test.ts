import assert from "node:assert/strict";
import test from "node:test";
import { maskName, nameLooksDifferent, normalizeMemberCode, parseIcaProfile } from "./ica.ts";

test("nomor ID: spasi, titik, dan strip dibuang; bentuk lain ditolak", () => {
  assert.equal(normalizeMemberCode(" 003 26-1234.5678 "), "0032612345678");
  for (const bad of ["", "123", "0032612345678&select=*", "abc,def,ghi", "*", null, 123]) assert.equal(normalizeMemberCode(bad), null);
});

test("nama disamarkan per kata", () => {
  assert.equal(maskName("Budi  Santoso"), "Bu** Sa*****");
  assert.equal(maskName("Al"), "Al");
});

test("profil ICA: nama wajib, tanggal lahir rusak jadi kosong", () => {
  const row = { id: "u1", member_code: "0032612345678", display_name: " Budi ", birth_date: "2005-03-09" };
  assert.deepEqual(parseIcaProfile(row), { icaId: "u1", memberCode: "0032612345678", name: "Budi", birthDate: "2005-03-09" });
  assert.equal(parseIcaProfile({ ...row, birth_date: null })?.birthDate, "");
  assert.equal(parseIcaProfile({ ...row, display_name: "" }), null);
  assert.equal(parseIcaProfile(undefined), null);
});

test("penanda nama berbeda", () => {
  assert.equal(nameLooksDifferent("Budi Santoso", ["budi", "Budi S", "x@example.com"]), false);
  assert.equal(nameLooksDifferent("Budi Santoso", ["", "", "budisantoso99@example.com"]), false);
  assert.equal(nameLooksDifferent("Budi Santoso", ["Rina", "Rina Putri", "rinaputri@example.com"]), true);
  assert.equal(nameLooksDifferent("Budi Santoso", ["", "", "12@example.com"]), false);
});
