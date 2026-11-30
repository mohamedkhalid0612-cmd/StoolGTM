/**
 * AC42: No company is created and no research starts before the confirmation; removed companies are never created or researched; confirm without
 * `confirm: true` is refused; a second confirm starts nothing twice (CR-006, FR-DSC-5, D-16). Plan: T-M4b-A42.
 *
 * Live, route level, mock search provider, RUN_DISPATCHER=inprocess. Skipped until M4B_READY=1. State is read with the secret key (companies,
 * research_runs, discovery_candidates) so a missing write cannot hide.
 *
 * Test name -> requirement / test ID
 *   "AC42: a finished search creates no company and starts no research"                    AC42  D-16
 *   "AC42: removing a company changes only that candidate, and it can be brought back"      AC42  FR-DSC-5
 *   "AC42: confirm without confirm: true is refused (400) and creates nothing"              AC42  FR-DSC-5
 *   "AC42: confirm creates the kept companies and researches them, never the removed ones"  AC42  FR-DSC-5
 *   "AC42: a second confirm is idempotent and starts nothing twice"                         AC42  FR-DSC-5
 *   "AC42: a confirmed run cannot be edited any more"                                       AC42
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { expectApiError } from "../support/assertions";
import { announceSkip, appBase, live } from "../support/env";
import { confirmRaw, confirmShortlist, dbCandidates, dbCompanyRows, dbResearchRuns, getDiscovery, m4bSkipReason, readyWorkspace, setRemoved, setRemovedRaw, startRun } from "../support/m4b";
import { createHarness, type Harness } from "../support/supabase";
import type { Workspace } from "../support/m2";
import type { Candidate, DiscoveryState } from "../../lib/contracts/discovery";
import type { IcpVersion } from "../../lib/contracts/icp";

const skip = m4bSkipReason();
announceSkip("AC42", skip);

describe.skipIf(!!skip)("AC42: nothing happens before the confirmation", () => {
  let h: Harness;
  let ws: Workspace & { icp: IcpVersion };
  let state: DiscoveryState;
  let removed: Candidate;
  let broughtBack: Candidate;

  const counts = async () => ({ companies: (await dbCompanyRows(h, ws.org.id)).length, research: (await dbResearchRuns(h, ws.org.id)).length });

  beforeAll(async () => {
    h = createHarness(live!, { appBase });
    ws = await readyWorkspace(h, "ac42");
    state = await startRun(ws.admin);
    expect(state.candidates.length, "the fixtures give at least three companies to work with").toBeGreaterThanOrEqual(3);
    removed = state.candidates[0];
    broughtBack = state.candidates[1];
  }, 300_000);
  afterAll(async () => { await h?.cleanup(); }, 120_000);

  it("AC42: a finished search creates no company and starts no research", async () => {
    expect(await counts()).toEqual({ companies: 0, research: 0 });
    const rows = await dbCandidates(h, ws.org.id, state.run!.id);
    for (const r of rows) {
      expect(r.company_id, `row ${r.rank} has no company`).toBeNull();
      expect(r.research_started, `row ${r.rank} is not researched`).toBe(false);
      expect(r.gate_result, `row ${r.rank} has no gate result yet`).toBeNull();
    }
    expect(state.candidates.every((c) => !c.removed && c.company_id === null && !c.research_started)).toBe(true);
  });

  it("AC42: removing a company changes only that candidate, and it can be brought back", async () => {
    await setRemoved(ws.admin, state.run!.id, removed.id, true);
    await setRemoved(ws.admin, state.run!.id, broughtBack.id, true);
    let s = await getDiscovery(ws.admin);
    expect(s.candidates.filter((c) => c.removed).map((c) => c.id).sort()).toEqual([removed.id, broughtBack.id].sort());
    expect(s.candidates.map((c) => c.rank), "removing does not reorder or renumber").toEqual(state.candidates.map((c) => c.rank));
    expect(s.candidates.filter((c) => !c.removed).length).toBe(state.candidates.length - 2);
    await setRemoved(ws.admin, state.run!.id, broughtBack.id, false);
    s = await getDiscovery(ws.admin);
    expect(s.candidates.find((c) => c.id === broughtBack.id)!.removed).toBe(false);
    expect(s.candidates.find((c) => c.id === removed.id)!.removed).toBe(true);
    expect(await counts(), "removing creates nothing").toEqual({ companies: 0, research: 0 });
    expect((await h.auditEvents(ws.org.id, "DISCOVERY_CANDIDATE_REMOVED")).length, "each removal is audited").toBeGreaterThanOrEqual(2);
  });

  it("AC42: confirm without confirm: true is refused (400) and creates nothing", async () => {
    for (const body of [{}, { confirm: false }, { confirm: "true" }, { confirm: 1 }, { confirm: true, extra: 1 }]) {
      expectApiError(await confirmRaw(ws.admin, state.run!.id, body), 400, "VALIDATION_FAILED");
    }
    expect(await counts()).toEqual({ companies: 0, research: 0 });
    const s = await getDiscovery(ws.admin);
    expect(s.run!.status, "still waiting for the client").toBe("SHORTLISTED");
    expect(s.run!.confirmed_at).toBeNull();
    expect(await h.auditEvents(ws.org.id, "DISCOVERY_CONFIRMED")).toHaveLength(0);
  });

  it("AC42: confirm creates the kept companies and researches them, never the removed ones", async () => {
    const res = await confirmShortlist(ws.admin, state.run!.id);
    expect(res.run.status).toBe("CONFIRMED");
    expect(res.run.confirmed_at).not.toBeNull();
    const kept = state.candidates.filter((c) => c.id !== removed.id);
    const companies = await dbCompanyRows(h, ws.org.id);
    const domains = companies.map((c) => c.domain_normalized);
    expect(domains, "the removed company is never created").not.toContain(removed.domain);
    for (const c of kept) expect(domains, `${c.domain} was kept`).toContain(c.domain);
    expect(companies.length).toBe(kept.length);
    const runs = await dbResearchRuns(h, ws.org.id);
    const removedCompany = companies.find((c) => c.domain_normalized === removed.domain);
    expect(removedCompany).toBeUndefined();
    expect(runs.length, "research started for every created company and nothing else").toBe(kept.length);
    expect(res.research_started).toBe(kept.length);
    const rows = await dbCandidates(h, ws.org.id, state.run!.id);
    const removedRow = rows.find((r) => r.id === removed.id)!;
    expect(removedRow.company_id).toBeNull();
    expect(removedRow.research_started).toBe(false);
    expect(removedRow.removed).toBe(true);
    for (const r of rows.filter((x) => x.id !== removed.id)) {
      expect(r.company_id, `row ${r.rank} has its company`).not.toBeNull();
      expect(r.research_started, `row ${r.rank} was researched`).toBe(true);
    }
    expect(await h.auditEvents(ws.org.id, "DISCOVERY_CONFIRMED")).toHaveLength(1);
  }, 300_000);

  it("AC42: a second confirm is idempotent and starts nothing twice", async () => {
    const before = await counts();
    const first = await confirmShortlist(ws.admin, state.run!.id).catch(() => null);
    const second = await confirmRaw(ws.admin, state.run!.id);
    expect([200, 201], `second confirm (HTTP ${second.status}: ${second.text.slice(0, 200)})`).toContain(second.status);
    expect(await counts(), "no company and no research run is added").toEqual(before);
    if (first) {
      expect(second.json && (second.json as { research_started?: number }).research_started, "it reports the same result").toBe(first.research_started);
      expect((second.json as { results?: unknown }).results).toEqual(first.results);
    }
    const active = (await dbResearchRuns(h, ws.org.id)).filter((r) => r.status === "QUEUED" || r.status === "RESEARCHING");
    expect(new Set(active.map((r) => r.company_id)).size, "at most one active run per company").toBe(active.length);
  });

  it("AC42: a confirmed run cannot be edited any more", async () => {
    const res = await setRemovedRaw(ws.admin, state.run!.id, broughtBack.id, { removed: true });
    expect([400, 409, 422], `removing after confirm (HTTP ${res.status}: ${res.text.slice(0, 200)})`).toContain(res.status);
    const rows = await dbCandidates(h, ws.org.id, state.run!.id);
    expect(rows.find((r) => r.id === broughtBack.id)!.removed).toBe(false);
  });
});
