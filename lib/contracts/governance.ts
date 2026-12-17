/**
 * Milestone 6 (governance and hardening) contracts. Owner: coordinator. Written 2026-12-17.
 *
 * API surface (WS-BE implements, WS-FE consumes; JSON; every route is scoped to the caller's organization by the session):
 *   GET    /api/usage                          -                  -> UsageView            (all roles; numbers only)
 *   GET    /api/audit?limit&cursor&action&from&to  AuditQuery     -> AuditPage            (Admin only; Reviewers and Researchers get 403)
 *   GET    /api/org/cancel                     -                  -> CancellationView     (all roles)
 *   POST   /api/org/cancel                     CancelOrgInput     -> CancellationView     (Admin only; the typed phrase is the second confirmation)
 *   POST   /api/org/cancel/undo                -                  -> CancellationView     (Admin only; only while the 30 days run)
 *   POST   /api/privacy/erase-contact          EraseContactInput  -> EraseContactResult   (Admin only; an objection or a deletion request for one saved contact)
 *   POST   /api/privacy/retention              (tick secret)      -> RetentionResult      (counts only; called by the same scheduler as the Autopilot tick)
 *
 * Rules every route and screen keeps:
 *  - Numbers, ids and fixed words only. An audit row, a usage number, a cancellation view or an erase result never holds a contact name, a headline, a profile link, an email address or a message text.
 *  - Caps (FR-CAP-1..3): counted per organization. At 80% the usage view says `warning`; at 100% a NEW unit of work is refused with the error `CAP_REACHED` (409); work that already started finishes.
 *  - A cancelled organization is read-only for 30 days (FR-CAP-5): every write is refused with `ORG_READ_ONLY` (409); reads and exports still work; after the 30 days the data is deleted except a deletion record.
 */
import { z } from "zod";

const Count = z.number().int().min(0);

// ---------------------------------------------------------------------------------------------------------------------
// Caps and usage (FR-CAP-1..3)
// ---------------------------------------------------------------------------------------------------------------------

/** The things that are capped. `research_runs` and `drafts` are per calendar month (UTC); `import_rows` is per import file; `active_companies` is a total; `pages_per_company` is per research run. */
export const CAP_METRICS = ["research_runs", "drafts", "import_rows", "active_companies", "pages_per_company"] as const;
export const CapMetric = z.enum(CAP_METRICS);
export type CapMetric = z.infer<typeof CapMetric>;

/** The defaults of FR-CAP-1. */
export const CAP_DEFAULTS: Readonly<Record<CapMetric, number>> = {
  research_runs: 500,
  drafts: 200,
  import_rows: 1000,
  active_companies: 5000,
  pages_per_company: 10,
};

/** Share of a cap at which the screens warn (FR-CAP-2). */
export const CAP_WARNING_SHARE = 0.8;

export const CapState = z.enum(["OK", "WARNING", "REACHED"]);
export type CapState = z.infer<typeof CapState>;

/** The state of one cap: OK below 80%, WARNING from 80% up to the cap, REACHED at 100% or more. A cap of 0 is REACHED. */
export function capStateOf(used: number, limit: number): CapState {
  if (limit <= 0 || used >= limit) return "REACHED";
  return used >= limit * CAP_WARNING_SHARE ? "WARNING" : "OK";
}

export const UsageLine = z.object({
  metric: CapMetric,
  used: Count,
  limit: Count,
  state: CapState,
  /** Plain one-sentence explanation shown beside the number (NFR-UX-2). No names. */
  explanation: z.string().min(1).max(300),
});
export type UsageLine = z.infer<typeof UsageLine>;

export const UsageView = z.object({
  /** First day of the month the monthly numbers belong to (UTC), `YYYY-MM-01`. */
  period: z.iso.date(),
  lines: z.array(UsageLine).length(CAP_METRICS.length),
});
export type UsageView = z.infer<typeof UsageView>;

/** The plain message the API answers with when a cap is reached (409 `CAP_REACHED`). `fields.metric` holds the metric name. */
export const capReachedMessage = (metric: CapMetric): string => `Your organization has reached its ${CAP_LABEL[metric]} limit. Work already started will finish; new work can start when the limit resets or is raised.`;

export const CAP_LABEL: Readonly<Record<CapMetric, string>> = {
  research_runs: "monthly research",
  drafts: "monthly draft",
  import_rows: "import size",
  active_companies: "company",
  pages_per_company: "pages per company",
};

// ---------------------------------------------------------------------------------------------------------------------
// The audit log (FR-LOG-1, FR-LOG-4, FR-LOG-5)
// ---------------------------------------------------------------------------------------------------------------------

export const AUDIT_PAGE_MAX = 100;

