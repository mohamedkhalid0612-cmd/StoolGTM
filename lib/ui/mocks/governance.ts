/**
 * Mock Milestone 6 routes (governance and hardening), following lib/contracts/governance.ts:
 *   GET  /api/usage                     GET  /api/audit?limit&cursor&action&from&to
 *   GET  /api/org/cancel                POST /api/org/cancel          POST /api/org/cancel/undo
 *   POST /api/privacy/erase-contact
 * The retention route (`/api/privacy/retention`) is for the scheduler with a shared secret, not for a person: the mock does not have it.
 *
 * The real rules live in lib/server (WS-BE). This mock imitates their SHAPE so every new screen can be seen without the server: every role reads the usage numbers and the cancellation
 * state; only an Admin reads the audit log (the others get 403), cancels, undoes and erases. Cancelling needs the typed phrase (otherwise 400, the contract's sentence). A cancelled
 * organization is read-only: the first handler refuses every write with 409 `ORG_READ_ONLY` while reads and the undo still work. Erasing a contact removes it, its LinkedIn tasks and its
 * replies and unlinks its drafts; OBJECTION also marks the company suppressed. An unknown contact is a plain 404. The audit rows hold ids, words and numbers only, and every detail key that
 * matches `AUDIT_DETAIL_KEY_RE` is removed before an answer leaves, as the real server does.
 *
 * Sample sets (`?mock-seed=`, applied when this tab has no governance state yet): `governance` (the default numbers), `governance-warning` (drafts at 85%), `governance-reached`
 * (drafts and research at the limit), `governance-cancelled` (read-only with 24 days left) and `governance-empty` (nothing used, an empty audit log). Add `&mock-roles=reviewer`
 * or `researcher` for the views of the other roles.
 */
import { http, HttpResponse } from "msw";
import {
  AUDIT_DETAIL_KEY_RE,
  AuditQuery,
  CANCEL_PHRASE,
  CANCELLATION_READ_ONLY_DAYS,
  CAP_DEFAULTS,
  CAP_METRICS,
  CancelOrgInput,
  EraseContactInput,
  capStateOf,
  type AuditPage,
  type AuditRowView,
  type CancellationView,
  type CapMetric,
  type EraseContactResult,
  type UsageView,
} from "@/lib/contracts/governance";
import type { ApiErrorCode } from "@/lib/contracts/org";
import { METRIC_WORDS } from "../governance";
import { linkedinState } from "./linkedin";
import { saveMockDb, type MockDb } from "./state";

function fail(status: number, code: ApiErrorCode, message: string, fields?: Record<string, string>) {
  return HttpResponse.json({ error: { code, message, ...(fields ? { fields } : {}) } }, { status });
}

export const GOVERNANCE_SEEDS = ["governance", "governance-warning", "governance-reached", "governance-cancelled", "governance-empty"] as const;
const STORAGE_KEY = "stoolgtm.mock.governance.v1";
const DAY = 86_400_000;

/** What the mock keeps: the numbers behind the five caps, the cancellation and the audit rows (newest first). */
export interface MockGovernance {
  used: Record<CapMetric, number>;
  cancelled_at: string | null;
  delete_after: string | null;
  audit: AuditRowView[];
}

const fixedNow = () => Date.now();

