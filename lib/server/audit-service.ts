/**
 * Milestone 6 (FR-LOG-1, FR-LOG-4, FR-LOG-5): reading the audit log. GET /api/audit is for Admins only (Reviewers and Researchers get 403 from the route's role check). Newest first, paged by a
 * cursor (the id of the last row of the previous page), filtered by one action and a date range.
 *
 * Privacy rule (binding): a row leaves the server with ids, fixed words, numbers and booleans only. Every detail key that matches `AUDIT_DETAIL_KEY_RE` (a name, an address, a link, a text, a secret)
 * is removed whatever its value; a value that is not a plain string, number, boolean, null or a list of strings and numbers is removed too (no nested objects), and so is a string value that looks
 * like an address or a link. The one personal value in a row is `actor_email`, the member's own sign-in address, and only for the Admin of the same organization.
 * Reading the log writes no audit row (the log would grow with every look, and FR-LOG-1 asks for what people DO to data, not who looked).
 *
 * This file never writes `audit_events`.
 */
import { AUDIT_DETAIL_KEY_RE, AUDIT_PAGE_MAX, type AuditPage, type AuditQuery, type AuditRowView } from "@/lib/contracts/governance";
import type { SessionContext } from "./auth";
import { getDeps } from "./deps";
import { ApiError } from "./errors";
import type { AuditStoredRow } from "./audit-read-store";

export const AUDIT_ADMIN_ONLY_MESSAGE = "Only an Admin can read the audit log.";
export const AUDIT_RANGE_MESSAGE = "The start date must not be after the end date.";

type DetailValue = AuditRowView["details"][string];

/** A string that looks like an email address or a link: never shown, whatever the key (an id or a fixed word never looks like this). */
const PERSONAL_VALUE_RE = /@|:\/\/|\bwww\./i;
const looksPersonal = (v: string): boolean => PERSONAL_VALUE_RE.test(v);

function safeValue(v: unknown): DetailValue | undefined {
  if (v === null || typeof v === "boolean") return v;
  if (typeof v === "number") return Number.isFinite(v) ? v : undefined;
  if (typeof v === "string") return looksPersonal(v) ? undefined : v.slice(0, 200);
  if (Array.isArray(v)) {
    const out: (string | number)[] = [];
    for (const x of v.slice(0, 50)) {
      if (typeof x === "number" && Number.isFinite(x)) out.push(x);
      else if (typeof x === "string" && !looksPersonal(x)) out.push(x.slice(0, 200));
      else return undefined; // one unsafe element drops the whole list: a half list would mislead
    }
    return out;
  }
  return undefined;
}

/** The details of one row with every unsafe key and value removed. Exported for the tests. */
export function safeDetails(details: Record<string, unknown>): AuditRowView["details"] {
  const out: AuditRowView["details"] = {};
  for (const [key, value] of Object.entries(details)) {
    if (AUDIT_DETAIL_KEY_RE.test(key)) continue;
    const safe = safeValue(value);
    if (safe !== undefined) out[key] = safe;
  }
  return out;
}

const dayStart = (day: string): string => `${day}T00:00:00.000Z`;
const nextDayStart = (day: string): string => new Date(Date.parse(dayStart(day)) + 24 * 3_600_000).toISOString();

/** GET /api/audit (Admin). */
export async function listAudit(ctx: SessionContext, q: AuditQuery): Promise<AuditPage> {
  if (!ctx.roles.includes("admin")) throw new ApiError("FORBIDDEN", AUDIT_ADMIN_ONLY_MESSAGE);
  if (q.from !== undefined && q.to !== undefined && q.from > q.to) throw new ApiError("VALIDATION_FAILED", AUDIT_RANGE_MESSAGE, { from: AUDIT_RANGE_MESSAGE });
  const limit = Math.min(Math.max(q.limit, 1), AUDIT_PAGE_MAX);
  const { store } = await getDeps();
  const stored = await store.listAuditEvents(ctx.org.id, {
    limit,
    ...(q.cursor === undefined ? {} : { cursor: q.cursor }),
    ...(q.action === undefined ? {} : { action: q.action }),
    ...(q.from === undefined ? {} : { fromIso: dayStart(q.from) }),
    ...(q.to === undefined ? {} : { toIso: nextDayStart(q.to) }),
  });
  const page: AuditStoredRow[] = stored.slice(0, limit);
  const actors = [...new Set(page.map((r) => r.actor).filter((a): a is string => a !== null))];
  const emails = actors.length > 0 ? await store.emailsFor(actors) : {};
  const rows: AuditRowView[] = page.map((r) => ({
    id: r.id,
    at: new Date(r.at).toISOString(),
    action: r.action,
    actor: r.actor,
    actor_email: r.actor === null ? null : (emails[r.actor] ?? null),
    target_type: r.target_type,
    target_id: r.target_id !== null && looksPersonal(r.target_id) ? null : r.target_id,
    details: safeDetails(r.details),
  }));
  const next = stored.length > limit && page.length > 0 ? page[page.length - 1].id : null;
  return { rows, next_cursor: next };
}
