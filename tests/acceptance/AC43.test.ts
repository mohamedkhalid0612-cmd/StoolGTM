/**
 * AC43: After confirm the gates apply: a suppressed company, an existing client and a duplicate are stopped (with their gate_result) and not
 * researched; accepted ones get `source_of_record = discovery: <url>` and research starts (CR-006, FR-DSC-5, D-16). Plan: T-M4b-A43.
 *
 * Live, route level, mock search provider, RUN_DISPATCHER=inprocess. Skipped until M4B_READY=1. The suites do not depend on which domains the
 * fixtures use: after the search they read the shortlist, put its first company on the suppression list, its second on the existing-client list and
 * add its third to the workspace by hand (a duplicate), then confirm. Lists do not make the run stale.
 *
 * Test name -> requirement / test ID
 *   "AC43: suppressed, existing-client and duplicate companies are stopped with their gate_result"   AC43  FR-DSC-5
 *   "AC43: stopped companies are not researched and are not created as active companies"             AC43  D-16
 *   "AC43: accepted companies carry discovery: <url> as source of record and are researched"        AC43  decision 11
 *   "AC43: the response counts match what the database holds"                                       AC43
 *   "AC43: the audit records the confirmation with counts and via discovery, no page text"          AC43  decision 13
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { announceSkip, appBase, live } from "../support/env";
import { addManualCompany, uploadList, type Workspace } from "../support/m2";
import { auditLeaks, confirmShortlist, dbCandidates, dbCompanyRows, dbResearchRuns, m4bSkipReason, readyWorkspace, startRun } from "../support/m4b";
import { createHarness, type Harness } from "../support/supabase";
import { discoverySourceOfRecord, type Candidate, type ConfirmShortlistResponse, type DiscoveryState } from "../../lib/contracts/discovery";
import type { IcpVersion } from "../../lib/contracts/icp";

const skip = m4bSkipReason();
announceSkip("AC43", skip);

describe.skipIf(!!skip)("AC43: the gates apply to discovered companies", () => {
  let h: Harness;
  let ws: Workspace & { icp: IcpVersion };
  let state: DiscoveryState;
  let suppressed: Candidate;
  let client: Candidate;
  let duplicate: Candidate;
  let accepted: Candidate[];
  let res: ConfirmShortlistResponse;
  let existingId: string;

  beforeAll(async () => {
    h = createHarness(live!, { appBase });
    ws = await readyWorkspace(h, "ac43");
    state = await startRun(ws.admin);
    expect(state.candidates.length, "the fixtures give at least four companies").toBeGreaterThanOrEqual(4);
    [suppressed, client, duplicate] = state.candidates;
    accepted = state.candidates.slice(3);
    await uploadList(ws.admin, "suppression", [suppressed.domain], { reason: "opted out 2026-09-01" });
    await uploadList(ws.admin, "clients", [client.domain]);
    const added = await addManualCompany(ws.admin, { company_name: duplicate.name, domain: duplicate.domain, country: duplicate.country ?? "GB" });
    expect(added.result.result, "the duplicate is already in the workspace").toBe("ACCEPTED");
    existingId = added.result.company_id!;
    res = await confirmShortlist(ws.admin, state.run!.id);
  }, 300_000);
  afterAll(async () => { await h?.cleanup(); }, 120_000);

  it("AC43: suppressed, existing-client and duplicate companies are stopped with their gate_result", async () => {
    const rows = await dbCandidates(h, ws.org.id, state.run!.id);
    const of = (c: Candidate) => rows.find((r) => r.id === c.id)!;
    expect(of(suppressed).gate_result).toBe("SUPPRESSED");
    expect(of(client).gate_result).toBe("BLOCKED_EXISTING_CLIENT");
    expect(of(duplicate).gate_result).toBe("DUPLICATE");
    for (const c of accepted) expect(of(c).gate_result, `${c.domain} passes every gate`).toBe("ACCEPTED");
    const shown = res.candidates;
    expect(shown.find((c) => c.id === suppressed.id)!.gate_result).toBe("SUPPRESSED");
    expect(res.results.SUPPRESSED).toBe(1);
    expect(res.results.BLOCKED_EXISTING_CLIENT).toBe(1);
    expect(res.results.DUPLICATE).toBe(1);
    expect(res.results.ACCEPTED).toBe(accepted.length);
  });

  it("AC43: stopped companies are not researched and are not created as active companies", async () => {
    const rows = await dbCandidates(h, ws.org.id, state.run!.id);
    for (const c of [suppressed, client, duplicate]) expect(rows.find((r) => r.id === c.id)!.research_started, `${c.domain} is not researched`).toBe(false);
    const runs = await dbResearchRuns(h, ws.org.id);
    const companies = await dbCompanyRows(h, ws.org.id);
    for (const c of [suppressed, client]) {
      const created = companies.find((x) => x.domain_normalized === c.domain);
      if (created) expect(runs.some((r) => r.company_id === created.id), `${c.domain} has no research run`).toBe(false);
    }
    expect(runs.some((r) => r.company_id === existingId), "the duplicate's existing company is not researched because of discovery").toBe(false);
    expect(companies.filter((x) => x.domain_normalized === duplicate.domain), "no second company for the duplicate").toHaveLength(1);
  });

  it("AC43: accepted companies carry discovery: <url> as source of record and are researched", async () => {
    const companies = await dbCompanyRows(h, ws.org.id);
    const runs = await dbResearchRuns(h, ws.org.id);
    expect(accepted.length).toBeGreaterThan(0);
    for (const c of accepted) {
      const row = companies.find((x) => x.domain_normalized === c.domain);
      expect(row, `${c.domain} was created`).toBeDefined();
      expect(row!.source_of_record, `${c.domain} records where it was found`).toBe(discoverySourceOfRecord(c.source_url));
      expect(row!.source_of_record.startsWith("discovery: ")).toBe(true);
      expect(runs.some((r) => r.company_id === row!.id), `${c.domain} has a research run`).toBe(true);
    }
    const rows = await dbCandidates(h, ws.org.id, state.run!.id);
    for (const c of accepted) {
      const r = rows.find((x) => x.id === c.id)!;
      expect(r.company_id).not.toBeNull();
      expect(r.research_started).toBe(true);
    }
  });

  it("AC43: the response counts match what the database holds", async () => {
    expect(res.run.status).toBe("CONFIRMED");
    expect(res.research_started).toBe(accepted.length);
    const total = Object.values(res.results).reduce((a, b) => a + b, 0);
    expect(total, "every company that was not removed has a result").toBe(state.candidates.length);
    expect((await dbResearchRuns(h, ws.org.id)).length, "one research run per accepted company, none for the duplicate's older company").toBe(accepted.length);
  });

  it("AC43: the audit records the confirmation with counts and via discovery, no page text", async () => {
    const events = await h.auditEvents(ws.org.id, "DISCOVERY_CONFIRMED");
    expect(events).toHaveLength(1);
    expect(JSON.stringify(events[0].details)).toMatch(/discovery/);
    expect(auditLeaks(events[0].details, state.candidates)).toEqual([]);
  });
});
