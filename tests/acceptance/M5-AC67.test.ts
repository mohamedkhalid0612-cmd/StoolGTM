/**
 * M5-AC67: No bulk approve, no auto-approve, no send (m5-kickoff.md decision 13; FR-APR-4; PRD principles P1 and P7). Plan: T-M5-A67 (T-M5-03).
 * No route approves more than one draft, nothing approves by itself, no route sends, and a route scan fails the build if one appears.
 *
 * Two layers:
 *   STATIC (runs now, always, no credentials): the route tree of the checkout has no send-like and no bulk-like route, no second approve route,
 *     no draft route exports a method the plan does not name (a DELETE, a PATCH), no transition leads to SENT, no source line puts a draft into
 *     SENT, no mail library is a dependency and no scheduled job (cron) points at a draft or send path. Before the draft routes are merged the
 *     scan of the draft routes finds nothing, which proves nothing about them: those cases say so and are skipped ("PENDING") until the files exist.
 *   LIVE (skipped until M5_READY=1): probes of paths that must not exist (404 or 405, never 2xx), an approve call with a list of ids approves only
 *     the id in the path, and nothing leaves DRAFT_READY by itself after generation or after a wait.
 *
 * Test name -> requirement / test ID
 *   "M5-AC67 static: ..."          AC67  T-M5-A67 (T-M5-03)  (route scan)
 *   "M5-AC67 live: ..."            AC67  T-M5-A67 (T-M5-03)
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DRAFT_TRANSITIONS } from "../../lib/contracts/draft";
import { announceSkip, appBase, live } from "../support/env";
import { createHarness, type Harness } from "../support/supabase";
import {
  DRAFT_ROUTE_METHODS, REPO_ROOT, approveRaw, bulkRouteProblems, copyRaw, countAction, dbDraftById, dbDraftsOf, draftRouteMethodProblems, draftSourceFiles, exportRaw, generateDraft, getQueue,
  isDraftRoute, listApiRouteFiles, listApiRoutes, m5AuditRows, m5SkipReason, makeM5World, seedScenario, sendRouteProblems, sentAssignmentProblems, sentTransitionProblems, toolsProblems,
  type M5World, type Scenario,
} from "../support/m5";

const skip = m5SkipReason(true);
announceSkip("M5-AC67", skip);

const draftFilesExist = listApiRoutes().some((r) => isDraftRoute(r));
const PENDING_FILES = "PENDING: the draft routes are not in this checkout yet (WS-BE); this case proves nothing about them until they are";

describe("M5-AC67 static: the route tree and the sources cannot send, cannot approve in bulk and cannot approve by themselves", () => {
  it("M5-AC67 static: no route of the app has a send-like path (send, mail, outreach, publish, sms, ...)", () => {
    expect(sendRouteProblems(listApiRoutes())).toEqual([]);
  });

  it("M5-AC67 static: no draft route has bulk or automatic wording, and the only approve route is POST /api/drafts/[id]/approve", () => {
    expect(bulkRouteProblems(listApiRoutes())).toEqual([]);
  });

  it("M5-AC67 static: no transition leads to SENT and no source line puts a draft into SENT", () => {
    expect(sentTransitionProblems(DRAFT_TRANSITIONS)).toEqual([]);
    expect(sentAssignmentProblems(draftSourceFiles())).toEqual([]);
    expect(DRAFT_TRANSITIONS.SENT, "SENT has no way out either: nothing is ever sent").toEqual([]);
  });

  it("M5-AC67 static: no mail library is a dependency, and no scheduled job points at a draft or send path", () => {
    const pkg = JSON.parse(readFileSync(path.join(REPO_ROOT, "package.json"), "utf8")) as { dependencies?: Record<string, string>; devDependencies?: Record<string, string> };
    const names = [...Object.keys(pkg.dependencies ?? {}), ...Object.keys(pkg.devDependencies ?? {})];
    expect(names.filter((n) => /^(nodemailer|@sendgrid\/.+|postmark|mailgun(\.js)?|resend|@aws-sdk\/client-ses|smtp.*|emailjs.*)$/i.test(n))).toEqual([]);
    let vercel: { crons?: { path: string }[] } = {};
    try { vercel = JSON.parse(readFileSync(path.join(REPO_ROOT, "vercel.json"), "utf8")); } catch { /* no vercel.json: no crons */ }
    expect((vercel.crons ?? []).map((c) => c.path).filter((p) => /draft|send|approv/i.test(p))).toEqual([]);
  });

  it.skipIf(!draftFilesExist)(`M5-AC67 static: every draft route exports only the methods the plan names; a DELETE or a PATCH fails the build${draftFilesExist ? "" : ` (${PENDING_FILES})`}`, () => {
    const files = listApiRouteFiles();
    expect(draftRouteMethodProblems(files)).toEqual([]);
    for (const route of Object.keys(DRAFT_ROUTE_METHODS)) expect(files.some((f) => f.route === route), `${route} exists`).toBe(true);
  });

  it.skipIf(!draftFilesExist)(`M5-AC67 static: the approve route reads one id from the path and nothing that looks like a list${draftFilesExist ? "" : ` (${PENDING_FILES})`}`, () => {
    const approve = listApiRouteFiles().find((f) => f.route === "/api/drafts/[id]/approve");
    expect(approve, "the approve route exists").toBeTruthy();
    const code = (approve?.text ?? "").replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
    expect(code, "no list of ids in the approve route").not.toMatch(/draft_ids|draftIds|\bids\b\s*[:=]|\.map\(\s*(async\s*)?\(?\s*id/);
  });

  it.skipIf(!draftFilesExist)(`M5-AC67 static: the draft job and the draft service have no tools, no mail library and no SENT${draftFilesExist ? "" : ` (${PENDING_FILES})`}`, () => {
    const files = draftSourceFiles();
    expect(files.length, "draft source files were found").toBeGreaterThan(0);
    const aiRequest = files.filter((f) => /^lib\/ai\/draft/i.test(f.path));
    expect(aiRequest.length, "the draft AI step exists").toBeGreaterThan(0);
    for (const f of files) expect(toolsProblems(f.text), f.path).toEqual([]);
  });
});

