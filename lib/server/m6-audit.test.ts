/**
 * Milestone 6 (WS-BE-2), GET /api/audit (FR-LOG-1, FR-LOG-4, FR-LOG-5). Offline: the fake store and the real route handler.
 *
 * Proved here: only an Admin reads (Reviewer and Researcher 403, signed out 401); the log is the caller's organization only; newest first; cursor paging gives every row once; the action and date filters
 * work and bad filters are 400; every detail key that matches `AUDIT_DETAIL_KEY_RE` and every unsafe value is removed before a row leaves; the actor shows as the member's own address; reading writes no
 * audit row and no log line; and the log layer has no way to change a row.
 */
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError as ApiErrorBody } from "@/lib/contracts";
import { AUDIT_DETAIL_KEY_RE, AUDIT_PAGE_MAX, AuditPage, AuditRowView } from "@/lib/contracts/governance";
import { GET as getAudit } from "@/app/api/audit/route";
import { ADMIN, ADMIN_B, CONTACT_NAME, CONTACT_URL, DRAFT_TEXT, ORG, ORG_B, RESEARCHER, REVIEWER, as, newWorld, request, resetWorld, type World } from "../../tests/support/cr016";
import { safeDetails } from "./audit-service";
import type { FakeStore } from "./fake-store";

let w: World;
let store: FakeStore;
let consoleSpies: ReturnType<typeof vi.spyOn>[] = [];

beforeEach(() => {
  w = newWorld();
  store = w.store;
  consoleSpies = (["log", "info", "warn", "error", "debug"] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => undefined));
});
afterEach(() => {
  consoleSpies.forEach((s) => s.mockRestore());
  resetWorld();
});

const read = (qs = "") => getAudit(request("GET", undefined, `http://x/api/audit${qs}`));
const page = async (qs = ""): Promise<AuditPage> => {
  const res = await read(qs);
  expect(res.status, qs).toBe(200);
  return AuditPage.parse(await res.json());
};
const log = async (orgId: string | null, action: string, o: { actor?: string | null; details?: Record<string, unknown>; at?: string; targetType?: string; targetId?: string } = {}) => {
  await store.audit({ orgId, actor: o.actor === undefined ? ADMIN : o.actor, action, details: o.details ?? {}, ...(o.targetType ? { targetType: o.targetType } : {}), ...(o.targetId ? { targetId: o.targetId } : {}) });
  if (o.at) store.auditAt[store.auditAt.length - 1] = o.at;
};

describe("who may read the log", () => {
  it("an Admin reads; a Reviewer and a Researcher get 403 with the plain sentence; signed out is 401", async () => {
    await log(ORG, "ICP_SAVED");
    expect((await page()).rows).toHaveLength(1);
    for (const id of [REVIEWER, RESEARCHER]) {
      as(store, id);
      const res = await read();
      expect(res.status).toBe(403);
      expect(ApiErrorBody.parse(await res.json()).error.code).toBe("FORBIDDEN");
    }
    as(store, null);
    expect((await read()).status).toBe(401);
  });

  it("the refusal of a Reviewer is audited as ROLE_DENIED (the existing rule) and the read itself writes nothing", async () => {
    await log(ORG, "ICP_SAVED");
    const before = store.audits.length;
    await page();
    expect(store.audits.length).toBe(before); // an Admin's read writes no row
    as(store, REVIEWER);
    await read();
    expect(store.audits.slice(before).map((a) => a.action)).toEqual(["ROLE_DENIED"]);
  });

  it("an Admin sees only their own organization's rows", async () => {
    await log(ORG, "ICP_SAVED");
    await log(ORG_B, "OTHER_ORG_ACTION", { actor: ADMIN_B });
    await log(null, "SYSTEM_ROW_WITHOUT_ORG");
    expect((await page()).rows.map((r) => r.action)).toEqual(["ICP_SAVED"]);
    as(store, ADMIN_B);
    expect((await page()).rows.map((r) => r.action)).toEqual(["OTHER_ORG_ACTION"]);
  });
});

