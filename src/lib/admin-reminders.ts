// Daily Telegram digests for the admin group: athlete birthdays and the weekly kas arrears recap.
// Pure (no Firebase) so node:test can run it; the cron route loads the data.
import { kasOutstanding } from "./kas-payment.ts";
import { escapeHtml } from "./telegram.ts";

const rupiah = (n: number) => `Rp${Math.round(n).toLocaleString("id-ID")}`;

export type BirthdayPerson = { name: string; birthDate: string };

/**
 * People whose birthday is `today` (YYYY-MM-DD, Jakarta). Born on 29 Feb = celebrated on 28 Feb in non-leap years.
 * age is null when the birth year looks wrong (not 3–100).
 */
export function birthdaysOn(today: string, people: readonly BirthdayPerson[]): { name: string; age: number | null }[] {
  const [year, month, day] = today.split("-").map(Number);
  const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  return people
    .filter((p) => /^\d{4}-\d{2}-\d{2}$/.test(p.birthDate) && p.name.trim())
    .filter((p) => {
      const [, m, d] = p.birthDate.split("-").map(Number);
      if (m === month && d === day) return true;
      return !leap && m === 2 && d === 29 && month === 2 && day === 28;
    })
    .map((p) => {
      const age = year - Number(p.birthDate.slice(0, 4));
      return { name: p.name.trim(), age: age >= 3 && age <= 100 ? age : null };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

export function birthdayText(list: { name: string; age: number | null }[]): string | null {
  if (list.length === 0) return null;
  const lines = list.map((p) => `• <b>${escapeHtml(p.name)}</b>${p.age ? ` (ke-${p.age})` : ""}`);
  return [`🎂 <b>Ulang tahun hari ini</b>`, ...lines, "", "Jangan lupa ucapkan selamat ya!"].join("\n");
}

export type ArrearsRow = { athleteId?: string; name?: string; date?: string; billedCity?: string; totalBilled?: number; paidAmount?: number; isSettled?: boolean };
export type ArrearsAthlete = { id: string; name?: string; city?: string | null };

export type ArrearsLine = { athleteId: string; name: string; city: string; amount: number; sessions: number; oldest: string };

/** Same rule as the Kas page "Tunggakan" tab: every crown-kas-daily row with kasOutstanding > 0. */
export function summarizeArrearsReport(rows: readonly ArrearsRow[], athletes: readonly ArrearsAthlete[]): { lines: ArrearsLine[]; total: number } {
  const byId = new Map(athletes.map((a) => [a.id, a]));
  const lines = new Map<string, ArrearsLine>();
  for (const row of rows) {
    const outstanding = kasOutstanding(row);
    if (!row.athleteId || outstanding <= 0) continue;
    const athlete = byId.get(row.athleteId);
    const line = lines.get(row.athleteId) ?? {
      athleteId: row.athleteId,
      name: String(athlete?.name || row.name || "Tanpa nama").trim(),
      city: String(athlete?.city || row.billedCity || "").trim() || "Tanpa kota",
      amount: 0,
      sessions: 0,
      oldest: row.date ?? "",
    };
    line.amount += outstanding;
    line.sessions += 1;
    if (row.date && (!line.oldest || row.date < line.oldest)) line.oldest = row.date;
    lines.set(row.athleteId, line);
  }
  const sorted = [...lines.values()].sort((a, b) => a.city.localeCompare(b.city) || b.amount - a.amount || a.name.localeCompare(b.name));
  return { lines: sorted, total: sorted.reduce((sum, l) => sum + l.amount, 0) };
}

const shortDate = (iso: string) =>
  iso ? new Date(`${iso}T00:00:00Z`).toLocaleDateString("id-ID", { day: "numeric", month: "short", timeZone: "UTC" }) : "";

export function arrearsText(report: { lines: ArrearsLine[]; total: number }, today: string, appUrl: string): string {
  const header = `💰 <b>Rekap tunggakan kas</b> · ${escapeHtml(shortDate(today))}`;
  if (report.lines.length === 0) return `${header}\n\nSemua lunas, tidak ada tunggakan. 🎉`;
  const out = [header, `Total <b>${rupiah(report.total)}</b> dari ${report.lines.length} atlet.`];
  let city = "";
  for (const line of report.lines) {
    if (line.city !== city) {
      city = line.city;
      const cityTotal = report.lines.filter((l) => l.city === city).reduce((s, l) => s + l.amount, 0);
      out.push("", `<b>${escapeHtml(city)}</b> · ${rupiah(cityTotal)}`);
    }
    out.push(`• ${escapeHtml(line.name)}: ${rupiah(line.amount)} (${line.sessions} sesi, sejak ${escapeHtml(shortDate(line.oldest))})`);
  }
  out.push("", `Detail dan pembayaran: ${escapeHtml(appUrl.replace(/\/+$/, ""))}/dashboard/kas (tab Tunggakan).`);
  return out.join("\n");
}