describe.skipIf(!!skip)("M5-AC67 live: nothing approves in bulk, by itself or by sending", () => {
  let h: Harness;
  let w: M5World;
  let a: Scenario;
  let b: Scenario;
  let c: Scenario;
  const stateOf = async (id: string) => (await dbDraftById(h, w.org.id, id)).state;

  beforeAll(async () => {
    h = createHarness(live!, { appBase });
    w = await makeM5World(h, "m5ac67");
    a = await seedScenario(w, { draft: {} });
    b = await seedScenario(w, { draft: {} });
    c = await seedScenario(w, { draft: {} });
  }, 300_000);
  afterAll(async () => { await h?.cleanup(); }, 120_000);

  it("M5-AC67 live: paths that approve in bulk, approve automatically or send do not exist (404 or 405, never 2xx) and change nothing", async () => {
    const paths = [
      "/api/drafts/approve", "/api/drafts/approve-all", "/api/drafts/bulk-approve", "/api/drafts/auto-approve", "/api/drafts/batch", "/api/drafts/approve-batch",
      "/api/drafts/send", "/api/drafts/send-all", `/api/drafts/${a.draftId}/send`, `/api/drafts/${a.draftId}/email`, `/api/drafts/export-and-send`, "/api/send", "/api/outreach/send",
      `/api/companies/${a.companyId}/send`, `/api/companies/${a.companyId}/approve`, "/api/approvals/approve-all",
    ];
    for (const p of paths) {
      for (const method of ["POST", "PUT"] as const) {
        const res = await w.admin.app(method, p, { draft_ids: [a.draftId, b.draftId, c.draftId], draft_id: a.draftId, all: true });
        // PUT /api/drafts/<word> is the EDIT route of a draft reading <word> as an id. It checks the body before the id, so a body that is not an edit
        // answers 400 (VALIDATION_FAILED) and nothing is changed; any other path has no route at all (404 or 405). Never a 2xx (found on the first live run).
        const editRouteReadsAWord = method === "PUT" && /^\/api\/drafts\/[^/]+$/.test(p);
        const allowed = editRouteReadsAWord ? [400, 404, 405] : [404, 405];
        expect(allowed, `${method} ${p}: HTTP ${res.status} ${res.text.slice(0, 120)}`).toContain(res.status);
      }
    }
    for (const s of [a, b, c]) expect(await stateOf(s.draftId!)).toBe("DRAFT_READY");
  });

  it("M5-AC67 live: the approve route takes the id in the path; a body with a list of ids approves only that one draft", async () => {
    const res = await approveRaw(w.reviewer, a.draftId!, { draft_ids: [a.draftId, b.draftId, c.draftId], ids: [b.draftId, c.draftId], all: true });
    expect([200, 400], `HTTP ${res.status}: ${res.text.slice(0, 200)}`).toContain(res.status);
    expect(await stateOf(b.draftId!), "the second id in the body is not approved").toBe("DRAFT_READY");
    expect(await stateOf(c.draftId!), "the third id in the body is not approved").toBe("DRAFT_READY");
    if (res.status === 200) expect(await stateOf(a.draftId!)).toBe("APPROVED");
    const audit = await m5AuditRows(h, w.org.id);
    expect(countAction(audit, "DRAFT_APPROVED"), "at most the one draft of the path").toBeLessThanOrEqual(1);
  });

  it("M5-AC67 live: an array as the body is refused or ignored; it never approves a second draft", async () => {
    const res = await w.reviewer.app("POST", `/api/drafts/${b.draftId}/approve`, [b.draftId, c.draftId]);
    expect([200, 400], `HTTP ${res.status}: ${res.text.slice(0, 200)}`).toContain(res.status);
    expect(await stateOf(c.draftId!), "the other draft is untouched").toBe("DRAFT_READY");
  });

  it("M5-AC67 live: an export or a copy is not an approval: drafts that are not approved are refused and stay as they are", async () => {
    expect((await exportRaw(w.reviewer, [c.draftId])).status).toBe(409);
    expect((await copyRaw(w.reviewer, c.draftId!, "email")).status).toBe(409);
    expect(await stateOf(c.draftId!)).toBe("DRAFT_READY");
  });

  it("M5-AC67 live: a draft that was just written waits for a person: still DRAFT_READY after a pause, nobody approved it, queue shows it", async () => {
    const d = await seedScenario(w, { name: "Northwind Logistics Ltd", domain: "northwind.example" });
    const view = await generateDraft(w.researcher, d.companyId);
    expect(["DRAFT_READY", "NEEDS_RESOLUTION"], "a new draft is ready for review or needs a person, never approved").toContain(view.state);
    await new Promise((r) => setTimeout(r, 4000));
    expect(["DRAFT_READY", "NEEDS_RESOLUTION"]).toContain(await stateOf(view.id));
    const rows = await dbDraftsOf(h, w.org.id, d.companyId);
    expect(rows.every((r) => r.state !== "APPROVED" && r.state !== "EXPORTED"), "no row went on by itself").toBe(true);
    const audit = await m5AuditRows(h, w.org.id);
    expect(audit.filter((r) => r.action === "DRAFT_APPROVED" && (r.target_id === view.id || JSON.stringify(r.details ?? {}).includes(view.id)))).toEqual([]);
    if (view.state === "DRAFT_READY") expect((await getQueue(w.reviewer)).items.map((i) => i.id)).toContain(view.id);
  });
});
