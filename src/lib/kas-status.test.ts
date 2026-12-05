import assert from "node:assert/strict";
import test from "node:test";
import { KAS_STATUS_OPTIONS, kasStatusOf, kasStatusPatch } from "./kas-status.ts";

test("kas status patch sets flags and recalculates bill", () => {
  assert.deepEqual(
    Object.fromEntries(KAS_STATUS_OPTIONS.map((o) => [o.value, kasStatusPatch(o.value).totalBilled])),
    { hadir: 13000, telat: 18000, telat_saja: 5000, alpa: 26000 },
  );
  const izin = kasStatusPatch("izin_kerja");
  assert.equal(izin.isExcusedWork, true);
  assert.equal(izin.noNews, false);
  assert.equal(izin.paidKas, false);
});

test("kas status is read back from stored flags", () => {
  for (const option of KAS_STATUS_OPTIONS) {
    assert.equal(kasStatusOf(kasStatusPatch(option.value)), option.value);
  }
  // Legacy isExcused dianggap izin kerja/sekolah (gratis)
  assert.equal(kasStatusOf({ isExcused: true }), "izin_kerja");
});
