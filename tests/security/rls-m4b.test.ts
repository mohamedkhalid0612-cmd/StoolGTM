/**
 * LIVE tests for discovery_runs and discovery_candidates (WS-SEC M4b, CR-006; NFR-SEC-1/2/3, AC44 and AC45 security half).
 * Proves through the Data API and direct server writes that: members read their own organization's runs and candidates only; NO user session
 * (even an admin) can insert, update or delete them (so gate_result, company_id, research_started, rank and removed cannot be forged); the
 * database refuses a candidate without source_url or quote, with an empty domain, with a rank above 25, and research marked as started
 * before the run is confirmed or for a removed candidate; and (when APP_BASE_URL is set) the discovery routes answer 404 across
 * organizations and 403 to non-admins, and nothing is created or researched before a confirmation.
 *
 * NEEDS COORDINATOR RUN: skipped without NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY and SUPABASE_SECRET_KEY.
 * Run after the be and sec M4b migrations are applied; tests skip cleanly when a probe finds the tables missing or the seed rejected.
 * ASSUMPTIONS: columns as in m4b-kickoff.md (discovery_runs: org_id, icp_version, offer_id, status, queries, counts, created_by, confirmed_at;
 * discovery_candidates: run_id, org_id, rank, name, domain, country, source_url, quote, fit, fit_score, matched_count, checked_count, removed,
 * gate_result, company_id, research_started). Routes: GET /api/discovery, POST /api/discovery/runs,
 * PUT /api/discovery/runs/[id]/candidates/[candidateId], POST /api/discovery/runs/[id]/confirm.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { expectCrossOrgDenied } from "../support/assertions";
import { announceSkip, appBase, live, skipReason } from "../support/env";
import { createHarness, type Harness, type TestClient } from "../support/supabase";

const skip = skipReason(false);
announceSkip("rls-m4b", skip);

const ZERO = "00000000-0000-4000-8000-0000000000ff";
const zeroCounts = { raw: 0, not_a_company: 0, own_domain: 0, excluded: 0, no_quote: 0, duplicates_in_run: 0, shortlisted: 0 };

describe.skipIf(!!skip)("M4b discovery: users read, the server writes (live)", () => {
  let h: Harness;
  let adminA: TestClient;
  let adminB: TestClient;
  let researcherA: TestClient;
  let orgA = "";
  let orgB = "";
  let tables = false;
  let guard = false;
  let version = 700;

  const run = (org: string, over: Record<string, unknown> = {}, v = ++version) => ({ org_id: org, icp_version: v, offer_id: crypto.randomUUID(), status: "SEARCHING", queries: [], counts: zeroCounts, created_by: null, ...over });
  const cand = (org: string, runId: string, rank: number, over: Record<string, unknown> = {}) => ({
    run_id: runId, org_id: org, rank, name: `Company ${rank}`, domain: `company${rank}.example`, country: "GB", source_url: `https://company${rank}.example/about`,
    quote: "Family dental clinic in Leeds, United Kingdom.", fit: [{ criterion: "industry", value: "dental", matched: true }], fit_score: 1, matched_count: 1, checked_count: 1,
    removed: false, gate_result: null, company_id: null, research_started: false, ...over,
  });
  const insRun = (org: string, over: Record<string, unknown> = {}) => h.service("POST", "/discovery_runs", run(org, over), "return=representation");
  const insCand = (row: Record<string, unknown>) => h.service("POST", "/discovery_candidates", row, "return=representation");
  const idOf = (r: { json: unknown }) => (r.json as { id: string }[])[0].id;
  const makeRun = async (org: string, over: Record<string, unknown> = {}) => {
    const r = await insRun(org, over);
    expect(r.status, r.text.slice(0, 200)).toBe(201);
    return idOf(r);
  };

  const patchRun = (org: string, runId: string, body: Record<string, unknown>) => h.service("PATCH", `/discovery_runs?id=eq.${runId}&org_id=eq.${org}`, body, "return=representation");
  const patchCand = (org: string, id: string, body: Record<string, unknown>) => h.service("PATCH", `/discovery_candidates?id=eq.${id}&org_id=eq.${org}`, body, "return=representation");
  let companyN = 0;
  const mkCompany = async (org: string) => {
    try {
      return await h.seed<{ id: string }>("companies", { org_id: org, name: "Seed Co", domain_normalized: `seed-${Date.now()}-${++companyN}.example`, country: "GB", source_of_record: "seed", collected_on: "2026-11-30" }).then((r) => (Array.isArray(r) ? (r as { id: string }[])[0] : r));
    } catch (e) {
      console.warn(`[rls-m4b] company seed failed: ${String(e).slice(0, 140)}`);
      return null;
    }
  };
  /** The legal path of a run: SEARCHING -> SHORTLISTED (or FAILED) -> CONFIRMED. */
  const advance = async (org: string, runId: string, to: string) => {
    if (to === "SEARCHING") return;
    const a = await patchRun(org, runId, { status: to === "FAILED" ? "FAILED" : "SHORTLISTED" });
    expect(a.status, a.text.slice(0, 160)).toBe(200);
    if (to === "CONFIRMED") {
      const b = await patchRun(org, runId, { status: "CONFIRMED", confirmed_at: new Date().toISOString() });
      expect(b.status, b.text.slice(0, 160)).toBe(200);
    }
  };
  /** A run with candidates, built the way the server builds it (candidates while SEARCHING, then the status moves on). */
  const seedRun = async (org: string, to: string, rows: [number, Record<string, unknown>?][] = [[1]]) => {
    const runId = await makeRun(org);
    const ids: string[] = [];
    for (const [rank, over] of rows) {
      const r = await insCand(cand(org, runId, rank, over));
      expect(r.status, r.text.slice(0, 160)).toBe(201);
      ids.push(idOf(r));
    }
    await advance(org, runId, to);
    return { runId, ids };
  };

  beforeAll(async () => {
    h = createHarness(live!, { appBase });
    orgA = (await h.createTestOrg("m4ba")).id;
    orgB = (await h.createTestOrg("m4bb")).id;
    adminA = h.clientFor(await h.createTestUser(orgA, ["admin"]));
    adminB = h.clientFor(await h.createTestUser(orgB, ["admin"]));
    researcherA = h.clientFor(await h.createTestUser(orgA, ["researcher"]));
    tables = (await h.service("GET", "/discovery_runs?select=id&limit=1")).status === 200 && (await h.service("GET", "/discovery_candidates?select=id&limit=1")).status === 200;
    if (tables) {
      const probe = await insRun(orgA);
      tables = probe.status === 201;
      if (!tables) console.warn(`[rls-m4b] seed rejected (columns differ from the kickoff?): ${probe.text.slice(0, 160)}; tests SKIP`);
      else {
        const bad = await insCand(cand(orgA, idOf(probe), 1, { source_url: "" }));
        guard = bad.status >= 400;
        if (bad.status < 400) await h.service("DELETE", `/discovery_candidates?run_id=eq.${idOf(probe)}`);
      }
    } else console.warn("[rls-m4b] discovery tables not found: tests SKIP");
    if (tables && !guard) console.warn("[rls-m4b] sec M4b guard not applied: guard tests will fail until the migration is applied");
  }, 180_000);

  afterAll(async () => {
    await h?.cleanup();
  }, 120_000);

  it("an admin cannot insert, update or delete a run or a candidate through the Data API (gate_result, company_id, research_started, rank, removed cannot be forged)", async (ctx) => {
    if (!tables) return ctx.skip();
    const { runId, ids } = await seedRun(orgA, "SHORTLISTED");
    const id = ids[0];
    expect((await adminA.rest("POST", "/discovery_runs", run(orgA), "return=representation")).status, "no user run insert").toBeGreaterThanOrEqual(400);
    expect((await adminA.rest("POST", "/discovery_candidates", cand(orgA, runId, 2), "return=representation")).status, "no user candidate insert").toBeGreaterThanOrEqual(400);
    for (const forged of [{ gate_result: "ACCEPTED" }, { company_id: crypto.randomUUID() }, { research_started: true }, { rank: 1 }, { removed: true }, { quote: "A different quote that the filters never saw." }]) {
      const upd = await adminA.rest("PATCH", `/discovery_candidates?id=eq.${id}&org_id=eq.${orgA}`, forged, "return=representation");
      expect(upd.status === 200 ? (upd.json as unknown[]).length : 0, `no user update ${Object.keys(forged)[0]}`).toBe(0);
    }
    const updRun = await adminA.rest("PATCH", `/discovery_runs?id=eq.${runId}`, { status: "CONFIRMED", confirmed_at: new Date().toISOString() }, "return=representation");
    expect(updRun.status === 200 ? (updRun.json as unknown[]).length : 0, "a user cannot confirm a run through the Data API").toBe(0);
    const delC = await adminA.rest("DELETE", `/discovery_candidates?id=eq.${id}`, undefined, "return=representation");
    expect(delC.status === 200 ? (delC.json as unknown[]).length : 0, "no user delete").toBe(0);
    const delR = await adminA.rest("DELETE", `/discovery_runs?id=eq.${runId}`, undefined, "return=representation");
    expect(delR.status === 200 ? (delR.json as unknown[]).length : 0, "no user delete").toBe(0);
    const still = await h.service("GET", `/discovery_candidates?select=removed,research_started,gate_result,company_id&id=eq.${id}`);
    expect(still.json).toEqual([{ removed: false, research_started: false, gate_result: null, company_id: null }]);
    expect(((await h.service("GET", `/discovery_runs?select=status&id=eq.${runId}`)).json as { status: string }[])[0].status).toBe("SHORTLISTED");
  });

  it("members read only their own organization's runs and candidates (any role), another organization sees nothing", async (ctx) => {
    if (!tables) return ctx.skip();
    const { runId } = await seedRun(orgA, "SHORTLISTED", [[1, { name: "ORG-A-ONLY-COMPANY", domain: "org-a-only.example" }]]);
    const own = await adminA.rest("GET", "/discovery_candidates?select=name,quote,source_url");
    expect(own.text).toContain("ORG-A-ONLY-COMPANY");
    expect((await researcherA.rest("GET", "/discovery_candidates?select=name")).text).toContain("ORG-A-ONLY-COMPANY");
    expect((await researcherA.rest("GET", `/discovery_runs?select=id&id=eq.${runId}`)).text).toContain(runId);
    const other = await adminB.rest("GET", "/discovery_candidates?select=name");
    expect(other.status).toBe(200);
    expect(other.text).not.toContain("ORG-A-ONLY-COMPANY");
    expect(other.json).toEqual([]);
    expect((await adminB.rest("GET", `/discovery_runs?select=id&id=eq.${runId}`)).json).toEqual([]);
  });

  it("anon can neither read nor write runs or candidates", async (ctx) => {
    if (!tables) return ctx.skip();
    for (const t of ["discovery_runs", "discovery_candidates"]) {
      const r = await fetch(`${live!.url}/rest/v1/${t}?select=id`, { headers: { apikey: live!.publishable } });
      expect(r.status === 200 ? await r.json() : []).toEqual([]);
      const w = await fetch(`${live!.url}/rest/v1/${t}`, { method: "POST", headers: { apikey: live!.publishable, "content-type": "application/json" }, body: JSON.stringify({ org_id: orgA }) });
      expect(w.status).toBeGreaterThanOrEqual(400);
    }
  });

  it("the database refuses a candidate without a source_url, without a quote, with an empty domain, or with a rank outside 1 to 25", async (ctx) => {
    if (!tables) return ctx.skip();
    const runId = await makeRun(orgA);
    const bad: [string, Record<string, unknown>][] = [
      ["no source_url", { source_url: "" }],
      ["blank source_url", { source_url: "   " }],
      ["null source_url", { source_url: null }],
      ["no quote", { quote: "" }],
      ["blank quote", { quote: "   " }],
      ["null quote", { quote: null }],
      ["empty domain", { domain: "" }],
      ["blank domain", { domain: "  " }],
      ["rank 26", { rank: 26 }],
      ["rank 0", { rank: 0 }],
      ["rank -1", { rank: -1 }],
      ["rank 100", { rank: 100 }],
    ];
    for (const [name, over] of bad) expect((await insCand(cand(orgA, runId, 3, over))).status, name).toBeGreaterThanOrEqual(400);
    expect((await insCand(cand(orgA, runId, 25))).status, "rank 25 is the last allowed").toBe(201);
    expect((await insCand(cand(orgA, runId, 1))).status, "rank 1").toBe(201);
    expect((await insCand(cand(orgA, runId, 1, { domain: "other-one.example" }))).status, "unique (run, rank), if the BE migration has it").toBeGreaterThanOrEqual(400);
  });

  it("a candidate must belong to an existing run of the same organization", async (ctx) => {
    if (!tables) return ctx.skip();
    const runA = await makeRun(orgA);
    expect((await insCand(cand(orgB, runA, 1))).status, "org B row on org A's run").toBeGreaterThanOrEqual(400);
    expect((await insCand(cand(orgA, ZERO, 1))).status, "no such run").toBeGreaterThanOrEqual(400);
  });

  it("no research before the confirmation: research_started is refused on an unconfirmed run, for a removed candidate, and without a company", async (ctx) => {
    if (!tables) return ctx.skip();
    const searching = await makeRun(orgA);
    expect((await insCand(cand(orgA, searching, 1, { research_started: true, company_id: crypto.randomUUID() }))).status, "insert with research_started").toBeGreaterThanOrEqual(400);
    const { ids: [id] } = await seedRun(orgA, "SHORTLISTED", [[2]]);
    expect((await patchCand(orgA, id, { research_started: true })).status, "update on an unconfirmed run").toBeGreaterThanOrEqual(400);
    const company = await mkCompany(orgA);
    const confirmed = await seedRun(orgA, "CONFIRMED", [[1, { removed: false }], [2]]);
    const [first, second] = confirmed.ids;
    expect((await patchCand(orgA, second, { research_started: true })).status, "research needs a created company").toBeGreaterThanOrEqual(400);
    expect((await patchCand(orgA, second, { gate_result: "DUPLICATE", research_started: true })).status, "research needs gate_result ACCEPTED").toBeGreaterThanOrEqual(400);
    if (company) expect((await patchCand(orgA, first, { gate_result: "DUPLICATE", company_id: company.id, research_started: true })).status, "research needs gate_result ACCEPTED even with a company").toBeGreaterThanOrEqual(400);
  });

  it("a confirmed candidate can be marked researched once, and the mark cannot be reset or the company removed afterwards", async (ctx) => {
    if (!tables) return ctx.skip();
    const company = await mkCompany(orgA);
    if (!company) return ctx.skip();
    const { ids: [kept] } = await seedRun(orgA, "CONFIRMED");
    const ok = await patchCand(orgA, kept, { gate_result: "ACCEPTED", company_id: company.id, research_started: true });
    expect(ok.status, ok.text.slice(0, 200)).toBe(200);
    expect((await patchCand(orgA, kept, { research_started: false })).status, "no reset").toBeGreaterThanOrEqual(400);
    expect((await patchCand(orgA, kept, { removed: true })).status, "a researched candidate cannot be removed").toBeGreaterThanOrEqual(400);
  });

  it("identity and provenance never change on update (rank, domain, source_url, quote, run, organization)", async (ctx) => {
    if (!tables) return ctx.skip();
    const { ids: [id] } = await seedRun(orgA, "SHORTLISTED");
    for (const over of [{ rank: 2 }, { domain: "changed.example" }, { source_url: "https://changed.example/x" }, { quote: "A different quote that was never matched." }, { name: "Renamed" }, { org_id: orgB }]) {
      expect((await h.service("PATCH", `/discovery_candidates?id=eq.${id}&org_id=eq.${orgA}`, over, "return=representation")).status, JSON.stringify(over)).toBeGreaterThanOrEqual(400);
    }
    const removed = await h.service("PATCH", `/discovery_candidates?id=eq.${id}&org_id=eq.${orgA}`, { removed: true }, "return=representation");
    expect(removed.status, "removing is allowed before the confirmation").toBe(200);
  });

  it("runs: the database refuses an unknown status, more than 4 queries, a confirmed run without confirmed_at; org and ICP version never change", async (ctx) => {
    if (!tables) return ctx.skip();
    expect((await insRun(orgA, { status: "DONE" })).status).toBeGreaterThanOrEqual(400);
    expect((await insRun(orgA, { queries: Array(5).fill({ text: "dental clinics in United Kingdom", industry: "dental", country: "GB" }) })).status).toBeGreaterThanOrEqual(400);
    expect((await insRun(orgA, { status: "CONFIRMED", confirmed_at: null })).status).toBeGreaterThanOrEqual(400);
    const id = await makeRun(orgA);
    await advance(orgA, id, "SHORTLISTED");
    expect((await h.service("PATCH", `/discovery_runs?id=eq.${id}&org_id=eq.${orgA}`, { org_id: orgB }, "return=representation")).status).toBeGreaterThanOrEqual(400);
    expect((await h.service("PATCH", `/discovery_runs?id=eq.${id}&org_id=eq.${orgA}`, { icp_version: 9999 }, "return=representation")).status).toBeGreaterThanOrEqual(400);
    const conf = await h.service("PATCH", `/discovery_runs?id=eq.${id}&org_id=eq.${orgA}`, { status: "CONFIRMED", confirmed_at: new Date().toISOString() }, "return=representation");
    expect(conf.status, conf.text.slice(0, 160)).toBe(200);
    expect((await h.service("PATCH", `/discovery_runs?id=eq.${id}&org_id=eq.${orgA}`, { status: "SHORTLISTED" }, "return=representation")).status, "a confirmed run stays confirmed").toBeGreaterThanOrEqual(400);
  });

  describe("guard 2 (sec M4b audit): the state machine of runs and candidates", () => {
    const refused = (r: { status: number }, why: string) => expect(r.status, why).toBeGreaterThanOrEqual(400);
    const now = () => new Date().toISOString();
    beforeAll(async () => {
      if (!tables) return;
      const id = await makeRun(orgA);
      const applied = (await patchRun(orgA, id, { status: "CONFIRMED", confirmed_at: now() })).status >= 400; // SEARCHING -> CONFIRMED is refused once guard 2 is applied
      if (!applied) console.warn("[rls-m4b] sec M4b guard2 (20261201030200) not applied: guard 2 tests will fail until it is");
    });

    it("run status moves only SEARCHING -> SHORTLISTED or FAILED, SHORTLISTED -> CONFIRMED; nothing leaves FAILED or CONFIRMED", async (ctx) => {
      if (!tables) return ctx.skip();
      const a = await makeRun(orgA);
      refused(await patchRun(orgA, a, { status: "CONFIRMED", confirmed_at: now() }), "SEARCHING -> CONFIRMED");
      expect((await patchRun(orgA, a, { status: "SHORTLISTED" })).status, "SEARCHING -> SHORTLISTED").toBe(200);
      refused(await patchRun(orgA, a, { status: "SEARCHING" }), "SHORTLISTED -> SEARCHING");
      refused(await patchRun(orgA, a, { status: "FAILED" }), "SHORTLISTED -> FAILED");
      refused(await patchRun(orgA, a, { status: "CONFIRMED" }), "CONFIRMED needs confirmed_at");
      expect((await patchRun(orgA, a, { status: "CONFIRMED", confirmed_at: now() })).status, "SHORTLISTED -> CONFIRMED").toBe(200);
      for (const to of ["SEARCHING", "SHORTLISTED", "FAILED"]) refused(await patchRun(orgA, a, { status: to, confirmed_at: null }), `CONFIRMED -> ${to}`);
      refused(await patchRun(orgA, a, { confirmed_at: new Date(Date.now() + 1000).toISOString() }), "confirmed_at never changes");
      const f = await makeRun(orgA);
      expect((await patchRun(orgA, f, { status: "FAILED", message: "The search failed." })).status, "SEARCHING -> FAILED").toBe(200);
      for (const to of ["SEARCHING", "SHORTLISTED"]) refused(await patchRun(orgA, f, { status: to }), `FAILED -> ${to}`);
      refused(await patchRun(orgA, f, { status: "CONFIRMED", confirmed_at: now() }), "FAILED -> CONFIRMED");
      const e = await makeRun(orgA);
      refused(await patchRun(orgA, e, { confirmed_at: now() }), "confirmed_at only on a confirmed run");
    });

    it("a candidate can be inserted only into a run that is SEARCHING, and a new candidate carries no outcome", async (ctx) => {
      if (!tables) return ctx.skip();
      for (const to of ["SHORTLISTED", "CONFIRMED", "FAILED"]) {
        const { runId } = await seedRun(orgA, to, []);
        refused(await insCand(cand(orgA, runId, 1)), `insert into a ${to} run`);
      }
      const searching = await makeRun(orgA);
      for (const over of [{ removed: true }, { gate_result: "ACCEPTED" }, { research_started: true }]) refused(await insCand(cand(orgA, searching, 1, over)), JSON.stringify(over));
      expect((await insCand(cand(orgA, searching, 1))).status).toBe(201);
    });

    it("removed changes only while the run is SHORTLISTED (the remove-versus-confirm race): never while SEARCHING, never after the confirmation", async (ctx) => {
      if (!tables) return ctx.skip();
      const searching = await makeRun(orgA);
      const sid = idOf(await insCand(cand(orgA, searching, 1)));
      refused(await patchCand(orgA, sid, { removed: true }), "remove while SEARCHING");
      const { runId, ids: [id] } = await seedRun(orgA, "SHORTLISTED");
      expect((await patchCand(orgA, id, { removed: true })).status, "remove while SHORTLISTED").toBe(200);
      expect((await patchCand(orgA, id, { removed: false })).status, "bring back while SHORTLISTED").toBe(200);
      expect((await patchRun(orgA, runId, { status: "CONFIRMED", confirmed_at: now() })).status).toBe(200);
      refused(await patchCand(orgA, id, { removed: true }), "remove after the confirmation");
    });

    it("gate_result and company_id are written once, only on a CONFIRMED run, and never changed or reset", async (ctx) => {
      if (!tables) return ctx.skip();
      const co = await mkCompany(orgA);
      const co2 = await mkCompany(orgA);
      const early = await seedRun(orgA, "SHORTLISTED");
      refused(await patchCand(orgA, early.ids[0], { gate_result: "ACCEPTED" }), "gate_result before the confirmation");
      if (co) refused(await patchCand(orgA, early.ids[0], { company_id: co.id }), "company_id before the confirmation");
      const { ids: [id] } = await seedRun(orgA, "CONFIRMED");
      expect((await patchCand(orgA, id, { gate_result: "DUPLICATE" })).status, "the one outcome write").toBe(200);
      refused(await patchCand(orgA, id, { gate_result: "ACCEPTED" }), "gate_result changed");
      refused(await patchCand(orgA, id, { gate_result: null }), "gate_result reset");
      if (co && co2) {
        const second = (await seedRun(orgA, "CONFIRMED")).ids[0];
        expect((await patchCand(orgA, second, { gate_result: "ACCEPTED", company_id: co.id })).status, "outcome with a company").toBe(200);
        refused(await patchCand(orgA, second, { company_id: co2.id }), "company_id changed");
        refused(await patchCand(orgA, second, { company_id: null }), "company_id reset");
        refused(await patchCand(orgA, second, { gate_result: "DUPLICATE" }), "gate_result changed after a company");
      }
    });

    it("company_id must belong to the same organization as the candidate", async (ctx) => {
      if (!tables) return ctx.skip();
      const foreign = await mkCompany(orgB);
      if (!foreign) return ctx.skip();
      const { ids: [id] } = await seedRun(orgA, "CONFIRMED");
      refused(await patchCand(orgA, id, { gate_result: "ACCEPTED", company_id: foreign.id }), "another organization's company");
      refused(await patchCand(orgA, id, { gate_result: "ACCEPTED", company_id: ZERO }), "no such company");
      const own = await mkCompany(orgA);
      if (own) expect((await patchCand(orgA, id, { gate_result: "ACCEPTED", company_id: own.id })).status).toBe(200);
    });

    it("research_started = true needs gate_result ACCEPTED and a company_id, and cannot be set on a removed candidate", async (ctx) => {
      if (!tables) return ctx.skip();
      const co = await mkCompany(orgA);
      if (!co) return ctx.skip();
      const { ids: [a, b, c] } = await seedRun(orgA, "CONFIRMED", [[1], [2], [3]]);
      refused(await patchCand(orgA, a, { research_started: true }), "no gate result, no company");
      refused(await patchCand(orgA, a, { gate_result: "ACCEPTED", research_started: true }), "no company");
      refused(await patchCand(orgA, b, { gate_result: "DUPLICATE", company_id: co.id, research_started: true }), "gate result is not ACCEPTED");
      expect((await patchCand(orgA, c, { gate_result: "ACCEPTED", company_id: co.id, research_started: true })).status, "the one valid outcome").toBe(200);
      // a candidate cannot be inserted removed (guard 2: a new candidate carries no outcome): remove it while the run is SHORTLISTED, then confirm the run
      const removed = await seedRun(orgA, "SHORTLISTED", [[1]]);
      expect((await patchCand(orgA, removed.ids[0], { removed: true })).status, "removing before the confirmation").toBe(200);
      expect((await patchRun(orgA, removed.runId, { status: "CONFIRMED", confirmed_at: new Date().toISOString() })).status).toBe(200);
      const co2 = await mkCompany(orgA);
      if (co2) refused(await patchCand(orgA, removed.ids[0], { gate_result: "ACCEPTED", company_id: co2.id, research_started: true }), "removed candidate");
    });
  });

  describe.skipIf(!appBase)("routes (needs APP_BASE_URL): 403 for non-admins, 404 across organizations, same body as a missing id, nothing created before a confirm", () => {
    it("PUT /api/discovery/runs/[id]/candidates/[candidateId]: Org B naming Org A's ids gets the same 404 as unknown ids; a researcher in Org A gets 403; nothing changes", async (ctx) => {
      if (!tables) return ctx.skip();
      const { runId, ids: [id] } = await seedRun(orgA, "SHORTLISTED");
      const body = { removed: true };
      const real = await adminB.app("PUT", `/api/discovery/runs/${runId}/candidates/${id}`, body);
      const none = await adminB.app("PUT", `/api/discovery/runs/${ZERO}/candidates/${ZERO}`, body);
      expectCrossOrgDenied(real, none);
      expect((await researcherA.app("PUT", `/api/discovery/runs/${runId}/candidates/${id}`, body)).status).toBe(403);
      // own run, someone else's candidate id in the path
      const runA2 = (await seedRun(orgA, "SHORTLISTED", [[1, { domain: "other-run.example" }]])).runId;
      expect((await adminA.app("PUT", `/api/discovery/runs/${runA2}/candidates/${id}`, body)).status, "candidate of another run").toBe(404);
      expect(((await h.service("GET", `/discovery_candidates?select=removed&id=eq.${id}`)).json as { removed: boolean }[])[0].removed).toBe(false);
    });

    it("PUT with forged server-owned fields is refused (400) and nothing is written", async (ctx) => {
      if (!tables) return ctx.skip();
      const { runId, ids: [id] } = await seedRun(orgA, "SHORTLISTED");
      for (const forged of [{ gate_result: "ACCEPTED" }, { company_id: crypto.randomUUID() }, { research_started: true }, { rank: 1 }]) {
        const r = await adminA.app("PUT", `/api/discovery/runs/${runId}/candidates/${id}`, { removed: true, ...forged });
        expect(r.status, JSON.stringify(forged)).toBeGreaterThanOrEqual(400);
        expect(r.status).toBeLessThan(500);
      }
      const row = (await h.service("GET", `/discovery_candidates?select=removed,research_started,gate_result,company_id,rank&id=eq.${id}`)).json as Record<string, unknown>[];
      expect(row[0]).toEqual({ removed: false, research_started: false, gate_result: null, company_id: null, rank: 1 });
    });

    it("POST /api/discovery/runs/[id]/confirm: Org B gets the same 404 as an unknown id; a researcher gets 403; confirm without confirm:true is refused; no company is created and no research starts", async (ctx) => {
      if (!tables) return ctx.skip();
      const { runId } = await seedRun(orgA, "SHORTLISTED");
      const companiesBefore = ((await h.service("GET", `/companies?select=id&org_id=eq.${orgA}`)).json as unknown[]).length;
      const real = await adminB.app("POST", `/api/discovery/runs/${runId}/confirm`, { confirm: true });
      const none = await adminB.app("POST", `/api/discovery/runs/${ZERO}/confirm`, { confirm: true });
      expectCrossOrgDenied(real, none);
      expect((await researcherA.app("POST", `/api/discovery/runs/${runId}/confirm`, { confirm: true })).status).toBe(403);
      for (const bad of [{}, { confirm: false }, { confirm: "true" }, { confirm: true, research_started: true }]) {
        const r = await adminA.app("POST", `/api/discovery/runs/${runId}/confirm`, bad);
        expect(r.status, JSON.stringify(bad)).toBeGreaterThanOrEqual(400);
        expect(r.status).toBeLessThan(500);
      }
      expect(((await h.service("GET", `/discovery_runs?select=status&id=eq.${runId}`)).json as { status: string }[])[0].status).toBe("SHORTLISTED");
      expect(((await h.service("GET", `/discovery_candidates?select=research_started,company_id&run_id=eq.${runId}`)).json as { research_started: boolean; company_id: string | null }[]).every((c) => !c.research_started && c.company_id === null)).toBe(true);
      expect(((await h.service("GET", `/companies?select=id&org_id=eq.${orgA}`)).json as unknown[]).length, "no company before a confirmation").toBe(companiesBefore);
      expect(((await h.service("GET", `/research_runs?select=id&org_id=eq.${orgA}`)).json as unknown[]).length, "no research before a confirmation").toBe(0);
    });

    it("POST /api/discovery/runs: a researcher gets 403 and no audit event is written; a body with fields is refused", async (ctx) => {
      if (!tables) return ctx.skip();
      const before = await h.service("GET", `/audit_events?select=id&org_id=eq.${orgA}&action=eq.DISCOVERY_RUN_STARTED`);
      expect((await researcherA.app("POST", "/api/discovery/runs", {})).status).toBe(403);
      const forged = await adminA.app("POST", "/api/discovery/runs", { org_id: orgB, query: "dentists" });
      expect(forged.status).toBeGreaterThanOrEqual(400);
      expect(forged.status).toBeLessThan(500);
      const after = await h.service("GET", `/audit_events?select=id&org_id=eq.${orgA}&action=eq.DISCOVERY_RUN_STARTED`);
      expect((after.json as unknown[]).length).toBe((before.json as unknown[]).length);
    });

    it("GET /api/discovery is organization-scoped: Org B never sees Org A's run or companies", async (ctx) => {
      if (!tables) return ctx.skip();
      const { runId } = await seedRun(orgA, "SHORTLISTED", [[1, { name: "ORG-A-ONLY-COMPANY", domain: "org-a-only.example" }]]);
      const r = await adminB.app("GET", "/api/discovery");
      expect([200, 404, 409]).toContain(r.status);
      expect(r.text).not.toContain("ORG-A-ONLY-COMPANY");
      expect(r.text).not.toContain(runId);
      expect((await researcherA.app("GET", "/api/discovery")).status, "other roles can read").not.toBe(403);
    });
  });
});
