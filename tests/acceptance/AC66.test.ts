/**
 * AC66: Isolation and cost: another organization gets 404 on GET /api/companies/[id]/mentions; users cannot write the tables; at most 3 searches per
 * run, and a re-run costs again (CR-008 Phase 1, kickoff decisions 7, 8, NFR-SEC-2). Plan: T-CR8-A66.
 *
 * Live, route level, mock providers. Skipped until CR008_READY=1. The "nothing found" company uses FIXTURE.emptyName (the mock answers every search with
 * nothing, so the optional third search runs; override CR008_EMPTY_NAME).
 *
 * Test name -> requirement / test ID
 *   "AC66: another organization gets the same 404 as for a made-up id, and sees none of the text"   AC66  NFR-SEC-2
 *   "AC66: no session is 401 and every role may read"                                                 AC66  decision 7
 *   "AC66: users cannot write either table (Data API) and the route has no write method"               AC66  decision 7
 *   "AC66: a run makes at most 3 searches, and a nothing-found run makes all 3"                       AC66  decision 3, 8
 *   "AC66: a re-run costs again and the list shows the latest run"                                    AC66  decision 8
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { expectCrossOrgDenied } from "../support/assertions";
import { announceSkip, appBase, live } from "../support/env";
import {
  FIXTURE, cr008SkipReason, dbMentions, dbSocialLinks, getMentions, getMentionsRaw, mentionAudit, mentionRowCounts, readCounts, researchWithMentions, researchWorkspace, type Researched,
} from "../support/cr008";
import { NO_SUCH_ID, addUser, type Workspace } from "../support/m2";
import { pollUntilEnded, startAndGetRunId } from "../support/m3";
import { createHarness, type Harness } from "../support/supabase";
import { MENTION_SEARCHES_PER_COMPANY } from "../../lib/contracts/mentions";

const skip = cr008SkipReason();
announceSkip("AC66", skip);

describe.skipIf(!!skip)("AC66: isolation and cost", () => {
  let h: Harness;
  let a: Workspace;
  let b: Workspace;
  let r: Researched;

  beforeAll(async () => {
    h = createHarness(live!, { appBase });
    a = await researchWorkspace(h, "ac66a");
    b = await researchWorkspace(h, "ac66b");
    r = await researchWithMentions(a.admin);
  }, 300_000);
  afterAll(async () => { await h?.cleanup(); }, 120_000);

  it("AC66: another organization gets the same 404 as for a made-up id, and sees none of the text", async () => {
    const res = await getMentionsRaw(b.admin, r.companyId);
    expectCrossOrgDenied(res, await getMentionsRaw(b.admin, NO_SUCH_ID));
    for (const m of r.list.mentions) expect(res.text.includes(m.snippet.slice(0, 30)), "none of A's text is in B's answer").toBe(false);
    // the Data API too: B's session reads none of A's rows
    for (const t of ["company_mentions", "company_social_links"]) {
      const rest = await b.admin.rest("GET", `/${t}?select=id&company_id=eq.${r.companyId}`);
      expect(rest.status === 200 ? rest.json : [], `${t}: B sees no row of A`).toEqual([]);
    }
  });

  it("AC66: no session is 401 and every role may read", async () => {
    const anon = h.clientFor(a.admin.user, { accessToken: null });
    expect((await getMentionsRaw(anon, r.companyId)).status).toBe(401);
    for (const roles of [["researcher"], ["reviewer"], ["admin", "reviewer"]] as const) {
      const u = await addUser(h, a.org, [...roles]);
      const list = await getMentions(u, r.companyId);
      expect(list.run_id, `${roles.join("+")} sees the same run`).toBe(r.list.run_id);
      expect(list.mentions.length).toBe(r.list.mentions.length);
    }
  });

  it("AC66: users cannot write either table (Data API) and the route has no write method", async () => {
    const before = await mentionRowCounts(h, a.org.id, r.companyId);
    const user = await addUser(h, a.org, ["researcher"]);
    for (const c of [user, a.admin]) {
      const forged = { org_id: a.org.id, company_id: r.companyId, run_id: r.run.id, platform: "NEWS", source_url: "https://news.example/forged", title: "Forged", snippet: "Forged mention" };
      const ins = await c.rest("POST", "/company_mentions", forged, "return=minimal");
      expect(ins.status, `insert into company_mentions as a user (HTTP ${ins.status})`).toBeGreaterThanOrEqual(400);
      const insL = await c.rest("POST", "/company_social_links", { org_id: a.org.id, company_id: r.companyId, run_id: r.run.id, platform: "X", url: "https://x.com/forged", found_on: `https://${FIXTURE.domain}/` }, "return=minimal");
      expect(insL.status, `insert into company_social_links as a user (HTTP ${insL.status})`).toBeGreaterThanOrEqual(400);
      for (const t of ["company_mentions", "company_social_links"]) {
        await c.rest("PATCH", `/${t}?company_id=eq.${r.companyId}`, { title: "Changed", url: "https://x.com/changed" }, "return=minimal");
        await c.rest("DELETE", `/${t}?company_id=eq.${r.companyId}`, undefined, "return=minimal");
      }
    }
    expect(await mentionRowCounts(h, a.org.id, r.companyId), "nothing was added or deleted").toEqual(before);
    expect((await dbMentions(h, a.org.id, r.companyId)).some((m) => m.title === "Changed" || m.title === "Forged")).toBe(false);
    expect((await dbSocialLinks(h, a.org.id, r.companyId)).some((l) => l.url.includes("changed") || l.url.includes("forged"))).toBe(false);
    for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
      const res = await a.admin.app(method, `/api/companies/${r.companyId}/mentions`, { snippet: "x" });
      expect(res.status, `${method} on the mentions route is refused (HTTP ${res.status})`).toBeGreaterThanOrEqual(400);
    }
    expect(await mentionRowCounts(h, a.org.id, r.companyId), "the route changed nothing").toEqual(before);
  });

  it("AC66: a run makes at most 3 searches, and a nothing-found run makes all 3", async () => {
    const first = readCounts((await mentionAudit(h, a.org.id))[0]?.details);
    expect(first, "the audit carries counts").toBeTruthy();
    expect(first!.searches).toBeGreaterThanOrEqual(1);
    expect(first!.searches).toBeLessThanOrEqual(MENTION_SEARCHES_PER_COMPANY);
    const empty = await researchWithMentions(b.admin, { name: FIXTURE.emptyName });
    expect(empty.list.mentions, "the mock found nothing").toEqual([]);
    const counts = readCounts((await mentionAudit(h, b.org.id))[0]?.details);
    expect(counts, "nothing found still audits the counts").toBeTruthy();
    expect(counts!.searches, "(a) and (b) found nothing, so the optional third ran, and no fourth").toBe(MENTION_SEARCHES_PER_COMPANY);
  }, 300_000);

  it("AC66: a re-run costs again and the list shows the latest run", async () => {
    const run2 = await pollUntilEnded(a.admin, await startAndGetRunId(a.admin, r.companyId));
    expect(run2.id).not.toBe(r.run.id);
    const list = await getMentions(a.admin, r.companyId);
    expect(list.run_id, "the latest finished run is shown").toBe(run2.id);
    const events = await mentionAudit(h, a.org.id);
    expect(events.length, "one MENTIONS_SAVED per run").toBe(2);
    for (const e of events) expect(readCounts(e.details)!.searches).toBeLessThanOrEqual(MENTION_SEARCHES_PER_COMPANY);
  }, 300_000);
});
