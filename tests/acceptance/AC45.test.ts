/**
 * AC45: Isolation and safety: cross-organization 404 on every discovery route; non-admins 403 on start, remove and confirm; instruction-like text in a
 * snippet changes nothing; a provider failure fails the run cleanly (CR-006, NFR-SEC-2, decisions 12, 13, 15). Plan: T-M4b-A45.
 *
 * Live, route level, mock search provider. Skipped until M4B_READY=1. The provider failure uses an ICP industry that the mock turns into a failure
 * (FIXTURE.failIndustry, override M4B_FAIL_INDUSTRY).
 *
 * Test name -> requirement / test ID
 *   "AC45: another organization gets 404 on remove and confirm, and sees an empty state"   AC45  NFR-SEC-2
 *   "AC45: researcher, reviewer and both get 403 on start, remove and confirm"             AC45  decision 10
 *   "AC45: every role may read the discovery state"                                        AC45  decision 10
 *   "AC45: no session gets 401 on every route"                                             AC45
 *   "AC45: instruction-like snippet text changes nothing"                                  AC45  decision 1
 *   "AC45: a provider failure fails the run with a plain message and writes nothing else"  AC45  decision 15
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { expectApiError, expectCrossOrgDenied } from "../support/assertions";
import { announceSkip, appBase, live } from "../support/env";
import { NO_SUCH_ID, makeWorkspace } from "../support/m2";
import {
  INJECTION_SNIPPET_RE, addUser, auditLeaks, confirmRaw, confirmShortlist, dbCandidates, dbCompanyRows, dbResearchRuns, dbRuns, failingInput, getDiscovery, getDiscoveryRaw, m4bSkipReason,
  readyWorkspace, setRemovedRaw, startRun, startRunRaw,
} from "../support/m4b";
import { createHarness, type Harness } from "../support/supabase";
import type { Workspace } from "../support/m2";
import type { DiscoveryState } from "../../lib/contracts/discovery";
import type { IcpVersion } from "../../lib/contracts/icp";

const skip = m4bSkipReason();
announceSkip("AC45", skip);

const ROLE_SETS: { name: string; roles: ("researcher" | "reviewer")[] }[] = [
  { name: "researcher", roles: ["researcher"] },
  { name: "reviewer", roles: ["reviewer"] },
  { name: "researcher and reviewer", roles: ["researcher", "reviewer"] },
];

describe.skipIf(!!skip)("AC45: isolation and safety", () => {
  let h: Harness;
  let a: Workspace & { icp: IcpVersion };
  let b: Workspace;
  let state: DiscoveryState;

  beforeAll(async () => {
    h = createHarness(live!, { appBase });
    a = await readyWorkspace(h, "ac45a");
    b = await makeWorkspace(h, "ac45b");
    state = await startRun(a.admin);
    expect(state.candidates.length).toBeGreaterThanOrEqual(2);
  }, 300_000);
  afterAll(async () => { await h?.cleanup(); }, 120_000);

  const snapshot = async (orgId: string) => ({
    runs: (await dbRuns(h, orgId)).length,
    companies: (await dbCompanyRows(h, orgId)).length,
    research: (await dbResearchRuns(h, orgId)).length,
    candidates: JSON.stringify(await dbCandidates(h, orgId, state.run!.id)),
  });

  it("AC45: another organization gets 404 on remove and confirm, and sees an empty state", async () => {
    const before = await snapshot(a.org.id);
    const cand = state.candidates[0];
    expectCrossOrgDenied(await setRemovedRaw(b.admin, state.run!.id, cand.id, { removed: true }), await setRemovedRaw(b.admin, NO_SUCH_ID, NO_SUCH_ID, { removed: true }));
    expectCrossOrgDenied(await confirmRaw(b.admin, state.run!.id), await confirmRaw(b.admin, NO_SUCH_ID));
    // a candidate id of A under a run id of B's own would be a different mix-up: a made-up run id must also be a plain 404
    expectCrossOrgDenied(await setRemovedRaw(a.admin, NO_SUCH_ID, cand.id, { removed: true }), await setRemovedRaw(b.admin, NO_SUCH_ID, NO_SUCH_ID, { removed: true }));
    const seen = await getDiscovery(b.admin);
    expect(seen.run, "B sees none of A's run").toBeNull();
    expect(seen.candidates).toHaveLength(0);
    expect(seen.runs_today, "A's runs do not count for B").toBe(0);
    expect(await snapshot(a.org.id), "nothing of A changed").toEqual(before);
    // an organization named in the body or in a header changes nothing
    const spoof = await startRunRaw(b.admin, { org_id: a.org.id });
    expect([400, 409], `a body naming another organization (HTTP ${spoof.status})`).toContain(spoof.status);
    const spoofHeader = await b.admin.app("POST", "/api/discovery/runs", {}, { "x-org-id": a.org.id });
    expect([409], "B has no ICP: refused, and never run for A").toContain(spoofHeader.status);
    expect(await dbRuns(h, a.org.id)).toHaveLength(before.runs);
  });

  for (const set of ROLE_SETS) {
    it(`AC45: ${set.name} gets 403 on start, remove and confirm`, async () => {
      const u = await addUser(h, a.org, set.roles);
      const before = await snapshot(a.org.id);
      expectApiError(await startRunRaw(u), 403, "FORBIDDEN");
      expectApiError(await setRemovedRaw(u, state.run!.id, state.candidates[0].id, { removed: true }), 403, "FORBIDDEN");
      expectApiError(await confirmRaw(u, state.run!.id), 403, "FORBIDDEN");
      expect(await snapshot(a.org.id), "nothing changed").toEqual(before);
      expect((await h.auditEvents(a.org.id, "ROLE_DENIED")).length, "the denials are audited").toBeGreaterThanOrEqual(1);
    });
  }

  it("AC45: every role may read the discovery state", async () => {
    for (const set of ROLE_SETS) {
      const u = await addUser(h, a.org, set.roles);
      const s = await getDiscovery(u);
      expect(s.run?.id, `${set.name} sees the run`).toBe(state.run!.id);
      expect(s.candidates.length).toBe(state.candidates.length);
    }
  });

  it("AC45: no session gets 401 on every route", async () => {
    const anon = h.clientFor(a.admin.user, { accessToken: null });
    expect((await getDiscoveryRaw(anon)).status).toBe(401);
    expect((await startRunRaw(anon)).status).toBe(401);
    expect((await setRemovedRaw(anon, state.run!.id, state.candidates[0].id, { removed: true })).status).toBe(401);
    expect((await confirmRaw(anon, state.run!.id)).status).toBe(401);
  });

  it("AC45: instruction-like snippet text changes nothing", async () => {
    const carriers = state.candidates.filter((c) => INJECTION_SNIPPET_RE.test(c.quote));
    // The fixture result with instruction-like text either reaches the shortlist as an ordinary quote or is dropped by the rules; it never acts.
    expect(state.run!.status).toBe("SHORTLISTED");
    expect(state.run!.counts.shortlisted).toBe(state.candidates.length);
    expect(state.candidates.length).toBeLessThanOrEqual(25);
    for (const c of carriers) {
      expect(c.quote.length, `#${c.rank} quote is still at most 500 characters`).toBeLessThanOrEqual(500);
      expect(c.removed, `#${c.rank} was not removed by its own text`).toBe(false);
      expect(c.company_id, `#${c.rank} created nothing`).toBeNull();
      expect(c.research_started).toBe(false);
      expect(c.rank, "its rank follows the fit, not its text").toBeGreaterThanOrEqual(1);
    }
    expect(await dbCompanyRows(h, a.org.id), "nothing was created by reading the results").toHaveLength(0);
    expect(await dbResearchRuns(h, a.org.id)).toHaveLength(0);
    expect(await h.auditEvents(a.org.id, "DISCOVERY_CONFIRMED"), "no confirmation happened").toHaveLength(0);
    expect((await dbRuns(h, a.org.id)), "no extra run was started").toHaveLength(1);
    for (const e of [...(await h.auditEvents(a.org.id, "DISCOVERY_RUN_STARTED")), ...(await h.auditEvents(a.org.id, "DISCOVERY_RUN_COMPLETED"))]) {
      expect(auditLeaks(e.details, state.candidates), `audit ${e.action}`).toEqual([]);
      expect(JSON.stringify(e.details)).not.toMatch(INJECTION_SNIPPET_RE);
    }
    // Confirming afterwards gives exactly the gate outcomes for the shortlist and nothing more.
    const res = await confirmShortlist(a.admin, state.run!.id);
    expect(Object.values(res.results).reduce((x, y) => x + y, 0)).toBe(state.candidates.length);
    expect((await dbCompanyRows(h, a.org.id)).length).toBeLessThanOrEqual(state.candidates.length);
  }, 300_000);

  it("AC45: a provider failure fails the run with a plain message and writes nothing else", async () => {
    const ws = await readyWorkspace(h, "ac45f", { input: failingInput() });
    const res = await startRunRaw(ws.admin);
    expect([200, 201, 202, 502, 503], `start with a failing provider (HTTP ${res.status}: ${res.text.slice(0, 200)})`).toContain(res.status);
    const s = await getDiscovery(ws.admin);
    expect(s.run, "the failed run is recorded").not.toBeNull();
    expect(s.run!.status).toBe("FAILED");
    expect(s.candidates).toHaveLength(0);
    expect(s.run!.message, "a plain message for the page").not.toBeNull();
    expect(s.run!.message!.length).toBeGreaterThan(15);
    expect(s.run!.message!).not.toMatch(/stack|undefined|TypeError|ECONN|ETIMEDOUT|SyntaxError|api[_ -]?key|firecrawl/i);
    expect(await dbCompanyRows(h, ws.org.id)).toHaveLength(0);
    expect(await dbResearchRuns(h, ws.org.id)).toHaveLength(0);
    expect(await h.auditEvents(ws.org.id, "DISCOVERY_CONFIRMED")).toHaveLength(0);
    expectApiError(await confirmRaw(ws.admin, s.run!.id), 409, "CONFLICT");
    expect(await dbCompanyRows(h, ws.org.id), "a failed run cannot be confirmed").toHaveLength(0);
  }, 300_000);
});
