import assert from "node:assert/strict";
import test from "node:test";
import {
  athletePickerView,
  ATHLETES_PER_PAGE,
  billText,
  parseBillCommand,
  decodePay,
  encodePay,
  matchAthletes,
  MAX_PAY_ROWS,
  parseKasPayCommand,
  paymentPreviewView,
  planPayment,
  sessionPickerView,
  unpaidRows,
} from "./telegram-kas-pay.ts";

const rows = [
  { id: "a_2026-12-19", date: "2026-12-19", totalBilled: 13000 },
  { id: "a_2026-12-16", date: "2026-12-16", totalBilled: 13000 },
  { id: "a_2026-12-12", date: "2026-12-12", totalBilled: 13000, isSettled: true },
  { id: "a_2026-12-09", date: "2026-12-09", totalBilled: 26000, paidAmount: 13000 },
];

test("bayarkas command: aliases, city, name", () => {
  assert.deepEqual(parseKasPayCommand("/bayarkas"), { city: null, name: "" });
  assert.deepEqual(parseKasPayCommand("/bayarkas@CrownAllstarBot jakarta"), { city: "Jakarta", name: "" });
  assert.deepEqual(parseKasPayCommand("/bayar Firly bdg"), { city: "Bandung", name: "firly" });
  assert.deepEqual(parseKasPayCommand("/updatekas raden dani"), { city: null, name: "raden dani" });
  assert.equal(parseKasPayCommand("/kas"), false);
  assert.equal(parseKasPayCommand("bayar kas dong"), false);
});

test("callback data round-trips and stays under Telegram's 64 bytes", () => {
  const id = "AbCdEfGhIjKlMnOpQrStUvWxYz12"; // 28 chars, like a Firebase uid
  const cbs = [
    { step: "list", page: 3, city: "Jakarta" },
    { step: "athlete", athleteId: id },
    { step: "toggle", athleteId: id, mask: 2 ** 30 - 1 },
    { step: "preview", athleteId: id, mask: 5 },
    { step: "save", athleteId: id, mask: 2 ** 30 - 1, hash: "0123abcd" },
  ] as const;
  for (const cb of cbs) {
    const data = encodePay(cb);
    assert.ok(Buffer.byteLength(data) <= 64, data);
    assert.deepEqual(decodePay(data), cb);
  }
  assert.equal(decodePay("k1|t|bad id|1"), null);
  assert.equal(decodePay("k1|s|abc|1|zz"), null);
  assert.equal(decodePay("s1|p|t|20261227|J"), null);
});

test("unpaid rows: oldest first, partial payments use the remainder, settled rows hidden", () => {
  const { rows: unpaid, hidden } = unpaidRows(rows);
  assert.equal(hidden, 0);
  assert.deepEqual(unpaid.map((r) => [r.date, r.outstanding]), [["2026-12-09", 13000], ["2026-12-16", 13000], ["2026-12-19", 13000]]);
  const many = Array.from({ length: MAX_PAY_ROWS + 5 }, (_, i) => ({ id: `r${i}`, date: `2026-01-${String((i % 28) + 1).padStart(2, "0")}`, totalBilled: 13000 }));
  assert.equal(unpaidRows(many).rows.length, MAX_PAY_ROWS);
  assert.equal(unpaidRows(many).hidden, 5);
});

test("plan: writes paidAmount = totalBilled like the Kas page, refuses stale selections", () => {
  const plan = planPayment(rows, 0b011);
  assert.ok(plan.ok);
  assert.deepEqual(plan.updates.map((u) => [u.id, u.paidAmount, u.amount]), [["a_2026-12-09", 26000, 13000], ["a_2026-12-16", 13000, 13000]]);
  assert.equal(plan.total, 26000);
  assert.equal(plan.remaining, 13000);
  assert.ok(planPayment(rows, 0b011, plan.hash).ok);
  // The 9 Dec session got paid on the web meanwhile: same mask now points at other sessions.
  const changed = rows.map((r) => (r.date === "2026-12-09" ? { ...r, isSettled: true, paidAmount: 26000 } : r));
  assert.deepEqual(planPayment(changed, 0b011, plan.hash).ok, false);
  assert.deepEqual(planPayment(rows, 0).ok, false);
  assert.deepEqual(planPayment(rows, 0b1000).ok, false);
});