describe("order, paging and filters", () => {
  const seed = async (n: number) => {
    for (let i = 1; i <= n; i += 1) await log(ORG, i % 2 ? "ODD_ACTION" : "EVEN_ACTION", { at: new Date(Date.UTC(2026, 11, 1, 0, 0, i)).toISOString(), details: { n: i } });
  };

  it("newest first, 50 rows by default, and the cursor walks every row exactly once", async () => {
    await seed(120);
    const first = await page();
    expect(first.rows).toHaveLength(50);
    expect(first.rows[0]!.details).toEqual({ n: 120 });
    expect(first.next_cursor).toBe(first.rows[49]!.id);
    const seen: number[] = first.rows.map((r) => r.id);
    let cursor = first.next_cursor;
    let pages = 1;
    while (cursor !== null) {
      const p = await page(`?cursor=${cursor}&limit=50`);
      seen.push(...p.rows.map((r) => r.id));
      cursor = p.next_cursor;
      pages += 1;
    }
    expect(pages).toBe(3);
    expect(seen).toHaveLength(120);
    expect(new Set(seen).size).toBe(120);
    expect(seen).toEqual([...seen].sort((a, b) => b - a));
  });

  it("an exact fit has no next page; limit 1 and the maximum work; 0, 101, text and a bad cursor are 400", async () => {
    await seed(3);
    expect((await page("?limit=3")).next_cursor).toBeNull();
    expect((await page("?limit=2")).next_cursor).not.toBeNull();
    expect((await page(`?limit=${AUDIT_PAGE_MAX}`)).rows).toHaveLength(3);
    for (const qs of ["?limit=0", `?limit=${AUDIT_PAGE_MAX + 1}`, "?limit=abc", "?cursor=0", "?cursor=x", "?action=lower_case", "?action=A%20B", "?from=yesterday", "?to=2026-13-40"]) {
      const res = await read(qs);
      expect(res.status, qs).toBe(400);
      expect(ApiErrorBody.parse(await res.json()).error.code).toBe("VALIDATION_FAILED");
    }
  });

  it("filters by action, and by dates (the end day is included, the day after is not)", async () => {
    await log(ORG, "ROLES_CHANGED", { at: "2026-12-01T10:00:00.000Z" });
    await log(ORG, "ICP_SAVED", { at: "2026-12-02T23:59:59.000Z" });
    await log(ORG, "ROLES_CHANGED", { at: "2026-12-03T00:00:00.000Z" });
    expect((await page("?action=ROLES_CHANGED")).rows).toHaveLength(2);
    expect((await page("?action=NOTHING_LIKE_THIS")).rows).toHaveLength(0);
    expect((await page("?from=2026-12-02")).rows.map((r) => r.action)).toEqual(["ROLES_CHANGED", "ICP_SAVED"]);
    expect((await page("?to=2026-12-02")).rows.map((r) => r.action)).toEqual(["ICP_SAVED", "ROLES_CHANGED"]);
    expect((await page("?from=2026-12-02&to=2026-12-02")).rows.map((r) => r.action)).toEqual(["ICP_SAVED"]);
    expect((await page("?from=2026-12-02&to=2026-12-02&action=ROLES_CHANGED")).rows).toHaveLength(0);
    const res = await read("?from=2026-12-05&to=2026-12-01");
    expect(res.status).toBe(400);
  });
});

