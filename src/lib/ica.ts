// Verifikasi anggota lewat nomor ID card ICA. Pure (tanpa Firebase) supaya bisa dites node:test.

export type IcaProfile = { icaId: string; memberCode: string; name: string; birthDate: string };

export type IcaStatus = "none" | "pending" | "verified" | "revoked";

/** Baris di tab "ID ICA" pada Data Atlet. Hanya dikirim ke admin. */
export type IcaRow = {
  uid: string;
  email: string;
  gmailName: string;
  crownName: string;
  status: IcaStatus;
  source: "ica" | "manual" | "";
  icaName: string;
  memberCode: string;
  birthDate: string;
  claimedName: string;
  /** Email akun lain yang melapor bahwa ID ini miliknya. */
  disputedBy: string[];
};

/** "32 2604-8812 3" -> "32260488123"; null kalau bukan bentuk nomor ID ICA. */
export function normalizeMemberCode(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const code = raw.replace(/[\s.-]/g, "").toUpperCase();
  return /^[A-Z0-9]{6,20}$/.test(code) ? code : null;
}

/** "Budi Santoso" -> "Bu** Sa*****": cukup dikenali pemiliknya sebelum menekan Ya. */
export function maskName(name: string): string {
  return name
    .trim()
    .split(/\s+/)
    .map((word) => word.slice(0, 2) + "*".repeat(Math.max(0, word.length - 2)))
    .join(" ");
}

export function parseIcaProfile(row: unknown): IcaProfile | null {
  if (!row || typeof row !== "object") return null;
  const r = row as Record<string, unknown>;
  const name = typeof r.display_name === "string" ? r.display_name.trim() : "";
  if (typeof r.id !== "string" || typeof r.member_code !== "string" || !name) return null;
  const birthDate = typeof r.birth_date === "string" ? r.birth_date.slice(0, 10) : "";
  return { icaId: r.id, memberCode: r.member_code, name, birthDate: /^\d{4}-\d{2}-\d{2}$/.test(birthDate) ? birthDate : "" };
}

const words = (value: string) =>
  value.toLowerCase().normalize("NFD").replace(/[^a-z]+/g, " ").split(" ").filter((w) => w.length >= 3);

/**
 * true kalau nama ICA tidak punya satu kata pun yang muncul di nama Crown, nama Gmail, atau email.
 * Hanya penanda "perlu dicek": nama panggilan yang sah juga bisa kena.
 */
export function nameLooksDifferent(icaName: string, others: string[]): boolean {
  const ica = words(icaName);
  const rest = others.map((o) => o.split("@")[0]).flatMap(words);
  if (!ica.length || !rest.length) return false;
  return !ica.some((a) => rest.some((b) => a.includes(b) || b.includes(a)));
}

export const ICA_ATTEMPT_LIMIT = 20;
export const ICA_ATTEMPT_WINDOW_MS = 15 * 60 * 1000;
