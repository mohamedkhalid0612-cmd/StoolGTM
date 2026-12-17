/**
 * Milestone 6, AC32 (WS-SEC): the usage caps against the real app and the real database (contract lib/contracts/governance.ts; PRD FR-CAP-1 to FR-CAP-3). WRITTEN, NOT RUN by its author: the coordinator
 * runs it after the M6 migrations are applied and the app is rebuilt and restarted. It never starts, stops or touches a server.
 *
 * NEEDS (the skip prints which is missing): the three Supabase variables, APP_BASE_URL = the MOCK-AI app (the same app as the CR-018 suites: AI_PROVIDER=mock, STOOL_ALLOW_DEV_PROVIDERS=1) and M5_READY=1.
 * Run one file at a time:   node node_modules/vitest/vitest.mjs run tests/acceptance/M6-caps.test.ts --no-file-parallelism
 *
 * WHAT IT PROVES, each as its own case:
 *   usage      every role reads GET /api/usage (UsageView: five lines, the FR-CAP-1 defaults, no user id); nobody signed in is 401; another organization's numbers never show (per organization, FR-CAP-3);
 *   thresholds 79% is OK, 80% is a WARNING with a sentence that names the percentage, 99% is still a WARNING, 100% is REACHED (drafts and research runs, the two monthly counters);
 *   drafts     at 100% a NEW draft is refused 409 CAP_REACHED (fields.metric drafts, the plain sentence, nothing created); a draft asked for just BELOW the cap is accepted and FINISHES although the cap is reached
 *              while it runs (running work finishes, AC32); a refusal leaves ONE audit row per organization, metric and day (ids and numbers only); another organization writes drafts freely meanwhile;
 *   research   at 100% a NEW research run is refused 409 CAP_REACHED (fields.metric research_runs) and nothing is started;
 *   import     a file with more rows than the import cap is refused 409 CAP_REACHED (import_rows) and imports nothing; a file of exactly the cap is accepted;
 *   companies  at the active-company cap an import is refused 409 CAP_REACHED (active_companies) and adds nothing;
 *   leaks      no user id key, no company name and no text in any answer or audit row of this file.
 *
 * ASSUMPTIONS (an unverifiable one is a TEST fault if a case fails on it; the message names it):
 *   - the caps live in `organizations.caps` under the keys of lib/domain/caps.ts (research_runs_per_month, drafts_per_month, rows_per_import, active_companies, pages_per_company); the usage counters in
 *     `usage_counters` (period = first day of the UTC month; metric research_runs or drafts);
 *   - the cap check runs when the work is ASKED FOR, before the work is validated further, so a company that would otherwise be refused for another reason (offer, status) must be a good one: the world has a
 *     selected offer and a researched company;
 *   - a draft counts as one unit when it is saved; the draft queue is `file` or `inprocess` as M5.generateQueue says (generateDraft waits for it);
 *   - a refused import answers the error code CAP_REACHED with `fields.metric`.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CAP_DEFAULTS, CAP_METRICS, CAP_WARNING_SHARE, capReachedMessage, M6_AUDIT_ACTIONS, type CapMetric } from "../../lib/contracts/governance";
import { generatedCsv } from "../support/csv";
import { importCsv } from "../support/m2";
import { announceSkip, appBase, live } from "../support/env";
import { generateDraft, generateDraftRaw, makeM5World, seedCompany, seedFinding, type M5World } from "../support/m5";
import { prdFacts } from "../fixtures/drafts";
import { createHarness, type Harness, type HttpResult } from "../support/supabase";
import { startResearch } from "../support/m3";
import { countTable, dbAudit, errorCode, errorFields, getUsage, lineOf, m6, m6Skip, personalLeaks, setCaps, setUsed, walk } from "../security/m6-live-kit";

const skip = m6Skip(true);
announceSkip("M6-caps (usage caps, AC32)", skip);

const LONG = 900_000;
const MARK = "ZXMARKCAPS";

describe.skipIf(!!skip)("M6 caps: warning at 80%, refusal at 100%, running work finishes, per organization (real app, real database)", () => {
  let h: Harness;
  let A: M5World; // the organization whose caps are lowered
  let B: M5World; // another organization (default caps): never affected
  const seen: string[] = [];
  const note = (res: HttpResult): HttpResult => {
    seen.push(res.text);
    return res;
  };

  const refusal = (res: HttpResult, metric: CapMetric): void => {
    expect(res.status, `a new unit of ${metric} work at the cap is refused (HTTP ${res.status} ${errorCode(res)})`).toBe(409);
    expect(errorCode(res), "the error code").toBe("CAP_REACHED");
    expect(errorFields(res).metric, "the refusal names the metric").toBe(metric);
    expect(String((res.json as { error?: { message?: string } }).error?.message), "the refusal is the plain sentence of the contract").toContain(capReachedMessage(metric));
  };

  beforeAll(async () => {
    h = createHarness(live!, { appBase });
    A = await makeM5World(h, "m6capa");
    B = await makeM5World(h, "m6capb");
  }, LONG);

  afterAll(async () => {
    await h?.cleanup();
  }, LONG);

  describe("usage view", () => {
    it("every role reads five lines with the FR-CAP-1 defaults; nobody signed in is 401; no user id in the answer", async () => {
      for (const c of [A.admin, A.reviewer, A.researcher]) {
        const res = note(await m6(c).usage());
        expect(res.status, `${c.user.roles.join("+")} reads the usage`).toBe(200);
        const view = await getUsage(c);
        expect(view.lines.map((l) => l.metric).sort(), "one line per metric").toEqual([...CAP_METRICS].sort());
        for (const metric of CAP_METRICS) expect(lineOf(view, metric).limit, `${metric}: the default limit`).toBe(CAP_DEFAULTS[metric]);
        expect(view.period, "the period is the first day of the UTC month").toMatch(/^\d{4}-\d{2}-01$/);
        for (const key of walk(res.json).keys) expect(key, "no key names a person").not.toMatch(/(^|_)(user|approved|requested|created|updated|queued)_?(by|id)$/);
      }
      const out = h.clientFor(A.admin.user, { accessToken: null });
      expect((await m6(out).usage()).status).toBe(401);
    }, LONG);

    it("counts per organization: A's counter does not show in B's view", async () => {
      await setUsed(h, A.org.id, "drafts", 150);
      const a = lineOf(await getUsage(A.admin), "drafts");
      const b = lineOf(await getUsage(B.admin), "drafts");
      expect(a.used, "A sees its own number").toBe(150);
      expect(b.used, "B does not see A's number").not.toBe(150);
      expect(b.limit, "B keeps the default limit").toBe(CAP_DEFAULTS.drafts);
      await setUsed(h, A.org.id, "drafts", 0);
    }, LONG);
  });

  describe("thresholds (the two monthly counters)", () => {
    it.each([
      ["drafts", 100],
      ["research_runs", 50],
    ] as const)("%s: 79% is OK, 80% is a WARNING that names the percentage, 99% is a WARNING, 100% is REACHED", async (metric, limit) => {
      await setCaps(h, A.org.id, { [metric]: limit });
      const at = async (used: number) => {
        await setUsed(h, A.org.id, metric, used);
        return lineOf(await getUsage(A.admin), metric);
      };
      const cut = limit * CAP_WARNING_SHARE;
      const ok = await at(cut - 1);
      expect(ok, "just under 80%").toMatchObject({ used: cut - 1, limit, state: "OK" });
      const warn = await at(cut);
      expect(warn, "exactly 80%").toMatchObject({ used: cut, limit, state: "WARNING" });
      expect(warn.explanation, "the sentence names the share used").toContain("80%");
      expect(await at(limit - 1), "one below the cap").toMatchObject({ state: "WARNING" });
      const reached = await at(limit);
      expect(reached, "at the cap").toMatchObject({ used: limit, limit, state: "REACHED" });
      expect(reached.explanation, "the sentence says new work is refused").toMatch(/refused/i);
      await setUsed(h, A.org.id, metric, 0);
      await setCaps(h, A.org.id, {});
    }, LONG);
  });

  describe("drafts", () => {
    it("a draft asked for below the cap finishes although the cap is reached while it runs; the next NEW draft is refused (one audit row); another organization still writes", async () => {
      const first = await seedCompany(A, { name: `Cap ${MARK} One Ltd` });
      const second = await seedCompany(A, { name: `Cap ${MARK} Two Ltd` });
      const bCompany = await seedCompany(B, { name: `Cap ${MARK} Other Ltd` });
      // a draft needs at least two citable facts
      for (const [w, c] of [[A, first], [A, second], [B, bCompany]] as const) {
        await seedFinding(w, c.id, prdFacts().leeds);
        await seedFinding(w, c.id, prdFacts().careers);
      }
      await setCaps(h, A.org.id, { drafts: 10 });
      await setUsed(h, A.org.id, "drafts", 9);
      const before = await countTable(h, "drafts", A.org.id);

      // below the cap: accepted, and it runs to the end (generateDraft waits for the queue)
      const view = await generateDraft(A.admin, first.id);
      expect(view.company_id, "the draft belongs to the company asked for").toBe(first.id);
      expect(await countTable(h, "drafts", A.org.id), "the running draft finished and was saved").toBe(before + 1);
      const reached = lineOf(await getUsage(A.admin), "drafts");
      expect(reached.state, "the cap was reached by that draft").toBe("REACHED");
      expect(reached.used, "the counter holds at least the cap").toBeGreaterThanOrEqual(10);

      // a NEW draft is refused, twice, and the refusals leave exactly one audit row for the day
      for (let i = 0; i < 2; i++) {
        refusal(note(await generateDraftRaw(A.admin, second.id)), "drafts");
        refusal(note(await generateDraftRaw(A.researcher, second.id)), "drafts"); // only a Researcher (or the Admin) writes drafts
      }
      expect(await countTable(h, "drafts", A.org.id), "a refused draft creates nothing").toBe(before + 1);
      const rows = (await dbAudit(h, A.org.id, "&action=eq.CAP_REACHED")).filter((r) => (r.details as { metric?: string } | null)?.metric === "drafts");
      expect(rows, "one CAP_REACHED audit row per organization, metric and day").toHaveLength(1);
      const details = rows[0]!.details as Record<string, unknown>;
      expect(details, "ids, the metric and numbers only").toMatchObject({ metric: "drafts", limit: 10 });
      expect(personalLeaks(rows, [MARK, "Ltd"]), "no company name in the audit row").toEqual([]);
      expect(M6_AUDIT_ACTIONS, "CAP_REACHED is a named M6 action").toContain("CAP_REACHED");

      // another organization is not affected by A's cap
      const other = await generateDraft(B.admin, bCompany.id);
      expect(other.company_id).toBe(bCompany.id);
      expect(lineOf(await getUsage(B.admin), "drafts").state, "B is far from its own cap").toBe("OK");
      await setUsed(h, A.org.id, "drafts", 0);
      await setCaps(h, A.org.id, {});
    }, LONG);
  });

  describe("research runs", () => {
    it("at the cap a NEW research run is refused 409 CAP_REACHED and nothing starts", async () => {
      const company = await seedCompany(A, { name: `Cap ${MARK} Research Ltd`, status: "IMPORTED" });
      await setCaps(h, A.org.id, { research_runs: 5 });
      await setUsed(h, A.org.id, "research_runs", 5);
      const runsBefore = await countTable(h, "research_runs", A.org.id);
      refusal(note(await startResearch(A.admin, company.id)), "research_runs");
      expect(await countTable(h, "research_runs", A.org.id), "no run was created").toBe(runsBefore);
      await setUsed(h, A.org.id, "research_runs", 0);
      await setCaps(h, A.org.id, {});
    }, LONG);
  });

  describe("import and company caps", () => {
    it("a file over the import cap is refused 409 CAP_REACHED and imports nothing; a file of exactly the cap is accepted", async () => {
      await setCaps(h, A.org.id, { import_rows: 5 });
      const before = await countTable(h, "companies", A.org.id);
      refusal(note(await importCsv(A.admin, generatedCsv(6, "m6over"))), "import_rows");
      expect(await countTable(h, "companies", A.org.id), "a refused import adds no company").toBe(before);
      const ok = note(await importCsv(A.admin, generatedCsv(5, "m6exact")));
      expect(ok.status, `a file of exactly the cap is accepted (HTTP ${ok.status} ${errorCode(ok)})`).toBe(201);
      expect(await countTable(h, "companies", A.org.id), "five companies were added").toBe(before + 5);
      await setCaps(h, A.org.id, {});
    }, LONG);

    it("at the active-company cap an import is refused 409 CAP_REACHED and adds nothing", async () => {
      const total = await countTable(h, "companies", A.org.id);
      await setCaps(h, A.org.id, { active_companies: total });
      expect(lineOf(await getUsage(A.admin), "active_companies"), "the company line is full").toMatchObject({ used: total, limit: total, state: "REACHED" });
      refusal(note(await importCsv(A.admin, generatedCsv(1, "m6full"))), "active_companies");
      expect(await countTable(h, "companies", A.org.id), "nothing was added").toBe(total);
      // another organization still imports
      const b = note(await importCsv(B.admin, generatedCsv(2, "m6bfree")));
      expect(b.status, "B's caps are its own").toBe(201);
      await setCaps(h, A.org.id, {});
    }, LONG);
  });

  describe("leaks", () => {
    it("no company name and no user id key in any answer this file got", () => {
      expect(personalLeaks(seen.map((t) => t.replace(capReachedMessage("drafts"), "")), [MARK]), "no marker of a made-up company").toEqual([]);
      for (const text of seen) {
        let json: unknown = null;
        try {
          json = JSON.parse(text);
        } catch {
          continue;
        }
        for (const key of walk(json).keys) expect(key, "no key names a person").not.toMatch(/^(approved_by|requested_by|created_by|updated_by|queued_by|user_id)$/);
      }
    });
  });
});
