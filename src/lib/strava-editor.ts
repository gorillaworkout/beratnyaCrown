// Who may paste/save running data on /dashboard/lari. Pure so node:test can cover it.
// The allowlist comes from the STRAVA_EDITOR_EMAILS env var (comma separated, case-insensitive),
// so no email is hardcoded in this public repo. Unset or empty = nobody (fail closed).

export function parseEditorEmails(value: string | undefined | null): Set<string> {
  return new Set(
    (value ?? "")
      .split(",")
      .map((e) => e.trim().toLowerCase())
      .filter((e) => e.includes("@")),
  );
}

/** token = verified Firebase ID token claims. Requires email_verified === true (Google sign-in sets it). */
export function isStravaEditor(token: { email?: unknown; email_verified?: unknown } | null | undefined, envValue: string | undefined | null): boolean {
  const allow = parseEditorEmails(envValue);
  if (allow.size === 0 || !token) return false;
  if (typeof token.email !== "string" || token.email_verified !== true) return false;
  return allow.has(token.email.trim().toLowerCase());
}
