/**
 * What the Milestone 6 screens say and decide (usage, audit log, cancellation, the cap banner, erasing a contact). Pure functions and fixed sentences, so the screens are tested with markup
 * alone. Owner: WS-FE.
 *
 * Privacy rule: these screens show numbers, ids, dates and fixed words only. The audit log is read by an Admin and still never draws a key that looks like a name, an address, a link or a
 * text (the server removes them; this file removes them again, as a second lock). The erase dialog names nothing but the company.
 *
 * Milestone 6 (governance and hardening): FR-CAP-1..5, FR-LOG-1/4/5, NFR-PRIV-4, NFR-UX-2.
 */
import {
  AUDIT_DETAIL_KEY_RE,
  CANCEL_PHRASE,
  CANCELLATION_READ_ONLY_DAYS,
  CAP_LABEL,
  CAP_WARNING_SHARE,
  capReachedMessage,
  type AuditRowView,
  type CancellationView,
  type CapMetric,
  type CapState,
  type EraseContactResult,
  type EraseKind,
  type UsageLine,
  type UsageView,
} from "@/lib/contracts/governance";
import type { Role } from "@/lib/contracts/status";
import { can } from "./permissions";

export const USAGE_HREF = "/settings/usage";
export const AUDIT_HREF = "/settings/audit";
export const CANCEL_HREF = "/settings/cancel";

// ---------------------------------------------------------------------------------------------------------------------
// Who sees what
// ---------------------------------------------------------------------------------------------------------------------

/** Usage is for every role (numbers only). The audit log and the cancellation page are for an Admin; the server checks the role again. */
export const canSeeUsage = (roles: readonly string[] | undefined): boolean => Boolean(roles && roles.length > 0);
export const canSeeAudit = (roles: readonly string[] | undefined): boolean => can(roles, "admin");
export const canCancelOrg = (roles: readonly string[] | undefined): boolean => can(roles, "admin");
export const canErase = (roles: readonly string[] | undefined): boolean => can(roles as readonly Role[] | undefined, "admin");

export const ADMIN_ONLY_NOTE = "Only an admin can open this page. Ask an admin of your organization if you need it.";

// ---------------------------------------------------------------------------------------------------------------------
// Usage
// ---------------------------------------------------------------------------------------------------------------------

export interface MetricWords {
  title: string;
  /** What is counted, in a few words ("this month", "in one file"). */
  unit: string;
  /** What the number means, in one sentence (the server sends its own sentence too; this one is used when it is missing). */
  fallback: string;
}

export const METRIC_WORDS: Record<CapMetric, MetricWords> = {
  research_runs: { title: "Research runs", unit: "this month", fallback: "How many companies were researched this month." },
  drafts: { title: "Drafts", unit: "this month", fallback: "How many drafts were written this month, by a person or by Autopilot." },
  import_rows: { title: "Rows in one import", unit: "per file", fallback: "The most rows one import file may have." },
  active_companies: { title: "Active companies", unit: "in total", fallback: "How many companies are saved in your organization right now." },
  pages_per_company: { title: "Pages per company", unit: "per research run", fallback: "The most pages read on one company's website in one run." },
};

/** The order the screens list the caps in: the ones that grow first. */
export const METRIC_ORDER: readonly CapMetric[] = ["research_runs", "drafts", "active_companies", "import_rows", "pages_per_company"];

export interface CapStateWords {
  label: string;
  /** One sentence (NFR-UX-2). */
  description: string;
  tone: "success" | "warning" | "danger";
}

export const CAP_STATE_WORDS: Record<CapState, CapStateWords> = {
  OK: { label: "Within the limit", description: "You are below 80% of this limit. Nothing is needed.", tone: "success" },
  WARNING: { label: "Close to the limit", description: "You have used 80% or more of this limit. Work still starts, but new work is refused when it is full.", tone: "warning" },
  REACHED: { label: "Limit reached", description: "This limit is full. New work of this kind is refused. Work already started will finish.", tone: "danger" },
};

/** Share used, 0 to 100, rounded down so "99%" never shows for a full bar. A limit of 0 is full. */
export function usagePercent(line: Pick<UsageLine, "used" | "limit">): number {
  if (line.limit <= 0) return 100;
  return Math.min(100, Math.floor((line.used / line.limit) * 100));
}

