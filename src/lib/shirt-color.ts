/** Training shirts in rotation order. */
export const SHIRT_COLORS = [
  { name: "Merah", hex: "#ef4444" },
  { name: "Hitam", hex: "#374151" },
  { name: "Biru", hex: "#3b82f6" },
  { name: "Orange", hex: "#f97316" },
  { name: "Ungu", hex: "#8b5cf6" },
  { name: "Pink", hex: "#ec4899" },
  { name: "Kuning", hex: "#eab308" },
  { name: "Hijau", hex: "#22c55e" },
] as const;

export type ShirtColor = (typeof SHIRT_COLORS)[number];

/**
 * Index into SHIRT_COLORS for a date (YYYY-MM-DD) when the schedule does not name a shirt.
 * Wednesday, Saturday and Sunday count as three sessions a week from Wednesday 1 April 2026,
 * and the shirts rotate one per session; any other day uses its distance from that date.
 */
export function rotationShirtIndex(dateStr: string): number {
  const parts = dateStr.split("-");
  if (parts.length !== 3) return 0;
  const [y, m, d] = parts.map((p) => parseInt(p, 10));
  const diffDays = Math.floor((Date.UTC(y, m - 1, d) - Date.UTC(2026, 3, 1)) / 86_400_000);
  const dayOfWeek = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  const weekNumber = Math.floor(diffDays / 7);
  const sessionIndexInWeek = dayOfWeek === 3 ? 0 : dayOfWeek === 6 ? 1 : dayOfWeek === 0 ? 2 : -1;
  if (sessionIndexInWeek < 0) return Math.abs(diffDays) % SHIRT_COLORS.length;
  return Math.abs(weekNumber * 3 + sessionIndexInWeek) % SHIRT_COLORS.length;
}

/** The shirt for a session: the one saved on the schedule, otherwise the rotation's. */
export function shirtFor(dateStr: string, saved?: { name?: string; hex?: string } | null): ShirtColor | { name: string; hex: string } {
  if (saved?.name && saved?.hex) return { name: saved.name, hex: saved.hex };
  return SHIRT_COLORS[rotationShirtIndex(dateStr)];
}
