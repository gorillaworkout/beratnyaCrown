import { countsForArrears, type ArrearsAthleteRef } from "./arrears.ts";
import { kasOutstanding, type KasPayment } from "./kas-payment.ts";

/**
 * Settling kas: the rules every server path that marks crown-kas-daily rows as paid shares
 * (the Kas page through /api/kas/bulk-pay, and /bayarkas in the Telegram bot).
 */

export type SettledVia = "web" | "telegram";

/** Who can pay kas: an athlete that exists and is neither kasExempt nor vakum (the same people who can owe it). */
export function canPayKas(athlete: ArrearsAthleteRef | undefined): boolean {
  return countsForArrears(athlete);
}

/** The fields to merge into a row that still owes: paid in full, with who settled it and how. */
export function settlePatch(row: KasPayment, via: SettledVia, by: string): {
  paidAmount: number;
  isSettled: true;
  updatedVia: SettledVia;
  updatedBy: string;
} | null {
  if (kasOutstanding(row) <= 0) return null;
  return { paidAmount: row.totalBilled ?? 0, isSettled: true, updatedVia: via, updatedBy: by };
}