test("views: athlete pages, session toggles, preview", () => {
  const lines = Array.from({ length: ATHLETES_PER_PAGE + 3 }, (_, i) => ({ athleteId: `id${i}`, name: `Atlet ${i}`, city: "Jakarta", amount: 13000, sessions: 1, oldest: "2026-12-01" }));
  const first = athletePickerView(lines, 0, "Jakarta");
  assert.match(first.text, /19 atlet menunggak.*Halaman 1\/2/s);
  assert.ok(first.buttons.flat().some((b) => b.text === "Berikutnya ▶"));
  assert.equal(athletePickerView([], 0, null).buttons.length, 0);

  const { rows: unpaid } = unpaidRows(rows);
  const none = sessionPickerView("Ani", "a", unpaid, 0, 0);
  assert.match(none.text, /menunggak Rp39\.000 \(3 sesi\)/);
  assert.ok(!none.buttons.flat().some((b) => b.text.startsWith("Lanjut")));
  const some = sessionPickerView("Ani", "a", unpaid, 0, 0b001);
  assert.match(some.buttons[0][0].text, /^☑ 9 Des · Rp13\.000/);
  assert.deepEqual(decodePay(some.buttons[0][0].callback_data!), { step: "toggle", athleteId: "a", mask: 0 });
  assert.ok(some.buttons.flat().some((b) => b.text === "Lanjut · Rp13.000"));

  const plan = planPayment(rows, 0b111);
  assert.ok(plan.ok);
  const preview = paymentPreviewView("Ani <b>", "a", 0b111, plan);
  assert.match(preview.text, /Ani &lt;b&gt;.*Rp39\.000.*Sisa tunggakan setelah ini: Rp0/s);
  assert.deepEqual(decodePay(preview.buttons[0][0].callback_data!), { step: "save", athleteId: "a", mask: 7, hash: plan.hash });
});

test("name match: every word", () => {
  const lines = [{ name: "Raden Dani Trisnadi" }, { name: "Dani Putra" }, { name: "Firly Deasy" }];
  assert.deepEqual(matchAthletes(lines, "dani").map((l) => l.name), ["Raden Dani Trisnadi", "Dani Putra"]);
  assert.deepEqual(matchAthletes(lines, "raden dani").map((l) => l.name), ["Raden Dani Trisnadi"]);
  assert.equal(matchAthletes(lines, "").length, 3);
});

test("tagih: command, picker in bill mode, plain WhatsApp text", () => {
  assert.deepEqual(parseBillCommand("/tagih firly"), { city: null, name: "firly" });
  assert.deepEqual(parseBillCommand("/tagih@CrownAllstarBot jakarta"), { city: "Jakarta", name: "" });
  assert.equal(parseBillCommand("/tagihkas"), false);

  const lines = [{ athleteId: "a1", name: "Firly Deasy", city: "Jakarta", amount: 39000, sessions: 3, oldest: "2026-12-09" }];
  const view = athletePickerView(lines, 0, null, "", "bill");
  assert.match(view.text, /Buat teks tagihan/);
  assert.deepEqual(decodePay(view.buttons[0][0].callback_data!), { step: "bill", athleteId: "a1" });
  const list = { step: "list", page: 1, city: "Bandung", mode: "bill" } as const;
  assert.deepEqual(decodePay(encodePay(list)), list);

  const text = billText("Firly Deasy", rows, "https://app.crownallstar.com/")!;
  assert.match(text, /^Halo Firly 👋/);
  assert.match(text, /• 9 Des 2026: Rp13\.000\n• 16 Des 2026: Rp13\.000\n• 19 Des 2026: Rp13\.000/);
  assert.match(text, /Total: Rp39\.000 \(3 sesi\)/);
  assert.match(text, /https:\/\/app\.crownallstar\.com\/dashboard\/kas/);
  assert.doesNotMatch(text, /<b>/);
  assert.equal(billText("X", [{ id: "p", date: "2026-12-01", totalBilled: 13000, isSettled: true }], "x"), null);
});
