import { kasOutstanding, type KasPayment } from "./kas-payment.ts";

/**
 * Tunggakan: the one rule for who owes kas and how much.
 *
 * A crown-kas-daily row counts as arrears when it still has kasOutstanding > 0 and its athlete still exists
 * and is neither kasExempt nor vakum. The Kas page, the Atlet page, /kas, the Monday recap and the city
 * balances all read arrears from here, so they always agree.
 */

export type ArrearsAthleteRef = { id?: string; name?: string; city?: string | null; kasExempt?: boolean; vakum?: boolean };
export type ArrearsRowRef = KasPayment & { athleteId?: string; name?: string; date?: string; billedCity?: string };

export type AthleteArrears = { athleteId: string; name: string; city: string; amount: number; sessions: number; oldest: string };

/** Whether an athlete's unpaid rows count as arrears. */
export function countsForArrears(athlete: ArrearsAthleteRef | undefined): boolean {
  return !!athlete && !athlete.kasExempt && !athlete.vakum;
}

/** The unpaid rows that count, in their original order. */
export function arrearsRows<R extends ArrearsRowRef>(rows: readonly R[], athletes: readonly ArrearsAthleteRef[]): R[] {
  const byId = new Map(athletes.filter((a) => a.id).map((a) => [a.id as string, a]));
  return rows.filter((row) => !!row.athleteId && kasOutstanding(row) > 0 && countsForArrears(byId.get(row.athleteId)));
}

/** Arrears per athlete id. */
export function arrearsByAthlete(rows: readonly ArrearsRowRef[], athletes: readonly ArrearsAthleteRef[]): Map<string, AthleteArrears> {
  const byId = new Map(athletes.filter((a) => a.id).map((a) => [a.id as string, a]));
  const out = new Map<string, AthleteArrears>();
  for (const row of arrearsRows(rows, athletes)) {
    const athlete = byId.get(row.athleteId as string);
    const line = out.get(row.athleteId as string) ?? {
      athleteId: row.athleteId as string,
      name: String(athlete?.name || row.name || "Tanpa nama").trim(),
      city: String(athlete?.city || row.billedCity || "").trim() || "Tanpa kota",
      amount: 0,
      sessions: 0,
      oldest: row.date ?? "",
    };
    line.amount += kasOutstanding(row);
    line.sessions += 1;
    if (row.date && (!line.oldest || row.date < line.oldest)) line.oldest = row.date;
    out.set(line.athleteId, line);
  }
  return out;
}

/** Arrears per athlete sorted by city, then amount, plus the total. */
export function arrearsReport(rows: readonly ArrearsRowRef[], athletes: readonly ArrearsAthleteRef[]): { lines: AthleteArrears[]; total: number } {
  const lines = [...arrearsByAthlete(rows, athletes).values()].sort(
    (a, b) => a.city.localeCompare(b.city) || b.amount - a.amount || a.name.localeCompare(b.name),
  );
  return { lines, total: lines.reduce((sum, l) => sum + l.amount, 0) };
}
