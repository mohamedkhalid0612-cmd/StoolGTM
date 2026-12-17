/**
 * Milestone 6 (WS-SEC): GET /api/audit against the real app and the real database (contract lib/contracts/governance.ts; PRD FR-LOG-1, FR-LOG-4, FR-LOG-5). WRITTEN, NOT RUN by its author: the coordinator
 * runs it after the M6 migrations are applied and the app is rebuilt and restarted. It never starts, stops or touches a server.
 *
 * NEEDS (the skip prints which is missing): the three Supabase variables, APP_BASE_URL = the MOCK-AI app and M5_READY=1 (the same app as the CR-018 suites).
 * Run one file at a time:   node node_modules/vitest/vitest.mjs run tests/acceptance/M6-audit.test.ts --no-file-parallelism
 *
 * WHAT IT PROVES, each as its own case:
 *   who reads    an Admin reads (200, AuditPage); a Reviewer and a Researcher get 403 FORBIDDEN; nobody signed in is 401; another organization's Admin sees none of these rows (per organization);
 *   paging       newest first; pages of 3 never skip or repeat a row and end with next_cursor null; a limit above 100, below 1, a cursor below 1, a lower-case action and a start after the end are 400;
 *   filters      by action (exact name) and by day (from and to inclusive, UTC);
 *   no personal  every stored detail key that matches AUDIT_DETAIL_KEY_RE (a name, an address, a link, a text) is absent from the answer although the database row holds it, and so is a value that looks like an
 *   data         address or a link; only the safe keys and values remain; no marker of the made-up names appears anywhere in any answer;
 *   real events  a role change made through the real route shows up as ROLES_CHANGED with the actor and the target (ids), and a refused role check by a Reviewer is a ROLE_DENIED row the Admin can read;
 *   read only    reading writes no audit row; the route accepts no POST, PUT, PATCH or DELETE; a signed-in person cannot update or delete a row through the Data API (the rows are the same after).
 *
 * ASSUMPTIONS (an unverifiable one is a TEST fault if a case fails on it; the message names it):
 *   - rows are seeded straight into audit_events with the secret key and an explicit `at` (the harness only refuses PATCH and DELETE); the seeded actions are QA_M6_* so they cannot clash with a real action;
 *   - a schema failure answers 400 VALIDATION_FAILED; a role refusal 403 FORBIDDEN; an unsupported method 405 (Next.js answers it for a route that exports only GET);
 *   - `at` filters use whole days in UTC (the contract says `from` and `to` are dates).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AUDIT_DETAIL_KEY_RE, AUDIT_PAGE_MAX, type AuditRowView } from "../../lib/contracts/governance";
import { announceSkip, appBase, live } from "../support/env";
import { makeLight, type M5World } from "../support/cr016-live";
import { createHarness, type Harness, type HttpResult } from "../support/supabase";
import { dbAudit, errorCode, forbiddenDetailKeys, getAuditPage, m6, m6Skip, personalLeaks, walk } from "../security/m6-live-kit";

const skip = m6Skip(true);
announceSkip("M6-audit (GET /api/audit)", skip);

const LONG = 900_000;
const MARK = "ZXMARKAUDIT";
const A_ACTION = "QA_M6_ALPHA";
const B_ACTION = "QA_M6_BETA";

describe.skipIf(!!skip)("M6 audit log: Admin only, paged, no personal data, append-only (real app, real database)", () => {
  let h: Harness;
  let A: M5World;
  let B: M5World;
  const seeded: number[] = []; // ids of the rows this file inserted into A, oldest first
  const seen: string[] = [];
  const note = (res: HttpResult): HttpResult => {
    seen.push(res.text);
    return res;
  };

  /** Inserts one audit row with the secret key (insert only). */
  async function seedAudit(orgId: string, action: string, at: string, details: Record<string, unknown>): Promise<number> {
    const row = await h.seed<{ id: number }>("audit_events", { org_id: orgId, actor: null, action, target_type: "organization", target_id: orgId, at, details });
    return row.id;
  }
  const idsOf = (rows: readonly AuditRowView[]): number[] => rows.map((r) => r.id);

  beforeAll(async () => {
    h = createHarness(live!, { appBase });
    A = await makeLight(h, "m6auda");
    B = await makeLight(h, "m6audb");
    // six rows on four days; the unsafe keys and values are on purpose
    const unsafe = { contact_name: `Pat ${MARK}`, email: `pat.${MARK}@qa.example`, url: `https://example.org/${MARK}`, subject: `Hello ${MARK}`, text: `Body ${MARK}`, token: `tok-${MARK}`, nested: { deep: 1 }, note: `write to pat.${MARK}@qa.example` };
    seeded.push(await seedAudit(A.org.id, A_ACTION, "2026-01-05T09:00:00Z", { count: 1, ok: true, ids: ["a", 2], ...unsafe }));
    seeded.push(await seedAudit(A.org.id, A_ACTION, "2026-01-05T17:30:00Z", { count: 2 }));
    seeded.push(await seedAudit(A.org.id, B_ACTION, "2026-01-06T10:00:00Z", { count: 3 }));
    seeded.push(await seedAudit(A.org.id, A_ACTION, "2026-01-07T23:59:00Z", { count: 4 }));
    seeded.push(await seedAudit(A.org.id, B_ACTION, "2026-01-08T00:00:00Z", { count: 5 }));
    seeded.push(await seedAudit(A.org.id, A_ACTION, "2026-01-09T12:00:00Z", { count: 6 }));
    await seedAudit(B.org.id, A_ACTION, "2026-01-05T09:00:00Z", { count: 99 });
  }, LONG);

  afterAll(async () => {
    await h?.cleanup();
  }, LONG);

  it("an Admin reads; a Reviewer and a Researcher get 403; nobody signed in gets 401; another organization's Admin sees none of these rows", async () => {
    const page = await getAuditPage(A.admin, `?action=${A_ACTION}&limit=100`);
    expect(idsOf(page.rows).sort((x, y) => x - y), "the Admin sees exactly the four ALPHA rows of A").toEqual([seeded[0], seeded[1], seeded[3], seeded[5]].sort((x, y) => x - y));
    for (const c of [A.reviewer, A.researcher]) {
      const res = note(await m6(c).audit());
      expect(res.status, `${c.user.roles.join("+")} is refused`).toBe(403);
      expect(errorCode(res)).toBe("FORBIDDEN");
    }
    const out = h.clientFor(A.admin.user, { accessToken: null });
    expect((await m6(out).audit()).status, "nobody signed in").toBe(401);
    const other = await getAuditPage(B.admin, `?action=${A_ACTION}&limit=100`);
    expect(other.rows.every((r) => !seeded.includes(r.id)), "B's Admin sees none of A's rows").toBe(true);
    expect(other.rows, "B sees its own single row").toHaveLength(1);
  }, LONG);

  it("lists newest first and pages of 3 never skip or repeat a row; the last page has next_cursor null; bad paging is 400", async () => {
    const all: AuditRowView[] = [];
    let cursor: number | null = null;
    let pages = 0;
    do {
      const q: string = `?action=${A_ACTION}&limit=3${cursor ? `&cursor=${cursor}` : ""}`;
      const resPage = await getAuditPage(A.admin, q);
      expect(resPage.rows.length, "a page never holds more than the limit").toBeLessThanOrEqual(3);
      all.push(...resPage.rows);
      cursor = resPage.next_cursor;
      pages += 1;
    } while (cursor !== null && pages < 10);
    expect(pages, "four rows in pages of 3 take two pages").toBe(2);
    expect(idsOf(all), "newest first: the ids fall").toEqual([...idsOf(all)].sort((x, y) => y - x));
    expect(new Set(idsOf(all)).size, "no row repeats").toBe(all.length);
    expect(all, "no row is skipped").toHaveLength(4);
    for (const q of [`?limit=0`, `?limit=${AUDIT_PAGE_MAX + 1}`, `?limit=abc`, `?cursor=0`, `?action=lower_case`, `?from=not-a-date`, `?from=2026-02-01&to=2026-01-01`]) {
      const res = note(await m6(A.admin).audit(q));
      expect(res.status, `${q} is refused`).toBe(400);
      expect(errorCode(res)).toBe("VALIDATION_FAILED");
    }
    const big = await getAuditPage(A.admin, `?limit=${AUDIT_PAGE_MAX}`);
    expect(big.rows.length, "the biggest page is allowed").toBeLessThanOrEqual(AUDIT_PAGE_MAX);
  }, LONG);

  it("filters by action (exact) and by day (from and to inclusive, UTC)", async () => {
    const beta = await getAuditPage(A.admin, `?action=${B_ACTION}&limit=100`);
    expect(idsOf(beta.rows).sort((x, y) => x - y), "only BETA rows").toEqual([seeded[2], seeded[4]].sort((x, y) => x - y));
    const oneDay = await getAuditPage(A.admin, `?from=2026-01-05&to=2026-01-05&limit=100&action=${A_ACTION}`);
    expect(idsOf(oneDay.rows).sort((x, y) => x - y), "a single day holds both ALPHA rows of 5 January and nothing else").toEqual([seeded[0], seeded[1]].sort((x, y) => x - y));
    const range = await getAuditPage(A.admin, `?from=2026-01-06&to=2026-01-07&limit=100&action=${A_ACTION}`);
    expect(idsOf(range.rows), "23:59 UTC on 7 January is inside the range; 00:00 on 8 January is not").toEqual([seeded[3]]);
    const none = await getAuditPage(A.admin, `?from=2025-01-01&to=2025-01-02&limit=100&action=${A_ACTION}`);
    expect(none.rows, "an empty range is an empty page").toEqual([]);
    expect(none.next_cursor).toBeNull();
  }, LONG);

  it("removes every personal detail key and value on the way out although the database row holds them", async () => {
    const stored = (await dbAudit(h, A.org.id, `&id=eq.${seeded[0]}`))[0]!;
    expect(personalLeaks(stored, [MARK]), "the seeded row really holds the made-up personal data (so the test proves a removal)").toEqual([MARK]);
    const res = note(await m6(A.admin).audit(`?action=${A_ACTION}&limit=100`));
    expect(res.status).toBe(200);
    const row = (await getAuditPage(A.admin, `?action=${A_ACTION}&limit=100`)).rows.find((r) => r.id === seeded[0])!;
    expect(Object.keys(row.details).sort(), "only the safe keys remain").toEqual(["count", "ids", "ok"]);
    expect(forbiddenDetailKeys([row]), "no key of the answer matches the contract's list").toEqual([]);
    for (const key of Object.keys(row.details)) expect(key, "no kept key matches the list").not.toMatch(AUDIT_DETAIL_KEY_RE);
    expect(personalLeaks(res.json, [MARK, "example.org", "tok-"]), "no marker of a name, an address, a link, a text or a secret in the whole answer").toEqual([]);
    for (const key of walk(res.json).keys) expect(key, "no key anywhere is a secret").not.toMatch(/^(token|secret|password)$/i);
  }, LONG);

  it("shows real events: a role change made through the route (ids only) and a refused role check", async () => {
    const researcher = A.researcher.user;
    const patch = await A.admin.app("PATCH", `/api/members/${researcher.id}`, { roles: ["researcher", "reviewer"] });
    expect(patch.status, `the role change answers 200 (HTTP ${patch.status})`).toBe(200);
    expect((await m6(A.researcher).audit()).status, "a refused read leaves a role-denied row").toBe(403);
    const page = await getAuditPage(A.admin, `?limit=100`);
    const changed = page.rows.find((r) => r.action === "ROLES_CHANGED" && r.target_id === researcher.id);
    expect(changed, "the role change is in the log").toBeDefined();
    expect(changed!.actor, "the Admin is the actor").toBe(A.admin.user.id);
    expect(changed!.target_type).toBe("membership");
    expect(page.rows.some((r) => r.action === "ROLE_DENIED"), "the refused check is in the log").toBe(true);
    expect(page.rows.every((r) => r.actor_email === null || /@/.test(r.actor_email)), "actor_email is a sign-in address or null").toBe(true);
    // the other organization's log never holds it
    const b = await getAuditPage(B.admin, `?limit=100`);
    expect(b.rows.some((r) => r.target_id === researcher.id), "B does not see A's member").toBe(false);
  }, LONG);

  it("reading writes no audit row; the route takes no write method; a person cannot change a row through the Data API", async () => {
    const before = (await dbAudit(h, A.org.id)).length;
    for (let i = 0; i < 3; i++) await getAuditPage(A.admin, `?limit=5`);
    expect((await dbAudit(h, A.org.id)).length, "three reads wrote nothing").toBe(before);

    for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
      const res = await A.admin.app(method, "/api/audit", {});
      expect([404, 405], `${method} /api/audit is not a route (HTTP ${res.status})`).toContain(res.status);
    }
    const target = seeded[1]!;
    const upd = await A.admin.rest("PATCH", `/audit_events?id=eq.${target}`, { action: "TAMPERED" }, "return=representation");
    const del = await A.admin.rest("DELETE", `/audit_events?id=eq.${target}`, undefined, "return=representation");
    for (const [label, res] of [["update", upd], ["delete", del]] as const) {
      const changed = Array.isArray(res.json) ? res.json.length : 0;
      expect(res.status >= 400 || changed === 0, `a signed-in Admin's ${label} through the Data API changes nothing (HTTP ${res.status}, ${changed} rows)`).toBe(true);
    }
    const stored = (await dbAudit(h, A.org.id, `&id=eq.${target}`))[0];
    expect(stored?.action, "the row is the same after").toBe(A_ACTION);
  }, LONG);

  it("no marker of the made-up personal data in any answer this file got", () => {
    expect(personalLeaks(seen, [MARK]), "clean").toEqual([]);
  });
});