/** The audit rows of the sample set: ids, words and numbers only. The newest has the highest id. */
export function sampleAudit(now: number = fixedNow()): AuditRowView[] {
  const base: { action: string; actor: string | null; email: string | null; type: string | null; target: string | null; details: AuditRowView["details"] }[] = [
    { action: "ORG_CREATED", actor: "u_1", email: "sam@agency.example", type: "organization", target: "org_1", details: {} },
    { action: "MEMBER_INVITED", actor: "u_1", email: "sam@agency.example", type: "member", target: "u_2", details: { roles: ["researcher"] } },
    { action: "ROLES_CHANGED", actor: "u_1", email: "sam@agency.example", type: "member", target: "u_2", details: { roles: ["researcher", "reviewer"] } },
    { action: "IMPORT_ATTESTED", actor: "u_1", email: "sam@agency.example", type: "import", target: "imp_1", details: { rows: 48 } },
    { action: "IMPORT_COMPLETED", actor: "u_1", email: "sam@agency.example", type: "import", target: "imp_1", details: { accepted: 41, duplicate: 3, rejected_invalid: 4 } },
    { action: "HOLD_PLACED", actor: "u_2", email: "ravi@agency.example", type: "company", target: "co_7", details: { reason: "MANUAL" } },
    { action: "HOLD_RELEASED", actor: "u_1", email: "sam@agency.example", type: "company", target: "co_7", details: {} },
    { action: "RESEARCH_STARTED", actor: "u_1", email: "sam@agency.example", type: "company", target: "co_3", details: { pages: 8 } },
    { action: "RUN_FINISHED", actor: null, email: null, type: "run", target: "run_3", details: { outcome: "RESEARCHED", pages_read: 8 } },
    { action: "DRAFT_EXPORTED", actor: "u_2", email: "ravi@agency.example", type: "draft", target: "dr_12", details: { version: 2 } },
    { action: "OUTREACH_MARKED_SENT", actor: "u_2", email: "ravi@agency.example", type: "draft", target: "dr_12", details: { channel: "EMAIL" } },
    { action: "CAP_REACHED", actor: null, email: null, type: "organization", target: "org_1", details: { metric: "drafts", used: 200, limit: 200 } },
    { action: "CROSS_ORG_ACCESS_DENIED", actor: "u_2", email: "ravi@agency.example", type: "company", target: "co_99", details: {} },
    { action: "CONTACT_ERASED", actor: "u_1", email: "sam@agency.example", type: "contact", target: "ct_4", details: { kind: "DELETION", tasks_removed: 1, replies_removed: 0, drafts_unlinked: 1 } },
    { action: "AUDIT_VIEWED", actor: "u_1", email: "sam@agency.example", type: "organization", target: "org_1", details: {} },
  ];
  // Spread over the last 20 days, repeated so there is more than one page. The first (oldest) row has id 1.
  const rows: AuditRowView[] = [];
  const total = 60;
  for (let i = 0; i < total; i += 1) {
    const b = base[i % base.length];
    rows.push({
      id: i + 1,
      at: new Date(now - (total - i) * (20 * DAY / total)).toISOString(),
      action: b.action,
      actor: b.actor,
      actor_email: b.email,
      target_type: b.type,
      target_id: b.target,
      details: b.details,
    });
  }
  return rows.reverse();
}

const usedFor = (db: MockDb, seed: string): Record<CapMetric, number> => {
  const sample = Math.max(db.companies.length, 48);
  if (seed === "governance-empty") return { research_runs: 0, drafts: 0, import_rows: 0, active_companies: 0, pages_per_company: 0 };
  if (seed === "governance-warning") return { research_runs: 410, drafts: 170, import_rows: 640, active_companies: 4100, pages_per_company: 8 };
  if (seed === "governance-reached") return { research_runs: CAP_DEFAULTS.research_runs, drafts: CAP_DEFAULTS.drafts, import_rows: 640, active_companies: sample, pages_per_company: 10 };
  return { research_runs: 142, drafts: 37, import_rows: 640, active_companies: sample, pages_per_company: 8 };
};

const states = new WeakMap<MockDb, MockGovernance>();

function seedName(): string {
  if (typeof window === "undefined") return "governance";
  const wanted = new URLSearchParams(window.location.search).get("mock-seed") ?? "";
  return (GOVERNANCE_SEEDS as readonly string[]).includes(wanted) ? wanted : "governance";
}

function loadStored(): MockGovernance | null {
  try {
    const raw = typeof sessionStorage === "undefined" ? null : sessionStorage.getItem(STORAGE_KEY);
    return raw ? (JSON.parse(raw) as MockGovernance) : null;
  } catch {
    return null;
  }
}

function persist(g: MockGovernance): void {
  try {
    if (typeof sessionStorage !== "undefined") sessionStorage.setItem(STORAGE_KEY, JSON.stringify(g));
  } catch {
    // Storage may be full or blocked; the screens still work for this page view.
  }
}

