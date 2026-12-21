/**
 * CR-008 Phase 1 (WS-BE): public mentions. AC61 to AC66, API half. Offline: fake store, the REAL executor on the fixture sites, the local stand-in
 * for WS-AI's `collectMentions` (mentions-seam.ts override), a counting fake search. No provider, no network.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { MAX_MENTIONS_PER_COMPANY, MentionList, RunDetail, type MentionPlatform } from "@/lib/contracts";
import { GET as getMentionsRoute } from "@/app/api/companies/[id]/mentions/route";
import { POST as postStart } from "@/app/api/companies/[id]/research/route";
import { GET as getRun } from "@/app/api/runs/[id]/route";
import { isPersonalProfileUrl, prepareMentions } from "@/lib/domain/mentions";
import { createMockPageFetcher, createMockRobotsFetch } from "@/lib/research/fetch/mock";
import type { DiscoverySearch } from "@/lib/research/discovery/provider";
import { setDeps } from "./deps";
import { setExecuteRun, setRunDeps, type ExecuteRunDeps } from "./execute-run";
import { fakeDeps, FakeStore } from "./fake-store";
import { collectMentionsStandIn, setMentionsOverride, type CollectMentions } from "./mentions-seam";
import { withMentions } from "./mentions-step";
import { createDevDispatcher, setRunDispatcher, type DevDispatcher } from "./run-dispatch";
import { createRunStorePort } from "./run-store";

const ORG = "aaaaaaaa-0000-4000-8000-000000000001";
const ORG_B = "bbbbbbbb-0000-4000-8000-000000000002";
const ADMIN = "11111111-0000-4000-8000-000000000001";
const RESEARCHER = "11111111-0000-4000-8000-000000000002";
const ADMIN_B = "22222222-0000-4000-8000-000000000001";
const UNKNOWN = "99999999-0000-4000-8000-000000000009";
const instant = { now: () => Date.now(), sleep: async () => {} };
const X8 = { industries: ["Logistics"], countries: ["GB"], employees_min: 20, employees_max: 500, signals: [] as never[], exclusions: [] as string[], freshness_months: 12 };
const SECRET = "SECRET-SNIPPET-TEXT-9f3";

let store: FakeStore;
let dispatcher: DevDispatcher;
let n = 0;
let providerCalls = 0;
let collectCalls = 0;
let deps: ExecuteRunDeps;
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
const as = (id: string | null) => setDeps(fakeDeps(store, id ? { id, email: `${id}@example.test` } : null));
const audits = (a: string) => store.audits.filter((x) => x.action === a);

const countingSearch: DiscoverySearch = {
  search: async () => {
    providerCalls += 1;
    return [];
  },
};

function addCompany(orgId = ORG, domain = "northwind.example"): string {
  n += 1;
  const id = `cccccccc-0000-4000-8000-${String(n).padStart(12, "0")}`;
  store.companies.push({ org_id: orgId, id, name: `Northwind ${n}`, domain, company_number: null, country: "GB", employees: 120, status: "IMPORTED" as never, hold_reason: null, possible_duplicate_of: null, created_at: new Date().toISOString(), source_of_record: "test", collected_on: "2026-11-01", notes: null });
  return id;
}

async function research(company: string) {
  const started = await postStart(new Request("http://x", { method: "POST" }), ctx(company));
  expect(started.status).toBe(202);
  const { id } = (await started.json()) as { id: string };
  await dispatcher.idle();
  return RunDetail.parse(await (await getRun(new Request("http://x"), ctx(id))).json());
}
const getList = async (company: string) => MentionList.parse(await (await getMentionsRoute(new Request("http://x"), ctx(company))).json());

const mention = (i: number, over: Record<string, unknown> = {}) => ({ platform: "NEWS" as MentionPlatform, source_url: `https://news.example/story-${i}`, title: `Story ${i}`, snippet: `Northwind in the news ${i}`, ...over });
const link = (platform: string, url: string) => ({ platform, url, found_on: "https://northwind.example/contact" });
const emptyCounts = { searches: 0, raw: 0, personal_removed: 0, not_about_company: 0, duplicates: 0, kept: 0, social_links: 0 };

function useCollect(fn: CollectMentions, search: DiscoverySearch | null = countingSearch) {
  setMentionsOverride({
    search,
    collect: async (...args) => {
      collectCalls += 1;
      return fn(...args);
    },
  });
}

beforeEach(() => {
  n = 0;
  providerCalls = 0;
  collectCalls = 0;
  store = new FakeStore();
  store.addOrg(ORG, "Org A");
  store.addOrg(ORG_B, "Org B");
  store.addMember(ORG, ADMIN, ["admin"]);
  store.addMember(ORG, RESEARCHER, ["researcher"]);
  store.addMember(ORG_B, ADMIN_B, ["admin"]);
  store.icps.push({ org_id: ORG, id: store.id("0c0c0c0c"), version: 1, criteria: X8, source: "manual", evidence: [], created_by: null, created_at: new Date().toISOString() });
  deps = { fetchPage: createMockPageFetcher().fetchPage, fetchRobots: createMockRobotsFetch(), clock: instant };
  setRunDeps(deps);
  dispatcher = createDevDispatcher(store, { deps: () => deps });
  setRunDispatcher(dispatcher);
  as(ADMIN);
});
afterEach(() => {
  setDeps(null);
  setRunDispatcher(null);
  setExecuteRun(null);
  setRunDeps(null);
  setMentionsOverride(null);
});

describe("AC61, AC62: saving and the API", () => {
  it("saves links and mentions with the run, shows them to every role, and the run log and audit hold counts only", async () => {
    let pagesSeen = 0;
    useCollect(async (company, pages, search) => {
      await search.search({ text: "a" } as never);
      await search.search({ text: "b" } as never);
      pagesSeen = pages.length;
      expect(company.domain).toBe("northwind.example");
      expect(pages.every((p) => typeof p.url === "string")).toBe(true);
      return {
        social_links: [link("LINKEDIN", "https://www.linkedin.com/company/northwind"), link("X", "https://x.com/northwind")],
        mentions: [mention(1, { platform: "LINKEDIN", source_url: "https://www.linkedin.com/company/northwind", snippet: SECRET }), mention(2), mention(3, { source_url: "https://news.example/story-2" })],
        counts: { searches: 2, raw: 9, personal_removed: 3, not_about_company: 2, duplicates: 1, kept: 2, social_links: 2 },
      };
    });
    const company = addCompany();
    const run = await research(company);
    expect(run.status).toBe("RESEARCHED");
    expect(pagesSeen).toBeGreaterThan(0);

    for (const who of [ADMIN, RESEARCHER]) {
      as(who);
      const list = await getList(company);
      expect(list.searched).toBe(true);
      expect(list.run_id).toBe(run.id);
      expect(list.message).toBeNull();
      expect(list.social_links.map((l) => l.platform)).toEqual(["LINKEDIN", "X"]);
      expect(list.social_links[0]!.found_on).toBe("https://northwind.example/contact");
      expect(list.mentions).toHaveLength(2); // the duplicate URL is stored once
      expect(list.mentions[0]!.platform).toBe("LINKEDIN");
      expect(list.mentions.every((m) => m.snippet.length <= 300)).toBe(true);
    }

    // AC66/AC64: counts only in the log and the audit.
    const log = JSON.stringify(run.log);
    const audit = JSON.stringify(audits("MENTIONS_SAVED"));
    expect(audits("MENTIONS_SAVED")).toHaveLength(1);
    for (const text of [log, audit]) {
      expect(text).not.toContain(SECRET);
      expect(text).not.toContain("news.example");
      expect(text).not.toContain("linkedin.com");
    }
    expect(audits("MENTIONS_SAVED")[0]!.details).toMatchObject({ company_id: company, searches: 2, kept: 2, social_links: 2, personal_removed: 3, not_about_company: 2 });
    const line = store.runLog.find((l) => l.event === "mentions");
    expect(line?.details).toMatchObject({ outcome: "ok", code: "SEARCHED", count: 2, social_links: 2 });
    expect(line?.url).toBeNull();
  });

  it("stores a snippet cut to 300 characters and never stores a personal profile, a post or a non-http URL (second line of defence)", async () => {
    useCollect(async () => ({
      social_links: [link("LINKEDIN", "https://www.linkedin.com/in/someone"), link("X", "javascript:alert(1)"), link("FACEBOOK", "https://facebook.com/northwind")],
      mentions: [
        mention(1, { snippet: "x".repeat(900) }),
        mention(2, { platform: "LINKEDIN", source_url: "https://www.linkedin.com/in/jane-doe" }),
        mention(3, { platform: "X", source_url: "https://x.com/jane/status/123" }),
        mention(4, { platform: "INSTAGRAM", source_url: "https://instagram.com/p/abc/" }),
        mention(5, { source_url: "ftp://news.example/a" }),
        mention(6, { snippet: "   " }),
      ],
      counts: emptyCounts,
    }));
    const company = addCompany();
    await research(company);
    const list = await getList(company);
    expect(list.mentions.map((m) => m.source_url)).toEqual(["https://news.example/story-1"]);
    expect(list.mentions[0]!.snippet).toHaveLength(300);
    expect(list.social_links.map((l) => l.url)).toEqual(["https://facebook.com/northwind"]);
    expect(audits("MENTIONS_SAVED")[0]!.details).toMatchObject({ personal_removed: 3 }); // two mentions and one link are not counted twice: links are dropped silently
  });

  it("mentions never touch scoring or labels: the run, the company status and the findings are the same with and without them", async () => {
    useCollect(async () => ({ social_links: [], mentions: [mention(1)], counts: emptyCounts }));
    const a = addCompany();
    const withMentions = await research(a);
    setMentionsOverride({ collect: collectMentionsStandIn, search: null });
    const b = addCompany();
    const without = await research(b);
    expect(withMentions.status).toBe(without.status);
    expect(withMentions.message).toBe(without.message);
    expect(store.findings.filter((f) => f.company_id === a)).toEqual([]);
  });
});

describe("AC66: caps", () => {
  it("lets at most 3 searches reach the provider, whatever the logic asks, and caps the lists", async () => {
    useCollect(async (_c, _p, search) => {
      const results = await Promise.allSettled([1, 2, 3, 4, 5].map((i) => search.search({ text: `q${i}` } as never)));
      expect(results.filter((r) => r.status === "rejected")).toHaveLength(2);
      return {
        social_links: Array.from({ length: 40 }, (_, i) => link("LINKEDIN", `https://www.linkedin.com/company/n${i}`)),
        mentions: Array.from({ length: 40 }, (_, i) => mention(i)),
        counts: { ...emptyCounts, searches: 5 },
      };
    });
    const company = addCompany();
    await research(company);
    expect(providerCalls).toBe(3);
    const list = await getList(company);
    expect(list.mentions).toHaveLength(MAX_MENTIONS_PER_COMPANY);
    expect(list.social_links).toHaveLength(20);
    expect(audits("MENTIONS_SAVED")[0]!.details).toMatchObject({ searches: 3 });
  });

  it("a second research run costs its own searches (3 more) and its rows replace the old ones in the view", async () => {
    useCollect(async (_c, _p, search) => {
      for (let i = 0; i < 3; i += 1) await search.search({ text: "q" } as never);
      return { social_links: [], mentions: [mention(collectCalls)], counts: emptyCounts };
    });
    const company = addCompany();
    await research(company);
    await research(company);
    expect(providerCalls).toBe(6);
    const list = await getList(company);
    expect(list.mentions).toHaveLength(1);
    expect(list.mentions[0]!.source_url).toBe("https://news.example/story-2");
  });
});

describe("AC64: failure isolation, no provider, cancelled run", () => {
  it.each([
    ["the logic throws", async () => { throw new Error(SECRET); }],
    ["the answer has a bad shape", async () => ({ social_links: "no", mentions: 5 })],
    ["the provider fails", async (_c: unknown, _p: unknown, s: DiscoverySearch) => { await s.search({ text: "q" } as never); return null; }],
  ])("%s: the run still finishes with its website findings and a warning", async (_name, fn) => {
    useCollect(fn as CollectMentions, { search: async () => { throw new Error(SECRET); } } as DiscoverySearch);
    const company = addCompany();
    const run = await research(company);
    expect(run.status).toBe("RESEARCHED");
    expect(run.pages_fetched).toBeGreaterThan(0);
    expect(run.message).toContain("Public search did not finish");
    expect(run.message.length).toBeLessThanOrEqual(300);
    const list = await getList(company);
    // the company's own social links need no search: they are kept when the public search fails or is not set up (owner report 2026-12-20)
    expect(list).toMatchObject({ searched: false, message: "Public search did not finish", social_links: expect.arrayContaining([expect.objectContaining({ platform: "LINKEDIN" })]), mentions: [] });
    expect(JSON.stringify(run.log)).not.toContain(SECRET);
    expect(JSON.stringify(store.audits)).not.toContain(SECRET);
    expect(audits("MENTIONS_SAVED")).toHaveLength(1);
  });

  it("a timeout is a failure of this step only", async () => {
    useCollect(() => new Promise(() => {}));
    const port = createRunStorePort(store, ORG);
    const company = addCompany();
    const inserted = await store.insertRun(ORG, company, "queued");
    if (!inserted.ok) throw new Error("run");
    const wired = withMentions(port, deps, { timeoutMs: 20 });
    expect(await wired.store.claimRun(inserted.run.id)).not.toBeNull();
    await wired.store.finishRun(inserted.run.id, { status: "RESEARCHED", pagesFetched: 1, companyStatus: "RESEARCHED", message: "Read 1 page.", partial: false });
    const run = await store.getRun(ORG, inserted.run.id);
    expect(run?.status).toBe("RESEARCHED");
    expect(run?.message).toBe("Read 1 page. Public search did not finish.");
  });

  it("no provider set up: the step is skipped with a plain message, the logic and the provider are not called", async () => {
    useCollect(async () => ({ social_links: [], mentions: [mention(1)], counts: emptyCounts }), null);
    const company = addCompany();
    const run = await research(company);
    expect(run.status).toBe("RESEARCHED");
    expect(run.message).not.toContain("Public search");
    expect(collectCalls).toBe(0);
    expect(providerCalls).toBe(0);
    expect(await getList(company)).toMatchObject({ searched: false, message: "Public search is not set up yet", social_links: expect.arrayContaining([expect.objectContaining({ platform: "LINKEDIN" })]), mentions: [] });
    expect(audits("MENTIONS_SAVED")).toHaveLength(1);
  });

  it("a cancelled run skips the step", async () => {
    useCollect(async () => ({ social_links: [], mentions: [mention(1)], counts: emptyCounts }));
    const company = addCompany();
    let first = true;
    deps = {
      ...deps,
      fetchPage: async (url) => {
        const res = await createMockPageFetcher().fetchPage(url);
        if (first) {
          first = false;
          await store.requestRunCancel(ORG, store.runs[0]!.id);
        }
        return res;
      },
    };
    setRunDeps(deps);
    dispatcher = createDevDispatcher(store, { deps: () => deps });
    setRunDispatcher(dispatcher);
    const run = await research(company);
    expect(run.status).toBe("CANCELLED");
    expect(collectCalls).toBe(0);
    expect(providerCalls).toBe(0);
    expect(store.mentionRows).toHaveLength(0);
  });

  it("a cancel that arrives right before the end skips the step and says so in the log", async () => {
    useCollect(async () => ({ social_links: [], mentions: [mention(1)], counts: emptyCounts }));
    const port = createRunStorePort(store, ORG);
    const company = addCompany();
    const inserted = await store.insertRun(ORG, company, "queued");
    if (!inserted.ok) throw new Error("run");
    const wired = withMentions(port, deps);
    await wired.store.claimRun(inserted.run.id);
    await store.requestRunCancel(ORG, inserted.run.id);
    await wired.store.finishRun(inserted.run.id, { status: "RESEARCHED", pagesFetched: 1, companyStatus: "RESEARCHED", message: "Read 1 page.", partial: false });
    expect(collectCalls).toBe(0);
    expect(store.runLog.find((l) => l.event === "mentions")?.details).toMatchObject({ code: "CANCELLED" });
  });
});

describe("AC66: isolation", () => {
  it("another organization's company is 404 and audited; an unknown or malformed id is 404; a company without a finished run is empty", async () => {
    useCollect(async () => ({ social_links: [link("X", "https://x.com/northwind")], mentions: [mention(1)], counts: emptyCounts }));
    const other = addCompany(ORG_B);
    store.runs.push({ org_id: ORG_B, id: store.id("0b1b1b1b"), company_id: other, status: "RESEARCHED", message: "", pages_fetched: 1, attempts: 1, cancel_requested: false, partial: false, started_at: null, ended_at: null, created_at: new Date().toISOString() });
    const res = await getMentionsRoute(new Request("http://x"), ctx(other));
    expect(res.status).toBe(404);
    expect(audits("CROSS_ORG_ACCESS_DENIED")).toHaveLength(1);
    expect((await getMentionsRoute(new Request("http://x"), ctx(UNKNOWN))).status).toBe(404);
    expect((await getMentionsRoute(new Request("http://x"), ctx("nope"))).status).toBe(404);
    as(null);
    expect((await getMentionsRoute(new Request("http://x"), ctx(other))).status).toBe(401);
    as(ADMIN);
    expect(await getList(addCompany())).toEqual({ run_id: null, searched: false, social_links: [], mentions: [], message: null });
  });

  it("the store refuses to save rows for a run of another organization or company, and reads never cross organizations", async () => {
    const mine = addCompany();
    const theirs = addCompany(ORG_B);
    const run = await store.insertRun(ORG_B, theirs, "queued");
    if (!run.ok) throw new Error("run");
    const data = prepareMentions({ social_links: [], mentions: [mention(1)] as never, counts: emptyCounts }, 1, new Date().toISOString());
    await expect(store.replaceMentions(ORG, mine, run.run.id, data)).rejects.toThrow();
    await expect(store.replaceMentions(ORG, theirs, run.run.id, data)).rejects.toThrow();
    await store.replaceMentions(ORG_B, theirs, run.run.id, data);
    expect(await store.loadMentions(ORG, theirs)).toMatchObject({ runId: null, mentions: [] });
  });

  it("the port saves only while the run is working, and the audit event carries counts and ids only", async () => {
    const port = createRunStorePort(store, ORG);
    const company = addCompany();
    const run = await store.insertRun(ORG, company, "queued");
    if (!run.ok) throw new Error("run");
    const data = prepareMentions({ social_links: [], mentions: [mention(1, { snippet: SECRET })] as never, counts: emptyCounts }, 1, new Date().toISOString());
    await port.saveMentions(run.run.id, data); // still QUEUED: ignored
    expect(store.mentionRows).toHaveLength(0);
    await port.claimRun(run.run.id);
    await port.saveMentions(run.run.id, data);
    expect(store.mentionRows).toHaveLength(1);
    expect(JSON.stringify(store.audits)).not.toContain(SECRET);
    expect(JSON.stringify(store.audits)).not.toContain("news.example");
    await expect(createRunStorePort(store, ORG_B).saveMentions(run.run.id, data)).rejects.toThrow();
  });
});

describe("pure helpers", () => {
  it("isPersonalProfileUrl matches the patterns of kickoff decision 4 and keeps company pages", () => {
    const personal = [
      "https://www.linkedin.com/in/jane", "https://in.linkedin.com/pub/jane/1/2/3", "https://linkedin.com/posts/jane_abc", "https://linkedin.com/feed/update/x", "https://linkedin.com/pulse/title", "https://linkedin.com/groups/123",
      "https://x.com/jane/status/9", "https://twitter.com/jane/status/9", "https://instagram.com/p/abc/", "https://instagram.com/reel/abc/", "https://instagram.com/stories/jane/1", "https://instagram.com/tv/abc",
      "https://facebook.com/people/Jane/1", "https://facebook.com/profile.php?id=1", "https://facebook.com/groups/1", "https://youtube.com/watch?v=1", "https://youtube.com/shorts/1", "https://youtube.com/user/jane", "not a url",
    ];
    for (const u of personal) expect(isPersonalProfileUrl(u), u).toBe(true);
    const company = ["https://www.linkedin.com/company/northwind", "https://linkedin.com/school/uni", "https://instagram.com/northwind/", "https://x.com/northwind", "https://facebook.com/northwind", "https://youtube.com/@northwind", "https://youtube.com/channel/UC1", "https://news.example/story"];
    for (const u of company) expect(isPersonalProfileUrl(u), u).toBe(false);
  });
});