export const AuditQuery = z.object({
  limit: z.coerce.number().int().min(1).max(AUDIT_PAGE_MAX).default(50),
  /** The id of the last row of the previous page (newest first, so the next page holds older rows). */
  cursor: z.coerce.number().int().min(1).max(Number.MAX_SAFE_INTEGER).optional(),
  /** One action name, exactly as written in the log (for example `ROLES_CHANGED`). */
  action: z.string().trim().min(1).max(80).regex(/^[A-Z0-9_]+$/).optional(),
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
});
export type AuditQuery = z.infer<typeof AuditQuery>;

/** One row as the Admin sees it. `details` holds ids, words and numbers only; the server removes any key that is not on the safe list (see `AUDIT_DETAIL_KEY_RE`). `actor_email` is the member's own sign-in address (null for the system). */
export const AuditRowView = z.object({
  id: z.number().int().min(1),
  at: z.iso.datetime({ offset: true }),
  action: z.string().min(1),
  actor: z.string().nullable(),
  actor_email: z.string().nullable(),
  target_type: z.string().nullable(),
  target_id: z.string().nullable(),
  details: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null(), z.array(z.union([z.string(), z.number()]))])),
});
export type AuditRowView = z.infer<typeof AuditRowView>;

export const AuditPage = z.object({
  rows: z.array(AuditRowView),
  /** The id to pass as `cursor` for the next (older) page; null on the last page. */
  next_cursor: z.number().int().min(1).nullable(),
});
export type AuditPage = z.infer<typeof AuditPage>;

/** A detail key that is never shown, whatever its value: a name, a link, an address, a text, a secret. */
export const AUDIT_DETAIL_KEY_RE = /name|email|url|link|text|body|subject|headline|phone|token|secret|password|key|snippet|markdown|content|message/i;

// ---------------------------------------------------------------------------------------------------------------------
// Account cancellation (FR-CAP-5, AC34)
// ---------------------------------------------------------------------------------------------------------------------

export const CANCELLATION_READ_ONLY_DAYS = 30;
/** The second confirmation: the Admin types this exact phrase (the first confirmation is opening the dialog and pressing Continue). */
export const CANCEL_PHRASE = "CANCEL MY ORGANIZATION";

export const CancelOrgInput = z.object({ confirm: z.literal(CANCEL_PHRASE, { error: `Type ${CANCEL_PHRASE} exactly to confirm.` }) }).strict();
export type CancelOrgInput = z.infer<typeof CancelOrgInput>;

export const CancellationState = z.enum(["ACTIVE", "READ_ONLY"]);
export type CancellationState = z.infer<typeof CancellationState>;

export const CancellationView = z.object({
  state: CancellationState,
  /** When the cancellation was confirmed (null while ACTIVE). */
  cancelled_at: z.iso.datetime({ offset: true }).nullable(),
  /** The end of the read-only time: everything is deleted after it, except a deletion record (null while ACTIVE). */
  delete_after: z.iso.datetime({ offset: true }).nullable(),
});
export type CancellationView = z.infer<typeof CancellationView>;

// ---------------------------------------------------------------------------------------------------------------------
// Data-subject requests and retention (NFR-PRIV-2, NFR-PRIV-4)
// ---------------------------------------------------------------------------------------------------------------------

export const EraseKind = z.enum(["OBJECTION", "DELETION"]);
export type EraseKind = z.infer<typeof EraseKind>;

/** Erases one saved contact (by its id, never by name). OBJECTION also suppresses the company (the person asked not to be contacted); DELETION only removes the data. */
export const EraseContactInput = z.object({ contact_id: z.uuid(), kind: EraseKind }).strict();
export type EraseContactInput = z.infer<typeof EraseContactInput>;

/** Counts only: what was removed. */
export const EraseContactResult = z.object({
  kind: EraseKind,
  contact_removed: z.boolean(),
  tasks_removed: Count,
  replies_removed: Count,
  drafts_unlinked: Count,
  company_suppressed: z.boolean(),
});
export type EraseContactResult = z.infer<typeof EraseContactResult>;

/** Retention periods (PRD 5.7 and CR-016 D11), in days. The job removes what is older and keeps the audit entry and the suppression list. */
export const RETENTION_DAYS = {
  findings: 365,
  drafts: 365,
  run_logs: 730,
  linkedin_tasks: 90,
  unused_contacts: 365,
} as const;

/** Counts only. */
export const RetentionResult = z.object({
  findings_removed: Count,
  drafts_removed: Count,
  run_logs_removed: Count,
  linkedin_tasks_removed: Count,
  contacts_removed: Count,
  cancelled_organizations_deleted: Count,
});
export type RetentionResult = z.infer<typeof RetentionResult>;

/** Audit actions of M6 (a list of its own, like the Autopilot's). Each row holds ids, words and counts only. */
export const M6_AUDIT_ACTIONS = ["CAP_REACHED", "ORG_CANCELLED", "ORG_CANCEL_UNDONE", "ORG_DELETED", "CONTACT_ERASED", "RETENTION_RUN", "AUDIT_VIEWED"] as const;
export type M6AuditAction = (typeof M6_AUDIT_ACTIONS)[number];
