/**
 * Canonical email-format rule (decision P-09, anomaly AN-10).
 * The SAME pattern is used by the Zod schema below and by the Postgres CHECK constraint
 * on contacts.email (supabase/migrations/*_be_m0_schema_draft.sql). Keep them identical;
 * spike SP-04 verifies they agree.
 *
 * This checks FORMAT only. It never contacts mail servers and never marks an email as
 * "verified" (FR-REC-2, prohibited action P2).
 */
import { z } from "zod";

/** Postgres-compatible pattern (used with the case-insensitive ~* operator in SQL). */
export const EMAIL_PATTERN_SOURCE = "^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$";

export const EMAIL_REGEX = new RegExp(EMAIL_PATTERN_SOURCE, "i");

export const EmailAddress = z
  .string()
  .trim()
  .max(320)
  .regex(EMAIL_REGEX, { message: "Invalid email format" });

/** Domain part of an email, lower-cased (for free-mail and domain-mismatch checks). */
export function emailDomain(email: string): string | null {
  const at = email.lastIndexOf("@");
  if (at < 1 || at === email.length - 1) return null;
  return email.slice(at + 1).trim().toLowerCase();
}
