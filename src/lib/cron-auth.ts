import { timingSafeEqual } from "crypto";

export function bearerMatches(header: string | null, secret: string): boolean {
  if (!header || !secret) return false;
  const expected = `Bearer ${secret}`;
  const given = Buffer.from(header);
  const wanted = Buffer.from(expected);
  if (given.length !== wanted.length) return false;
  return timingSafeEqual(given, wanted);
}

/** Constant-time compare of a raw header value against a secret (empty or short secrets never match). */
export function secretMatches(given: string | null, secret: string | undefined, minLength = 32): boolean {
  if (!given || !secret || secret.length < minLength) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(secret);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}