/** The governance state of the mock organization. A sample set is applied once, when nothing is stored for this tab. */
export function governanceState(db: MockDb, seed: string = seedName()): MockGovernance {
  const found = states.get(db);
  if (found) return found;
  const stored = loadStored();
  if (stored) {
    states.set(db, stored);
    return stored;
  }
  const now = fixedNow();
  const cancelled = seed === "governance-cancelled";
  const g: MockGovernance = {
    used: usedFor(db, seed),
    cancelled_at: cancelled ? new Date(now - (CANCELLATION_READ_ONLY_DAYS - 24) * DAY).toISOString() : null,
    delete_after: cancelled ? new Date(now + 24 * DAY).toISOString() : null,
    audit: seed === "governance-empty" ? [] : sampleAudit(now),
  };
  states.set(db, g);
  persist(g);
  return g;
}

export function usageView(db: MockDb, now: number = fixedNow()): UsageView {
  const g = governanceState(db);
  const d = new Date(now);
  const period = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-01`;
  return {
    period,
    lines: CAP_METRICS.map((metric) => {
      const used = g.used[metric];
      const limit = CAP_DEFAULTS[metric];
      return { metric, used, limit, state: capStateOf(used, limit), explanation: METRIC_WORDS[metric].fallback };
    }),
  };
}

export function cancellationView(db: MockDb): CancellationView {
  const g = governanceState(db);
  return g.cancelled_at ? { state: "READ_ONLY", cancelled_at: g.cancelled_at, delete_after: g.delete_after } : { state: "ACTIVE", cancelled_at: null, delete_after: null };
}

/** Removes every detail key the contract's pattern refuses, as the server does before a row leaves. */
export const safeRow = (row: AuditRowView): AuditRowView => ({
  ...row,
  details: Object.fromEntries(Object.entries(row.details).filter(([k]) => !AUDIT_DETAIL_KEY_RE.test(k))),
});

export function governanceHandlers(db: MockDb) {
  const deny = (admin: boolean) => {
    if (!db.signedIn) return fail(401, "UNAUTHENTICATED", "Your session has ended. Please sign in again.");
    if (!db.hasOrg) return fail(404, "ORG_NOT_FOUND", "You do not have an organization yet.");
    if (admin && !db.roles.includes("admin")) return fail(403, "FORBIDDEN", "Only admins can do this.");
    return null;
  };
  const readOnlyMessage = "This organization is cancelled and read-only. You can still read and export.";

  return [
    // A cancelled organization refuses every write (the server does this in one place); reads, exports and the undo pass.
    http.all("*/api/*", ({ request }) => {
      const method = request.method.toUpperCase();
      if (method === "GET" || method === "HEAD" || method === "OPTIONS") return undefined;
      const path = new URL(request.url).pathname;
      if (path.endsWith("/api/org/cancel/undo") || path.endsWith("/api/drafts/export")) return undefined;
      if (!states.get(db)?.cancelled_at) return undefined;
      return fail(409, "ORG_READ_ONLY", readOnlyMessage);
    }),
    http.get("*/api/usage", () => deny(false) ?? HttpResponse.json(usageView(db))),
    http.get("*/api/audit", ({ request }) => {
      const denied = deny(true);
      if (denied) return denied;
      const url = new URL(request.url);
      const parsed = AuditQuery.safeParse(Object.fromEntries(url.searchParams));
      if (!parsed.success) return fail(400, "VALIDATION_FAILED", "Check the filters.", { form: parsed.error.issues[0]?.message ?? "Invalid filter" });
      const { limit, cursor, action, from, to } = parsed.data;
      let rows = governanceState(db).audit;
      if (action) rows = rows.filter((r) => r.action === action);
      if (from) rows = rows.filter((r) => r.at.slice(0, 10) >= from);
      if (to) rows = rows.filter((r) => r.at.slice(0, 10) <= to);
      if (cursor) rows = rows.filter((r) => r.id < cursor);
      const page = rows.slice(0, limit);
      const next = rows.length > limit && page.length > 0 ? page[page.length - 1].id : null;
      const body: AuditPage = { rows: page.map(safeRow), next_cursor: next };
      return HttpResponse.json(body);
    }),
    http.get("*/api/org/cancel", () => deny(false) ?? HttpResponse.json(cancellationView(db))),
    http.post("*/api/org/cancel", async ({ request }) => {
      const denied = deny(true);
      if (denied) return denied;
      const parsed = CancelOrgInput.safeParse(await request.json().catch(() => ({})));
      if (!parsed.success) return fail(400, "VALIDATION_FAILED", `Type ${CANCEL_PHRASE} exactly to confirm.`, { confirm: `Type ${CANCEL_PHRASE} exactly to confirm.` });
      const g = governanceState(db);
      if (!g.cancelled_at) {
        const now = fixedNow();
        g.cancelled_at = new Date(now).toISOString();
        g.delete_after = new Date(now + CANCELLATION_READ_ONLY_DAYS * DAY).toISOString();
        g.audit.unshift({ id: (g.audit[0]?.id ?? 0) + 1, at: g.cancelled_at, action: "ORG_CANCELLED", actor: db.user.id, actor_email: db.user.email, target_type: "organization", target_id: "org_1", details: {} });
        persist(g);
      }
      return HttpResponse.json(cancellationView(db));
    }),
    http.post("*/api/org/cancel/undo", () => {
      const denied = deny(true);
      if (denied) return denied;
      const g = governanceState(db);
      if (!g.cancelled_at) return fail(409, "CONFLICT", "The organization is not cancelled.");
      g.cancelled_at = null;
      g.delete_after = null;
      g.audit.unshift({ id: (g.audit[0]?.id ?? 0) + 1, at: new Date(fixedNow()).toISOString(), action: "ORG_CANCEL_UNDONE", actor: db.user.id, actor_email: db.user.email, target_type: "organization", target_id: "org_1", details: {} });
      persist(g);
      return HttpResponse.json(cancellationView(db));
    }),
    http.post("*/api/privacy/erase-contact", async ({ request }) => {
      const denied = deny(true);
      if (denied) return denied;
      const parsed = EraseContactInput.safeParse(await request.json().catch(() => ({})));
      if (!parsed.success) return fail(400, "VALIDATION_FAILED", "Choose why the contact is erased.", { kind: parsed.error.issues[0]?.message ?? "Invalid" });
      const li = linkedinState(db);
      const contact = li.contacts.find((c) => c.id === parsed.data.contact_id);
      // Another organization's contact, or one that does not exist, is the same plain 404.
      if (!contact) return fail(404, "NOT_FOUND", "We could not find that.");
      const tasks = li.tasks.filter((t) => t.contact_id === contact.id);
      const replies = (db.replies ?? []).filter((r) => r.contact_id === contact.id);
      li.tasks = li.tasks.filter((t) => t.contact_id !== contact.id);
      li.contacts = li.contacts.filter((c) => c.id !== contact.id);
      db.replies = (db.replies ?? []).filter((r) => r.contact_id !== contact.id);
      let suppressed = false;
      if (parsed.data.kind === "OBJECTION") {
        const company = db.companies.find((c) => c.id === contact.company_id);
        if (company && company.status !== "SUPPRESSED") {
          company.status = "SUPPRESSED";
          company.hold_reason = null;
          suppressed = true;
        }
      }
      const g = governanceState(db);
      g.audit.unshift({
        id: (g.audit[0]?.id ?? 0) + 1,
        at: new Date(fixedNow()).toISOString(),
        action: "CONTACT_ERASED",
        actor: db.user.id,
        actor_email: db.user.email,
        target_type: "contact",
        target_id: contact.id,
        details: { kind: parsed.data.kind, tasks_removed: tasks.length, replies_removed: replies.length },
      });
      persist(g);
      saveMockDb();
      const result: EraseContactResult = {
        kind: parsed.data.kind,
        contact_removed: true,
        tasks_removed: tasks.length,
        replies_removed: replies.length,
        drafts_unlinked: 0,
        company_suppressed: suppressed,
      };
      return HttpResponse.json(result);
    }),
  ];
}