/** "37 of 200". Numbers use thousands separators. */
export function usageNumbers(line: Pick<UsageLine, "used" | "limit">): string {
  return `${line.used.toLocaleString("en-GB")} of ${line.limit.toLocaleString("en-GB")}`;
}

/** The lines in the screen order. A metric the server did not send is left out (the contract says all five come). */
export function orderedLines(view: UsageView): UsageLine[] {
  return METRIC_ORDER.flatMap((m) => view.lines.filter((l) => l.metric === m));
}

/** The sentence beside a line: the server's own, or the fixed one when it is empty. */
export const explanationOf = (line: UsageLine): string => line.explanation.trim() || METRIC_WORDS[line.metric].fallback;

/** "December 2026" for `2026-12-01`. */
export function periodLabel(period: string): string {
  const d = new Date(`${period}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return period;
  return d.toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
}

export const USAGE_RESET_NOTE = "Research runs and drafts are counted per calendar month (UTC) and start again on the first day of the next month. Active companies is a total. The import and page limits apply to each file and each run.";
export const USAGE_RUNNING_NOTE = "A limit never stops work that already started. A research run or a draft in progress finishes; only new work is refused.";

// ---------------------------------------------------------------------------------------------------------------------
// The banner in the app layout (FR-CAP-2, FR-CAP-5)
// ---------------------------------------------------------------------------------------------------------------------

/** The caps that grow while people work. The two per-file limits are refused on the spot and need no banner. */
export const BANNER_METRICS: readonly CapMetric[] = ["research_runs", "drafts", "active_companies"];

/** "March 2027" style is too vague for a deadline: "17 January 2027". */
export function longDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
}

/** "You have used 85% of your monthly draft limit." */
export function warningSentence(metric: CapMetric, percent: number): string {
  return `You have used ${percent}% of your ${CAP_LABEL[metric]} limit.`;
}

export const cancelledSentence = (deleteAfter: string | null): string => {
  const when = deleteAfter ? longDate(deleteAfter) : "";
  return when ? `This organization is cancelled and read-only until ${when}. You can still export.` : "This organization is cancelled and read-only. You can still export.";
};

export interface BannerModel {
  /** `read_only` wins over the caps; `reached` over `warning`. */
  kind: "read_only" | "reached" | "warning";
  tone: "danger" | "warn";
  title: string;
  /** One sentence per thing that needs attention, at most three. */
  lines: string[];
  /** Where "See the numbers" goes. */
  href: string;
  linkLabel: string;
}

/**
 * What the banner says, or null for a quiet organization. A cancelled organization shows only its own sentence (the caps no longer matter). Otherwise a reached cap shows the contract's
 * `CAP_REACHED` sentence, and a warning (80% up to the limit) shows "You have used N% of ...". A line is added only for the three caps that grow while people work.
 */
export function bannerFor(usage: UsageView | null, cancellation: CancellationView | null): BannerModel | null {
  if (cancellation && cancellation.state === "READ_ONLY") {
    return { kind: "read_only", tone: "danger", title: "Read-only", lines: [cancelledSentence(cancellation.delete_after)], href: CANCEL_HREF, linkLabel: "See the details" };
  }
  if (!usage) return null;
  const lines = orderedLines(usage).filter((l) => BANNER_METRICS.includes(l.metric));
  const reached = lines.filter((l) => l.state === "REACHED");
  if (reached.length > 0) {
    return { kind: "reached", tone: "danger", title: "Limit reached", lines: reached.slice(0, 3).map((l) => capReachedMessage(l.metric)), href: USAGE_HREF, linkLabel: "See the numbers" };
  }
  const warning = lines.filter((l) => l.state === "WARNING");
  if (warning.length > 0) {
    return { kind: "warning", tone: "warn", title: "Close to a limit", lines: warning.slice(0, 3).map((l) => warningSentence(l.metric, usagePercent(l))), href: USAGE_HREF, linkLabel: "See the numbers" };
  }
  return null;
}

/** The share at which the screens warn, as a whole number for the explanation ("80%"). */
export const WARNING_PERCENT = Math.round(CAP_WARNING_SHARE * 100);

// ---------------------------------------------------------------------------------------------------------------------
// Cancellation
// ---------------------------------------------------------------------------------------------------------------------

export const CANCEL_TITLE = "Cancel your organization";
export const CANCEL_INTRO = `Cancelling stops all work and keeps your data for ${CANCELLATION_READ_ONLY_DAYS} days in read-only mode. You can still read everything and export it. After ${CANCELLATION_READ_ONLY_DAYS} days everything is deleted, except one record that says the organization was deleted.`;
export const CANCEL_CONSEQUENCES: readonly string[] = [
  "Nobody can change anything: no imports, research, drafts, approvals or settings.",
  "Autopilot is switched off and waiting LinkedIn tasks are cancelled.",
  "You can still read every page and export your approved drafts.",
  `You can undo the cancellation at any time in the first ${CANCELLATION_READ_ONLY_DAYS} days.`,
  "After that, all data is deleted and this cannot be undone.",
];
export const CANCEL_FIRST_LABEL = "Cancel this organization";
export const CANCEL_DIALOG_TITLE = "Are you sure?";
export const CANCEL_PHRASE_LABEL = `Type ${CANCEL_PHRASE} to confirm`;
export const CANCEL_PHRASE_HELP = "Type it exactly as shown, in capital letters. The button stays off until it matches.";
export const CANCEL_CONFIRM_LABEL = "Cancel the organization";
export const CANCEL_KEEP_LABEL = "Keep my organization";
export const UNDO_LABEL = "Undo the cancellation";
export const UNDO_DONE = "The cancellation was undone. Your organization works as before.";
export const CANCEL_DONE = "The organization is cancelled and read-only.";
export const CANCEL_ADMIN_ONLY_NOTE = "Only an admin can cancel the organization. Ask an admin if this is needed.";
export const READ_ONLY_EXPORT_NOTE = "You can still read every page and export your approved drafts until the date above.";

/** The exact phrase is the second confirmation (the first is opening the dialog). The server checks it again. */
export const cancelPhraseMatches = (typed: string): boolean => typed === CANCEL_PHRASE;

/** A hint while typing: nothing on the way to the phrase, a short sentence when it has gone wrong. */
export function cancelPhraseHint(typed: string): string | null {
  if (typed === "" || cancelPhraseMatches(typed)) return null;
  if (typed.trim() === CANCEL_PHRASE) return "Remove the spaces around the phrase.";
  if (typed.toUpperCase() === CANCEL_PHRASE) return "Use capital letters, exactly as shown.";
  if (CANCEL_PHRASE.startsWith(typed)) return null;
  return "That is not the phrase yet. Type it exactly as shown.";
}

/** Whole days left until `delete_after` (never below 0). */
export function daysLeft(deleteAfter: string | null, now: Date): number | null {
  if (!deleteAfter) return null;
  const end = new Date(deleteAfter).getTime();
  if (Number.isNaN(end)) return null;
  return Math.max(0, Math.ceil((end - now.getTime()) / 86_400_000));
}

export function readOnlySummary(view: CancellationView, now: Date): string {
  if (view.state !== "READ_ONLY") return "Your organization is active.";
  const days = daysLeft(view.delete_after, now);
  const when = view.delete_after ? longDate(view.delete_after) : "";
  const left = days === null ? "" : days === 1 ? " One day is left." : ` ${days} days are left.`;
  return `Cancelled and read-only${when ? ` until ${when}` : ""}.${left} Everything is deleted after that, except a record that the organization existed.`;
}

export const CANCELLATION_STATE_WORDS: Record<CancellationView["state"], { label: string; description: string }> = {
  ACTIVE: { label: "Active", description: "The organization works as normal." },
  READ_ONLY: { label: "Cancelled, read-only", description: "Nothing can be changed. You can read and export everything until the deletion date." },
};

// ---------------------------------------------------------------------------------------------------------------------
// The audit log
// ---------------------------------------------------------------------------------------------------------------------

/** One plain sentence per action the log is known to hold. An action that is not here is shown as its name in words (see `actionLabel`). */
export const AUDIT_ACTION_WORDS: Readonly<Record<string, string>> = {
  ORG_CREATED: "The organization was created.",
  MEMBER_INVITED: "A person was invited.",
  MEMBER_REMOVED: "A person was removed.",
  ROLES_CHANGED: "A person's roles were changed.",
  IMPORT_ATTESTED: "An import file was confirmed as lawful to use.",
  IMPORT_COMPLETED: "An import finished.",
  COMPANY_CREATED: "A company was added.",
  HOLD_PLACED: "A company was put on hold.",
  HOLD_RELEASED: "A company was released from hold.",
  RESEARCH_STARTED: "A research run started.",
  RUN_FINISHED: "A research run finished.",
  RUN_CANCELLED: "A research run was cancelled.",
  RUN_RETRIED: "A research run was started again.",
  RESEARCH_REFUSED_BLOCKED: "Research was refused because the company is blocked.",
  RESEARCH_REFUSED_NO_ICP: "Research was refused because there is no saved ICP.",
  DRAFT_EXPORTED: "A draft was exported.",
  DRAFT_REVOKED: "An approval was withdrawn.",
  DRAFT_VOIDED: "A draft was voided because its company became suppressed.",
  OUTREACH_MARKED_SENT: "A draft was marked as sent by a person.",
  OUTREACH_OUTCOME_SET: "An outcome was recorded for a message.",
  CROSS_ORG_ACCESS_DENIED: "Someone tried to open something that belongs to another organization. It was refused.",
  ROLE_DENIED: "An action was refused because the role does not allow it.",
  CAP_REACHED: "A new piece of work was refused because a usage limit was reached.",
  ORG_CANCELLED: "The organization was cancelled. It is read-only.",
  ORG_CANCEL_UNDONE: "The cancellation was undone.",
  ORG_DELETED: "The organization was deleted after the read-only time.",
  CONTACT_ERASED: "A saved contact was erased.",
  RETENTION_RUN: "Old data was removed by the retention job.",
  AUDIT_VIEWED: "An admin opened the audit log.",
};

/** The name in words: `CAP_REACHED` becomes "Cap reached". */
export function actionLabel(action: string): string {
  const words = action.toLowerCase().split("_").filter(Boolean).join(" ");
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : action;
}

/** The one sentence for an action, or a generic one for an action added later. */
export const actionSentence = (action: string): string => AUDIT_ACTION_WORDS[action] ?? "A change was recorded.";

/** The actions the filter offers (the ones the log is known to hold, in the order of the list above). */
export const AUDIT_FILTER_ACTIONS: readonly string[] = Object.keys(AUDIT_ACTION_WORDS);

export const AUDIT_TITLE = "Audit log";
export const AUDIT_INTRO = "A permanent record of what happened in your organization: who did it, when, and to what. It holds ids, words and numbers only, never a contact's name, a link or the text of a message. Nothing in it can be edited or deleted.";
export const AUDIT_EMPTY = "No entries match. Try another action or a wider range of dates.";
export const AUDIT_SYSTEM_ACTOR = "The system";

const LOOKS_PERSONAL = /@|https?:\/\/|www\./i;

/**
 * The details of a row that are safe to draw: a key the contract's pattern would remove is dropped again, and so is any text value that looks like an address or a link. What is
 * left is a short list of "key: value" pairs. Values are ids, numbers and fixed words.
 */
export function safeDetails(details: AuditRowView["details"]): { key: string; value: string }[] {
  const out: { key: string; value: string }[] = [];
  for (const [key, value] of Object.entries(details)) {
    if (AUDIT_DETAIL_KEY_RE.test(key)) continue;
    const text = Array.isArray(value) ? value.join(", ") : value === null ? "none" : String(value);
    if (LOOKS_PERSONAL.test(text)) continue;
    out.push({ key, value: text.length > 80 ? `${text.slice(0, 77)}...` : text });
  }
  return out;
}

/** "who": the member's own sign-in address, "A member" when only an id is known, or the system. */
export function actorOf(row: Pick<AuditRowView, "actor" | "actor_email">): string {
  if (row.actor_email) return row.actor_email;
  return row.actor ? "A member" : AUDIT_SYSTEM_ACTOR;
}

/** "5 Dec 2026, 14:32" in the viewer's own time zone. */
export function auditTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false });
}

/** "company 3f2a..." for a target: the type in words and a short id. */
export function targetOf(row: Pick<AuditRowView, "target_type" | "target_id">): string | null {
  if (!row.target_type && !row.target_id) return null;
  const kind = row.target_type ? row.target_type.toLowerCase().replace(/_/g, " ") : "item";
  if (!row.target_id) return kind;
  return `${kind} ${row.target_id.length > 12 ? `${row.target_id.slice(0, 8)}...` : row.target_id}`;
}

/** The query string of one page of the log. Empty values are left out. */
export function auditQuery(q: { limit?: number; cursor?: number | null; action?: string; from?: string; to?: string }): string {
  const p = new URLSearchParams();
  if (q.limit) p.set("limit", String(q.limit));
  if (q.cursor) p.set("cursor", String(q.cursor));
  if (q.action) p.set("action", q.action);
  if (q.from) p.set("from", q.from);
  if (q.to) p.set("to", q.to);
  const s = p.toString();
  return s ? `?${s}` : "";
}

/** The range is wrong when the end is before the start. Nothing is asked of the server then. */
export const AUDIT_RANGE_MESSAGE = "The end date is before the start date.";
export const rangeProblem = (from: string, to: string): string | null => (from && to && to < from ? AUDIT_RANGE_MESSAGE : null);

// ---------------------------------------------------------------------------------------------------------------------
// Erasing a saved contact (NFR-PRIV-4)
// ---------------------------------------------------------------------------------------------------------------------

export const ERASE_LABEL = "Erase";
export const ERASE_DIALOG_TITLE = "Erase this contact?";
export const ERASE_KIND_LABEL = "Why is this contact being erased?";
export const ERASE_CONFIRM_LABEL = "Erase the contact";
export const ERASE_FOR_ADMINS_NOTE = "Only an admin can erase a contact.";

export const ERASE_KIND_WORDS: Record<EraseKind, { label: string; description: string }> = {
  OBJECTION: {
    label: "The person objects",
    description: "The person asked not to be contacted. The contact, its LinkedIn tasks and its replies are removed, and the company is added to your do-not-contact list.",
  },
  DELETION: {
    label: "The person asked for deletion",
    description: "The person asked for their data to be deleted. The contact, its LinkedIn tasks and its replies are removed. The company stays as it is.",
  },
};

export const ERASE_KINDS: readonly EraseKind[] = ["OBJECTION", "DELETION"];

/** What the dialog says about the contact: only the company is named. Never the person. */
export const eraseIntro = (companyName: string): string => `This erases one saved contact at ${companyName}. This cannot be undone. A record that it happened, with no personal details, stays in the audit log.`;

const plural = (n: number, one: string, many: string): string => (n === 1 ? `${n} ${one}` : `${n} ${many}`);

/** The counts after an erase, as sentences. Counts only. */
export function eraseResultLines(r: EraseContactResult): string[] {
  const lines = [
    r.contact_removed ? "The contact was removed." : "The contact was already gone.",
    `${plural(r.tasks_removed, "LinkedIn task was", "LinkedIn tasks were")} removed.`,
    `${plural(r.replies_removed, "reply was", "replies were")} removed.`,
    `${plural(r.drafts_unlinked, "draft was", "drafts were")} unlinked from the contact.`,
  ];
  if (r.kind === "OBJECTION") lines.push(r.company_suppressed ? "The company was added to your do-not-contact list." : "The company was already on your do-not-contact list.");
  return lines;
}

/** The name of the browser event a screen fires after it changed the cancellation, so the banner in the app layout reads the views again. */
export const GOVERNANCE_CHANGED_EVENT = "stoolgtm:governance-changed";

/** How many entries one page of the audit log holds. */
export const AUDIT_PAGE_SIZE = 25;

/** The account menu and the Menu list these (usage for every role, the other two for an Admin). */
export const GOVERNANCE_LINKS = [
  { href: USAGE_HREF, label: "Usage and limits", adminOnly: false },
  { href: AUDIT_HREF, label: "Audit log", adminOnly: true },
  { href: CANCEL_HREF, label: "Cancel organization", adminOnly: true },
] as const;

export const governanceLinksFor = (roles: readonly string[] | undefined) => GOVERNANCE_LINKS.filter((l) => !l.adminOnly || canCancelOrg(roles));
