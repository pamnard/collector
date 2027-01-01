/**
 * Service host auth token (#336 / #551 / #1015).
 *
 * Ephemeral per-session token kept strictly in memory (passed from parent
 * supervisor over stdin pipe; never written to disk).
 */

import { randomBytes, timingSafeEqual } from "node:crypto";

const TOKEN_BYTES = 32;

export function generateServiceHostToken(): string {
  return randomBytes(TOKEN_BYTES).toString("base64url");
}

export function tokensEqual(expected: string, provided: string): boolean {
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(provided, "utf8");
  if (a.length !== b.length) {
    return false;
  }
  return timingSafeEqual(a, b);
}
