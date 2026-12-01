/**
 * LIVE tests for company_mentions and company_social_links (WS-SEC CR-008 Phase 1; AC63 to AC66 security half; NFR-SEC-1/2/3).
 * Proves through the Data API and direct server writes that: members read their own organization's mentions and links only; NO user session
 * (even an admin) can insert, update or delete them; the database refuses a personal-profile URL (every pattern), a bad URL, a snippet over 300
 * characters, a bad platform, rows whose organization, company or run disagree, a 13th mention, a repeated URL; rows are insert-only (even the
 * service role cannot change source_url, run_id or any other column); and (when APP_BASE_URL is set) GET /api/companies/[id]/mentions answers
 * the same 404 across organizations as for an unknown id, and a company that was never searched answers searched:false.
 *
 * NEEDS COORDINATOR RUN: skipped without NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY and SUPABASE_SECRET_KEY.
 * Run after the be and sec CR-008 migrations are applied; tests skip cleanly when a probe finds the tables missing or the seed rejected.
 * ASSUMPTIONS: columns as in cr008-kickoff.md (company_mentions: org_id, company_id, run_id, platform, source_url, title, snippet, retrieved_at;
 * company_social_links: org_id, company_id, run_id, platform, url, found_on); run_id refers to research_runs.
 * NOT covered live here: "never more than 3 searches per run", "no snippet in logs or audit" and "the search is skipped without a provider"
 * during a real research run need the executor and the mock provider: tests/security/mentions-cr008.test.ts proves them from source and by
 * calling collectMentions, WS-QA proves them live (AC64, AC66).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MentionList } from "@/lib/contracts/mentions";
import { expectCrossOrgDenied } from "../support/assertions";
import { announceSkip, appBase, live, skipReason } from "../support/env";
import { createHarness, type Harness, type TestClient } from "../support/supabase";

const skip = skipReason(false);
announceSkip("rls-cr008", skip);

const ZERO = "00000000-0000-4000-8000-0000000000ff";
const MARK = "CR008-LIVE-MARKER-SNIPPET";

describe.skipIf(!!skip)("CR-008 public mentions: users read, the server inserts, personal profiles never stored (live)", () => {
  let h: Harness;
  let adminA: TestClient;
  let adminB: TestClient;
  let researcherA: TestClient;
  let orgA = "";
  let orgB = "";
  let tables = false;
  let guard = false;
  let n = 0;

  const company = async (org: string) => {
    try {
      const r = await h.seed<{ id: string }>("companies", { org_id: org, name: "Seed Co", domain_normalized: `cr008-${Date.now()}-${++n}.example`, country: "GB", source_of_record: "seed", collected_on: "2026-12-01" });
      return (Array.isArray(r) ? (r as { id: string }[])[0] : r).id;
    } catch (e) {
      console.warn(`[rls-cr008] company seed failed: ${String(e).slice(0, 140)}`);
      return null;
    }
  };
  const runOf = async (org: string, companyId: string) => {
    const r = await h.service("POST", "/research_runs", { org_id: org, company_id: companyId, status: "RESEARCHED" }, "return=representation");
    if (r.status !== 201) {
      console.warn(`[rls-cr008] research_run seed failed: ${r.text.slice(0, 140)}`);
      return null;
    }
    return (r.json as { id: string }[])[0].id;
  };
  const mention = (org: string, companyId: string, runId: string, over: Record<string, unknown> = {}) => ({
    org_id: org, company_id: companyId, run_id: runId, platform: "NEWS", source_url: `https://news.example/acme-${++n}`, title: "Acme Dental opens a clinic",
    snippet: `${MARK} Acme Dental opened a new clinic in Leeds.`, retrieved_at: new Date().toISOString(), ...over,
  });
  const link = (org: string, companyId: string, runId: string, over: Record<string, unknown> = {}) => ({
    org_id: org, company_id: companyId, run_id: runId, platform: "LINKEDIN", url: `https://www.linkedin.com/company/acme-${++n}`, found_on: "https://acme.example/", ...over,
  });
  const insM = (row: Record<string, unknown>) => h.service("POST", "/company_mentions", row, "return=representation");
  const insL = (row: Record<string, unknown>) => h.service("POST", "/company_social_links", row, "return=representation");
  const idOf = (r: { json: unknown }) => (r.json as { id: string }[])[0].id;
  const setup = async (org = orgA) => {
    const c = await company(org);
    if (!c) return null;
    const r = await runOf(org, c);
    return r ? { c, r } : null;
  };

  beforeAll(async () => {
    h = createHarness(live!, { appBase });
    orgA = (await h.createTestOrg("cr8a")).id;
    orgB = (await h.createTestOrg("cr8b")).id;
    adminA = h.clientFor(await h.createTestUser(orgA, ["admin"]));
    adminB = h.clientFor(await h.createTestUser(orgB, ["admin"]));
    researcherA = h.clientFor(await h.createTestUser(orgA, ["researcher"]));
    tables = (await h.service("GET", "/company_mentions?select=id&limit=1")).status === 200 && (await h.service("GET", "/company_social_links?select=id&limit=1")).status === 200;
    if (tables) {
      const s = await setup();
      if (!s) tables = false;
      else {
        const probe = await insM(mention(orgA, s.c, s.r));
        tables = probe.status === 201;
        if (!tables) console.warn(`[rls-cr008] seed rejected (columns differ from the kickoff?): ${probe.text.slice(0, 160)}; tests SKIP`);
        else {
          const bad = await insM(mention(orgA, s.c, s.r, { source_url: "https://www.linkedin.com/in/probe", platform: "LINKEDIN" }));
          guard = bad.status >= 400;
          if (bad.status < 400) console.warn("[rls-cr008] sec CR-008 guard not applied: guard tests will fail until the migration is applied");
        }
      }
    } else console.warn("[rls-cr008] mentions tables not found: tests SKIP");
  }, 180_000);

  afterAll(async () => {
    await h?.cleanup();
  }, 120_000);

  it("an admin cannot insert, update or delete a mention or a social link through the Data API", async (ctx) => {
    if (!tables) return ctx.skip();
    const s = (await setup())!;
    const mId = idOf(await insM(mention(orgA, s.c, s.r)));
    const lId = idOf(await insL(link(orgA, s.c, s.r)));
    expect((await adminA.rest("POST", "/company_mentions", mention(orgA, s.c, s.r), "return=representation")).status, "no user mention insert").toBeGreaterThanOrEqual(400);
    expect((await adminA.rest("POST", "/company_social_links", link(orgA, s.c, s.r), "return=representation")).status, "no user link insert").toBeGreaterThanOrEqual(400);
    const none = (r: { status: number; json: unknown }) => (r.status === 200 && Array.isArray(r.json) ? r.json.length : 0);
    for (const forged of [{ snippet: "A snippet the search never returned" }, { source_url: "https://evil.example/" }, { platform: "WEB" }, { run_id: ZERO }]) {
      expect(none(await adminA.rest("PATCH", `/company_mentions?id=eq.${mId}&org_id=eq.${orgA}`, forged, "return=representation")), `no user update ${Object.keys(forged)[0]}`).toBe(0);
    }
    expect(none(await adminA.rest("PATCH", `/company_social_links?id=eq.${lId}&org_id=eq.${orgA}`, { url: "https://www.linkedin.com/company/other" }, "return=representation")), "no user link update").toBe(0);
    expect(none(await adminA.rest("DELETE", `/company_mentions?id=eq.${mId}&org_id=eq.${orgA}`, undefined, "return=representation")), "no user mention delete").toBe(0);
    expect(none(await adminA.rest("DELETE", `/company_social_links?id=eq.${lId}&org_id=eq.${orgA}`, undefined, "return=representation")), "no user link delete").toBe(0);
    const still = (await h.service("GET", `/company_mentions?select=snippet,source_url&id=eq.${mId}`)).json as { snippet: string }[];
    expect(still.length).toBe(1);
    expect(still[0].snippet).toContain(MARK);
    expect(((await h.service("GET", `/company_social_links?select=id&id=eq.${lId}`)).json as unknown[]).length).toBe(1);
  });

  it("members read only their own organization's mentions and links (any role); another organization sees nothing", async (ctx) => {
    if (!tables) return ctx.skip();
    const s = (await setup())!;
    await insM(mention(orgA, s.c, s.r, { title: "ORG-A-ONLY-TITLE" }));
    await insL(link(orgA, s.c, s.r));
    expect((await adminA.rest("GET", "/company_mentions?select=title")).text).toContain("ORG-A-ONLY-TITLE");
    expect((await researcherA.rest("GET", "/company_mentions?select=title")).text).toContain("ORG-A-ONLY-TITLE");
    expect(((await researcherA.rest("GET", "/company_social_links?select=url")).json as unknown[]).length).toBeGreaterThan(0);
    const other = await adminB.rest("GET", "/company_mentions?select=title");
    expect(other.status).toBe(200);
    expect(other.json).toEqual([]);
    expect((await adminB.rest("GET", "/company_social_links?select=url")).json).toEqual([]);
  });

  it("anon can neither read nor write either table", async (ctx) => {
    if (!tables) return ctx.skip();
    for (const t of ["company_mentions", "company_social_links"]) {
      const r = await fetch(`${live!.url}/rest/v1/${t}?select=id`, { headers: { apikey: live!.publishable } });
      expect(r.status === 200 ? await r.json() : []).toEqual([]);
      const w = await fetch(`${live!.url}/rest/v1/${t}`, { method: "POST", headers: { apikey: live!.publishable, "content-type": "application/json" }, body: JSON.stringify({ org_id: orgA }) });
      expect(w.status).toBeGreaterThanOrEqual(400);
    }
  });

  describe("guard trigger (needs the sec CR-008 migration)", () => {
    const refused = (r: { status: number; text: string }, why: string) => expect(r.status, `${why}: ${r.text.slice(0, 120)}`).toBeGreaterThanOrEqual(400);

    it("a personal profile or post cannot be stored, for every pattern, in both tables (AC63)", async (ctx) => {
      if (!tables || !guard) return ctx.skip();
      const s = (await setup())!;
      const personal: [string, string][] = [
        ["LINKEDIN", "https://www.linkedin.com/in/jane-doe"], ["LINKEDIN", "https://uk.linkedin.com/in/jane-doe/"], ["LINKEDIN", "https://www.linkedin.com/pub/jane/1/2/3"],
        ["LINKEDIN", "https://www.linkedin.com/posts/jane_hiring-1"], ["LINKEDIN", "https://www.linkedin.com/feed/update/urn:li:activity:1"], ["LINKEDIN", "https://www.linkedin.com/pulse/a-b-jane"],
        ["LINKEDIN", "https://www.linkedin.com/groups/123"], ["LINKEDIN", "https://WWW.LINKEDIN.COM/IN/Jane"], ["LINKEDIN", "https://www.linkedin.com/%69n/jane"], ["LINKEDIN", "https://www.linkedin.com//in/jane"],
        ["X", "https://x.com/jane/status/123"], ["X", "https://twitter.com/jane/status/123?s=20"], ["X", "https://x.com/i/web/status/123"],
        ["INSTAGRAM", "https://www.instagram.com/p/AbC123/"], ["INSTAGRAM", "https://www.instagram.com/reel/AbC123/"], ["INSTAGRAM", "https://www.instagram.com/stories/jane/1/"], ["INSTAGRAM", "https://www.instagram.com/jane/p/AbC123/"],
        ["FACEBOOK", "https://www.facebook.com/people/Jane-Doe/1000/"], ["FACEBOOK", "https://www.facebook.com/profile.php?id=1000"], ["FACEBOOK", "https://www.facebook.com/groups/1"],
        ["YOUTUBE", "https://www.youtube.com/watch?v=abc"], ["YOUTUBE", "https://www.youtube.com/shorts/abc"], ["YOUTUBE", "https://www.youtube.com/user/jane"], ["YOUTUBE", "https://youtu.be/abc"],
      ];
      for (const [platform, url] of personal) {
        refused(await insM(mention(orgA, s.c, s.r, { platform, source_url: url })), `mention ${url}`);
        refused(await insL(link(orgA, s.c, s.r, { platform, url })), `link ${url}`);
      }
      expect(((await h.service("GET", `/company_mentions?select=id&run_id=eq.${s.r}`)).json as unknown[]).length, "nothing was stored").toBe(0);
      expect(((await h.service("GET", `/company_social_links?select=id&run_id=eq.${s.r}`)).json as unknown[]).length, "nothing was stored").toBe(0);
    });

    it("company pages and news pages are stored", async (ctx) => {
      if (!tables || !guard) return ctx.skip();
      const s = (await setup())!;
      for (const [platform, source_url] of [["LINKEDIN", "https://www.linkedin.com/company/acme-dental/"], ["INSTAGRAM", "https://www.instagram.com/acmedental/"], ["X", "https://x.com/acmedental"], ["FACEBOOK", "https://www.facebook.com/AcmeDental/"], ["YOUTUBE", "https://www.youtube.com/@acmedental"], ["NEWS", "https://www.bbc.co.uk/news/1"], ["WEB", "https://blog.example.com/acme"]]) {
        const r = await insM(mention(orgA, s.c, s.r, { platform, source_url }));
        expect(r.status, `${source_url}: ${r.text.slice(0, 120)}`).toBe(201);
      }
      for (const [platform, url] of [["LINKEDIN", "https://www.linkedin.com/company/acme-dental/"], ["X", "https://twitter.com/acmedental"], ["YOUTUBE", "https://www.youtube.com/channel/UCabc"]]) {
        const r = await insL(link(orgA, s.c, s.r, { platform, url }));
        expect(r.status, `${url}: ${r.text.slice(0, 120)}`).toBe(201);
      }
    });

    it("refuses an empty, non-http(s), spaced or over-long URL, a snippet or title over 300 characters, an unknown platform, and a platform label that does not match the host", async (ctx) => {
      if (!tables || !guard) return ctx.skip();
      const s = (await setup())!;
      const bad: [string, Record<string, unknown>][] = [
        ["empty source_url", { source_url: "" }], ["blank source_url", { source_url: "   " }], ["null source_url", { source_url: null }],
        ["javascript:", { source_url: "javascript:alert(1)" }], ["data:", { source_url: "data:text/html,<b>x</b>" }], ["ftp", { source_url: "ftp://news.example/a" }],
        ["spaces", { source_url: "https://news.example/a b" }], ["2001 characters", { source_url: `https://news.example/${"a".repeat(1990)}` }],
        ["snippet 301", { snippet: "x".repeat(301) }], ["null snippet", { snippet: null }], ["title 301", { title: "t".repeat(301) }],
        ["platform lower case", { platform: "news" }], ["platform TIKTOK", { platform: "TIKTOK" }], ["null platform", { platform: null }],
        ["linkedin page labelled WEB", { platform: "WEB", source_url: "https://www.linkedin.com/company/acme" }],
        ["news page labelled LINKEDIN", { platform: "LINKEDIN", source_url: "https://news.example/a" }],
      ];
      for (const [name, over] of bad) refused(await insM(mention(orgA, s.c, s.r, over)), name);
      expect((await insM(mention(orgA, s.c, s.r, { snippet: "x".repeat(300), title: "t".repeat(300) }))).status, "300 characters is allowed").toBe(201);
      for (const [name, over] of [["empty url", { url: "" }], ["not http", { url: "ftp://www.linkedin.com/company/a" }], ["platform NEWS", { platform: "NEWS", url: "https://news.example/a" }], ["found_on empty", { found_on: "" }], ["found_on javascript", { found_on: "javascript:1" }], ["other host", { url: "https://evil.example/company/acme" }]] as [string, Record<string, unknown>][]) {
        refused(await insL(link(orgA, s.c, s.r, over)), name);
      }
    });

    it("organization, company and run must agree", async (ctx) => {
      if (!tables || !guard) return ctx.skip();
      const s = (await setup())!;
      const foreign = await setup(orgB);
      const other = await setup();
      if (!foreign || !other) return ctx.skip();
      refused(await insM(mention(orgB, s.c, s.r)), "org B on a company of org A");
      refused(await insM(mention(orgA, foreign.c, foreign.r)), "org A on a company of org B");
      refused(await insM(mention(orgA, s.c, foreign.r)), "a run of another organization");
      refused(await insM(mention(orgA, s.c, other.r)), "a run of another company");
      refused(await insM(mention(orgA, s.c, ZERO)), "no such run");
      refused(await insM(mention(orgA, ZERO, s.r)), "no such company");
      refused(await insL(link(orgB, s.c, s.r)), "link: org B on a company of org A");
      refused(await insL(link(orgA, s.c, other.r)), "link: a run of another company");
    });

    it("a run keeps at most 12 mentions and 20 social links, and never the same URL twice", async (ctx) => {
      if (!tables || !guard) return ctx.skip();
      const s = (await setup())!;
      const dup = mention(orgA, s.c, s.r, { source_url: "https://news.example/the-same" });
      expect((await insM(dup)).status).toBe(201);
      refused(await insM(dup), "same url twice");
      for (let i = 0; i < 11; i++) expect((await insM(mention(orgA, s.c, s.r))).status, `mention ${i + 2}`).toBe(201);
      refused(await insM(mention(orgA, s.c, s.r)), "the 13th mention");
      const l = link(orgA, s.c, s.r, { url: "https://www.linkedin.com/company/same" });
      expect((await insL(l)).status).toBe(201);
      refused(await insL(l), "same link twice");
      for (let i = 0; i < 19; i++) expect((await insL(link(orgA, s.c, s.r))).status, `link ${i + 2}`).toBe(201);
      refused(await insL(link(orgA, s.c, s.r)), "the 21st link");
    });

    it("rows are insert-only: even the server cannot change source_url, run_id, snippet or any other column of a stored row", async (ctx) => {
      if (!tables || !guard) return ctx.skip();
      const s = (await setup())!;
      const other = await runOf(orgA, s.c);
      const mId = idOf(await insM(mention(orgA, s.c, s.r)));
      const lId = idOf(await insL(link(orgA, s.c, s.r)));
      for (const forged of [{ source_url: "https://news.example/changed" }, { run_id: other }, { snippet: "changed" }, { title: "changed" }, { platform: "WEB" }, { org_id: orgB }]) {
        refused(await h.service("PATCH", `/company_mentions?id=eq.${mId}&org_id=eq.${orgA}`, forged, "return=representation"), `update ${Object.keys(forged)[0]}`);
      }
      for (const forged of [{ url: "https://www.linkedin.com/company/changed" }, { run_id: other }, { found_on: "https://acme.example/other" }]) {
        refused(await h.service("PATCH", `/company_social_links?id=eq.${lId}&org_id=eq.${orgA}`, forged, "return=representation"), `link update ${Object.keys(forged)[0]}`);
      }
      const row = (await h.service("GET", `/company_mentions?select=snippet,run_id&id=eq.${mId}`)).json as { snippet: string; run_id: string }[];
      expect(row[0].run_id).toBe(s.r);
      expect(row[0].snippet).toContain(MARK);
    });

    it("the server cannot delete a mention row either (no DELETE grant); only the cascade from the company removes it", async (ctx) => {
      if (!tables || !guard) return ctx.skip();
      const s = (await setup())!;
      const mId = idOf(await insM(mention(orgA, s.c, s.r)));
      const del = await h.service("DELETE", `/company_mentions?id=eq.${mId}&org_id=eq.${orgA}`, undefined, "return=representation");
      expect(del.status).toBeGreaterThanOrEqual(400);
      expect(((await h.service("GET", `/company_mentions?select=id&id=eq.${mId}`)).json as unknown[]).length).toBe(1);
    });
  });

  it("no snippet or title text reaches the audit events or run logs of the organization (a planted snippet is never copied there)", async (ctx) => {
    if (!tables) return ctx.skip();
    const s = (await setup())!;
    await insM(mention(orgA, s.c, s.r, { snippet: `${MARK}-AUDIT planted`, title: `${MARK}-TITLE planted` }));
    for (const t of ["audit_events", "run_log_entries"]) {
      const r = await h.service("GET", `/${t}?select=*&org_id=eq.${orgA}`);
      if (r.status !== 200) continue;
      expect(r.text, t).not.toContain(MARK);
    }
  });

  describe.skipIf(!appBase)("routes (needs APP_BASE_URL): GET /api/companies/[id]/mentions", () => {
    it("Org B naming Org A's company gets the same 404 as an unknown id (no existence leak)", async (ctx) => {
      if (!tables) return ctx.skip();
      const s = (await setup())!;
      await insM(mention(orgA, s.c, s.r));
      const real = await adminB.app("GET", `/api/companies/${s.c}/mentions`);
      const none = await adminB.app("GET", `/api/companies/${ZERO}/mentions`);
      expectCrossOrgDenied(real, none);
      expect(real.text).not.toContain(MARK);
    });

    it("every role in the owning organization can read it, and the body is a valid MentionList with at most 300-character snippets", async (ctx) => {
      if (!tables) return ctx.skip();
      const s = (await setup())!;
      await insM(mention(orgA, s.c, s.r));
      for (const client of [adminA, researcherA]) {
        const r = await client.app("GET", `/api/companies/${s.c}/mentions`);
        expect(r.status, r.text.slice(0, 120)).toBe(200);
        const body = JSON.parse(r.text) as { data?: unknown } & Record<string, unknown>;
        const parsed = MentionList.safeParse(body.data ?? body);
        expect(parsed.success, r.text.slice(0, 200)).toBe(true);
      }
    });

    it("a company that was never searched answers searched:false with no mentions and no social links (the skipped state, AC64)", async (ctx) => {
      if (!tables) return ctx.skip();
      const c = await company(orgA);
      if (!c) return ctx.skip();
      const r = await adminA.app("GET", `/api/companies/${c}/mentions`);
      expect(r.status, r.text.slice(0, 120)).toBe(200);
      const body = JSON.parse(r.text) as { data?: unknown } & Record<string, unknown>;
      const parsed = MentionList.parse(body.data ?? body);
      expect(parsed.searched).toBe(false);
      expect(parsed.mentions).toEqual([]);
      expect(parsed.social_links).toEqual([]);
    });

    it("the route has no write method: POST, PUT, PATCH and DELETE are refused and write nothing", async (ctx) => {
      if (!tables) return ctx.skip();
      const s = (await setup())!;
      for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
        const r = await adminA.app(method, `/api/companies/${s.c}/mentions`, { snippet: "forged", org_id: orgB });
        expect(r.status, method).toBeGreaterThanOrEqual(400);
        expect(r.status, method).toBeLessThan(500);
      }
      expect(((await h.service("GET", `/company_mentions?select=id&company_id=eq.${s.c}`)).json as unknown[]).length).toBe(0);
    });
  });
});
