import assert from "node:assert/strict";
import test from "node:test";
import { arrearsText, birthdayText, birthdaysOn, summarizeArrearsReport, upcomingBirthdays, upcomingBirthdayText } from "./admin-reminders.ts";

test("birthdays: match month/day, age, 29 Feb on 28 Feb in non-leap years", () => {
  const people = [
    { name: "Ani", birthDate: "2004-12-21" },
    { name: "Budi", birthDate: "2000-02-29" },
    { name: "Cici", birthDate: "" },
    { name: "Dodi", birthDate: "1800-12-21" },
  ];
  assert.deepEqual(birthdaysOn("2026-12-21", people), [{ name: "Ani", age: 22 }, { name: "Dodi", age: null }]);
  assert.deepEqual(birthdaysOn("2027-02-28", people), [{ name: "Budi", age: 27 }]);
  assert.deepEqual(birthdaysOn("2028-02-28", people), []);
  assert.equal(birthdayText([]), null);
  assert.match(birthdayText([{ name: "A<b>", age: 20 }])!, /A&lt;b&gt;.*ke-20/);
  const eve = birthdayText([{ name: "Ani", age: 22 }], "tomorrow", "2026-12-23")!;
  assert.match(eve, /Besok ada yang ulang tahun<\/b> · Rabu, 23 Desember/);
  assert.match(eve, /Siapkan konten/);
  assert.match(birthdayText([{ name: "Ani", age: 22 }])!, /Ulang tahun hari ini/);
});

test("arrears: same list as the Tunggakan tab (removed, exempt and vakum athletes left out)", () => {
  const rows = [
    { athleteId: "a", date: "2026-12-12", totalBilled: 13000, isSettled: false },
    { athleteId: "a", date: "2026-12-09", totalBilled: 26000, paidAmount: 13000, isSettled: false },
    { athleteId: "b", date: "2026-12-12", totalBilled: 13000, isSettled: true },
    { athleteId: "c", name: "Cici", date: "2026-12-16", totalBilled: 18000, billedCity: "Jakarta" },
    { athleteId: "d", date: "2026-12-16", totalBilled: 13000 },
    { athleteId: "e", date: "2026-12-16", totalBilled: 13000 },
    { athleteId: "gone", date: "2026-08-01", totalBilled: 500000 },
  ];
  const report = summarizeArrearsReport(rows, [
    { id: "a", name: "Ani", city: "Bandung" },
    { id: "b", name: "Budi", city: "Bandung" },
    { id: "c", name: "Cici", city: "Jakarta" },
    { id: "d", name: "Dodi", city: "Jakarta", kasExempt: true },
    { id: "e", name: "Eka", city: "Jakarta", vakum: true },
  ]);
  assert.equal(report.total, 44000);
  assert.deepEqual(report.lines.map((l) => [l.name, l.city, l.amount, l.sessions, l.oldest]), [
    ["Ani", "Bandung", 26000, 2, "2026-12-09"],
    ["Cici", "Jakarta", 18000, 1, "2026-12-16"],
  ]);
  const text = arrearsText(report, "2026-12-21", "https://app.example.com/");
  assert.match(text, /2 atlet menunggak, total <b>Rp44\.000<\/b>/);
  assert.match(text, /app\.example\.com\/dashboard\/kas/);
  assert.match(arrearsText({ lines: [], total: 0 }, "2026-12-21", "x"), /Semua lunas/);
});

test("upcoming birthdays: nearest first, across the new year, text", () => {
  const people = [
    { name: "Ani", birthDate: "2004-01-02" },
    { name: "Budi", birthDate: "2000-12-22" },
    { name: "Cici", birthDate: "2001-06-01" },
  ];
  const list = upcomingBirthdays("2026-12-22", people, 30);
  assert.deepEqual(list.map((b) => [b.name, b.date, b.daysUntil, b.age]), [
    ["Budi", "2026-12-22", 0, 26],
    ["Ani", "2027-01-02", 11, 23],
  ]);
  const text = upcomingBirthdayText(list, 30, 3);
  assert.match(text, /22 Des: <b>Budi<\/b> \(ke-26\), <b>hari ini<\/b>/);
  assert.match(text, /2 Jan: <b>Ani<\/b> \(ke-23\), 11 hari lagi/);
  assert.match(upcomingBirthdayText([], 30, 3), /Tidak ada .* 30 hari.*3 atlet/s);
});
