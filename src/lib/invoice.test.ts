import assert from "node:assert/strict";
import test from "node:test";
import {
  addDays,
  formatInvoiceNumber,
  formatRupiah,
  invoiceStatus,
  invoiceTotals,
  terbilang,
  validateInvoiceInput,
  validatePayment,
  validateSettings,
  waNumber,
  whatsappText,
  type Invoice,
} from "./invoice.ts";

const account = { id: "a1", bank: "BCA", number: "1234567890", holder: "Crown Allstar" };
const baseInput = {
  issueDate: "2026-12-15",
  dueDate: "2026-12-22",
  client: { name: "PT Contoh", organization: "", phone: "0812-3456-7890", email: "", address: "" },
  items: [
    { description: "Penampilan cheer 10 menit", qty: 1, unitPrice: 3_500_000 },
    { description: "Transport", qty: 2, unitPrice: 250_000 },
  ],
  discount: 500_000,
  account,
  notes: "DP 50%",
};

const invoice = (overrides: Partial<Invoice> = {}): Invoice => ({
  ...baseInput,
  id: "x",
  number: "INV/CROWN/2026/12/001",
  payments: [],
  cancelled: false,
  ...overrides,
});

test("nomor invoice: prefix, tahun, bulan 2 digit, urutan 3 digit", () => {
  assert.equal(formatInvoiceNumber(2026, 12, 1), "INV/CROWN/2026/12/001");
  assert.equal(formatInvoiceNumber(2027, 3, 45), "INV/CROWN/2027/03/045");
  assert.equal(formatInvoiceNumber(2027, 3, 1234), "INV/CROWN/2027/03/1234");
});

test("total: subtotal - diskon, sisa dikurangi pembayaran", () => {
  const t = invoiceTotals({ ...baseInput, payments: [{ id: "p", date: "2026-12-16", amount: 1_000_000, note: "" }] });
  assert.deepEqual(t, { subtotal: 4_000_000, discount: 500_000, total: 3_500_000, paid: 1_000_000, remaining: 2_500_000 });
});

test("status: belum bayar, DP, lunas, lewat jatuh tempo, batal", () => {
  assert.equal(invoiceStatus(invoice(), "2026-12-15"), "unpaid");
  assert.equal(invoiceStatus(invoice({ payments: [{ id: "p", date: "2026-12-16", amount: 1, note: "" }] }), "2026-12-20"), "partial");
  assert.equal(invoiceStatus(invoice(), "2026-12-23"), "overdue");
  assert.equal(invoiceStatus(invoice({ payments: [{ id: "p", date: "2026-12-16", amount: 3_500_000, note: "" }] }), "2027-01-30"), "paid");
  assert.equal(invoiceStatus(invoice({ cancelled: true }), "2026-12-15"), "cancelled");
  // Jatuh tempo hari ini masih belum lewat.
  assert.equal(invoiceStatus(invoice(), "2026-12-22"), "unpaid");
});

test("terbilang Rupiah", () => {
  assert.equal(terbilang(0), "Nol rupiah");
  assert.equal(terbilang(11), "Sebelas rupiah");
  assert.equal(terbilang(115), "Seratus lima belas rupiah");
  assert.equal(terbilang(1000), "Seribu rupiah");
  assert.equal(terbilang(1_500_000), "Satu juta lima ratus ribu rupiah");
  assert.equal(terbilang(3_500_250), "Tiga juta lima ratus ribu dua ratus lima puluh rupiah");
  assert.equal(terbilang(2_000_000_000), "Dua miliar rupiah");
  assert.equal(terbilang(101_000), "Seratus satu ribu rupiah");
});

test("format Rupiah dan tanggal", () => {
  assert.equal(formatRupiah(3_500_000), "Rp 3.500.000");
  assert.equal(addDays("2026-12-28", 7), "2027-01-04");
});

test("nomor WA dinormalisasi ke 62", () => {
  assert.equal(waNumber("0812-3456-7890"), "6281234567890");
  assert.equal(waNumber("+62 812 3456 7890"), "6281234567890");
  assert.equal(waNumber("812345678"), "62812345678");
  assert.equal(waNumber("abc"), "");
});

test("pesan WA berisi nomor, total, rekening; sisa hanya kalau sudah ada pembayaran", () => {
  const text = whatsappText(invoice(), "Crown Allstar");
  assert.match(text, /INV\/CROWN\/2026\/12\/001/);
  assert.match(text, /Rp 3\.500\.000/);
  assert.match(text, /BCA 1234567890/);
  assert.doesNotMatch(text, /Sisa/);
  const partial = whatsappText(invoice({ payments: [{ id: "p", date: "2026-12-16", amount: 1_000_000, note: "" }] }), "Crown");
  assert.match(partial, /Sisa: Rp 2\.500\.000/);
});

test("validasi invoice: data benar lolos, angka dibulatkan", () => {
  const r = validateInvoiceInput({ ...baseInput, discount: "500000" });
  assert.equal(r.ok, true);
  if (r.ok) assert.equal(r.value.discount, 500_000);
});

test("validasi invoice menolak data salah", () => {
  const bad = (patch: Record<string, unknown>) => {
    const r = validateInvoiceInput({ ...baseInput, ...patch });
    assert.equal(r.ok, false, JSON.stringify(patch));
    return r.ok ? "" : r.error;
  };
  assert.match(bad({ client: { name: " " } }), /Nama client/);
  assert.match(bad({ items: [] }), /Minimal satu item/);
  assert.match(bad({ items: [{ description: "x", qty: 0, unitPrice: 1 }] }), /Jumlah item 1/);
  assert.match(bad({ items: [{ description: "x", qty: 1, unitPrice: -5 }] }), /Harga item 1/);
  assert.match(bad({ discount: 99_000_000 }), /Diskon melebihi/);
  assert.match(bad({ dueDate: "2026-12-01" }), /Jatuh tempo/);
  assert.match(bad({ issueDate: "2026-02-30" }), /Tanggal invoice/);
  assert.match(bad({ account: { bank: "BCA", number: "", holder: "x" } }), /rekening/);
});

test("validasi pembayaran: tidak boleh melebihi sisa", () => {
  assert.equal(validatePayment({ date: "2026-12-16", amount: 1000 }, 1000).ok, true);
  const over = validatePayment({ date: "2026-12-16", amount: 1001 }, 1000);
  assert.equal(over.ok, false);
  assert.equal(validatePayment({ date: "2026-12-16", amount: 0 }, 1000).ok, false);
});

test("validasi pengaturan: rekening wajib lengkap", () => {
  const ok = validateSettings({ orgName: "Crown", defaultDueDays: 7, accounts: [account] });
  assert.equal(ok.ok, true);
  assert.equal(validateSettings({ orgName: "Crown", defaultDueDays: 7, accounts: [{ bank: "BCA" }] }).ok, false);
  assert.equal(validateSettings({ orgName: "", defaultDueDays: 7 }).ok, false);
  assert.equal(validateSettings({ orgName: "Crown", defaultDueDays: 1.5 }).ok, false);
});