describe("what leaves the server", () => {
  it("every row has the contract's shape, the actor shows as the member's own sign-in address, the system as null", async () => {
    await log(ORG, "ICP_SAVED", { actor: ADMIN, targetType: "icp", targetId: "0c0c0c0c-0000-4000-8000-000000000001", details: { version: 3 } });
    await log(ORG, "AUTOPILOT_TICK", { actor: null });
    const p = await page();
    for (const r of p.rows) AuditRowView.parse(r);
    expect(p.rows[1]).toMatchObject({ action: "ICP_SAVED", actor: ADMIN, actor_email: `${ADMIN}@example.test`, target_type: "icp", target_id: "0c0c0c0c-0000-4000-8000-000000000001", details: { version: 3 } });
    expect(p.rows[0]).toMatchObject({ actor: null, actor_email: null });
    expect(new Date(p.rows[0]!.at).toISOString()).toBe(p.rows[0]!.at);
  });

  it("removes every detail key that matches the unsafe pattern, whatever the value, in any case, and keeps the safe ones", async () => {
    const unsafe = ["name", "contact_name", "company_name", "email", "EMAIL_ADDRESS", "profile_url", "url", "link", "booking_link", "text", "reply_text", "body", "subject", "headline", "phone", "token", "device_token", "secret", "password", "api_key", "snippet", "markdown", "content", "page_content", "message", "message_text"];
    const details: Record<string, unknown> = { count: 3, kind: "MESSAGE", ok: true, none: null, ids: ["a", 2], metric: "drafts" };
    for (const k of unsafe) details[k] = "harmless looking value";
    await log(ORG, "MIXED", { details });
    const out = (await page()).rows[0]!.details;
    expect(out).toEqual({ count: 3, kind: "MESSAGE", ok: true, none: null, ids: ["a", 2], metric: "drafts" });
    for (const k of Object.keys(out)) expect(AUDIT_DETAIL_KEY_RE.test(k), k).toBe(false);
  });

  it("removes nested objects, lists with an unsafe element, and a value that looks like an address or a link, even under a safe key", () => {
    expect(
      safeDetails({
        nested: { a: 1 },
        list_ok: ["x", 1],
        list_bad: ["x", { y: 1 }],
        list_mail: ["a", "someone@example.test"],
        who: "someone@example.test",
        where: "https://www.linkedin.com/in/someone",
        where2: "www.example.test/page",
        note: "plain words",
        fn: undefined,
        inf: Number.POSITIVE_INFINITY,
        long: "x".repeat(500),
      }),
    ).toEqual({ list_ok: ["x", 1], note: "plain words", long: "x".repeat(200) });
  });

  it("a target id that looks like an address is not shown", async () => {
    await log(ORG, "ODD", { targetType: "member", targetId: "someone@example.test" });
    expect((await page()).rows[0]!.target_id).toBeNull();
  });

  it("no personal data typed anywhere reaches the answer or a log line", async () => {
    await log(ORG, "CONTACT_ERASED", { details: { contact_name: CONTACT_NAME, profile_url: CONTACT_URL, reply_text: DRAFT_TEXT, removed: 2 } });
    const text = JSON.stringify(await (await read()).json()) + JSON.stringify(consoleSpies.flatMap((s) => s.mock.calls));
    for (const secret of [CONTACT_NAME, CONTACT_URL, DRAFT_TEXT]) expect(text).not.toContain(secret);
    expect(text).toContain('"removed":2');
  });
});

describe("the log stays append-only", () => {
  it("the read layer and the service never change an audit row: no insert, update or delete in their source", () => {
    for (const f of ["lib/server/audit-read-store.ts", "lib/server/audit-service.ts", "app/api/audit/route.ts"]) {
      const src = readFileSync(f, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
      expect(src, f).not.toMatch(/\.(insert|update|upsert|delete)\s*\(/);
      expect(src, f).not.toMatch(/\.audit\s*\(/); // reading writes no audit row
    }
  });

  it("the migration of this work grants nothing on the log", () => {
    const sql = readFileSync("supabase/migrations/20261218020000_be_m6_org_cancel.sql", "utf8").replace(/--.*$/gm, "");
    expect(sql).not.toMatch(/grant\s/i);
    expect(sql).not.toMatch(/(update|delete)\s+(from\s+)?public\.audit_events/i);
  });
});
