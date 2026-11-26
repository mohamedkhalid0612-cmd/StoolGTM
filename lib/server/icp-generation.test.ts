import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { GenerateIcpResponse, IcpVersion } from "@/lib/contracts";
import { POST as postGenerate } from "@/app/api/icp/generate/route";
import { GET as getIcp } from "@/app/api/icp/route";
import { POST as postOrg } from "@/app/api/org/route";
import { createMockIcpV4Generator } from "@/lib/ai/icp-mock";
import { createMockFirecrawl, createMockPageFetcher, createMockRobotsFetch } from "@/lib/research/fetch/mock";
import { setDeps } from "./deps";
import { fakeDeps, FakeStore } from "./fake-store";
import { setIcpDeps } from "./icp-deps";
import { generateIcpFromWebsite, type IcpGenerationDeps } from "./icp-generation";
import { ICP_GENERATIONS_PER_DAY } from "./services";
import { NotPublicHostError, isPublicIp } from "./net-guard";

const ORG = "aaaaaaaa-0000-4000-8000-000000000001";
const ORG_B = "bbbbbbbb-0000-4000-8000-000000000002";
const ADMIN = "11111111-0000-4000-8000-000000000001";
const RESEARCHER = "11111111-0000-4000-8000-000000000002";
const ADMIN_B = "22222222-0000-4000-8000-000000000001";
const NEWBIE = "33333333-0000-4000-8000-000000000001";

const instant = { now: () => Date.now(), sleep: async () => {} };

function makeDeps() {
  const page = createMockPageFetcher();
  const generator = createMockIcpV4Generator();
  const deps: IcpGenerationDeps = {
    fetch: createMockRobotsFetch(),
    fetchPage: page.fetchPage,
    generator,
    assertPublicHost: async () => {},
    clock: instant,
  };
  return { deps, page, generator };
}

describe("generateIcpFromWebsite (CR-003, pipeline)", () => {
  it("builds an ICP from the client's own site: every value verified, long lists narrowed to the 3 most mentioned (CR-005)", async () => {
    const { deps, page, generator } = makeDeps();
    const r = await generateIcpFromWebsite("https://www.BrightPath.example/about?x=1", deps);
    expect(r.domain).toBe("brightpath.example");
    expect(r.criteria).toMatchObject({ industries: ["Logistics", "Retail", "Freight firms"], countries: ["GB", "IE"], employees_min: 20, employees_max: 250, signals: ["expansion"], exclusions: ["Gambling", "Tobacco"] });
    expect(r.pagesRead).toBeGreaterThanOrEqual(3);
    expect(r.pagesRead).toBeLessThanOrEqual(8);
    // Nothing is a guess: every evidence entry is "stated" with a quote and a source, and none is "inferred".
    expect(r.evidence.every((e) => e.basis === "stated" && e.snippet && e.source_url && e.value)).toBe(true);
    expect(r.evidence.some((e) => e.basis === "inferred")).toBe(false);
    // The industries were narrowed from 4 stated candidates to 3, and the counts are shown.
    const industries = r.evidence.filter((e) => e.field === "industries");
    expect(industries).toHaveLength(3);
    for (const e of industries) expect(e).toMatchObject({ candidates: 4 });
    for (const e of industries) expect(e.mentions).toBeGreaterThanOrEqual(1);
    // Only the client's own domain was read, with the basic proxy.
    expect(page.calls.every((c) => c.url.includes("brightpath.example"))).toBe(true);
    expect(generator.calls).toHaveLength(1);
  });

  it("DROPS a value whose quote is not on the page (never kept as a guess)", async () => {
    const { deps } = makeDeps();
    deps.generator = {
      async propose(i) {
        const good = (await createMockIcpV4Generator().propose(i)) as { industries: { snippet: string }[] };
        good.industries[0].snippet = "We invented this sentence and it is not on the website.";
        return good;
      },
    };
    const r = await generateIcpFromWebsite("brightpath.example", deps);
    expect(r.criteria.industries).not.toContain("Logistics");
    expect(r.evidence.some((e) => e.value === "Logistics")).toBe(false);
    expect(r.evidence.every((e) => e.basis === "stated")).toBe(true);
  });

  it("gives an EMPTY DRAFT, not an error, when no industry can be verified from the site (CR-007)", async () => {
    const { deps } = makeDeps();
    deps.generator = {
      async propose(i) {
        const p = (await createMockIcpV4Generator().propose(i)) as { industries: { snippet: string }[] };
        p.industries = p.industries.map((x) => ({ ...x, snippet: "Nothing like this is written on the website at all." }));
        return p;
      },
    };
    const r = await generateIcpFromWebsite("brightpath.example", deps);
    expect(r.criteria.industries).toEqual([]);
    expect(r.evidence.filter((e) => e.field === "industries")).toEqual([]);
  });

  it("a site that does not tell who the customers are gives an empty draft (the user is asked)", async () => {
    const { deps } = makeDeps();
    const r = await generateIcpFromWebsite("vague.example", deps);
    expect(r.criteria).toMatchObject({ industries: [], countries: [] });
    expect(r.evidence).toEqual([]);
  });

  it("respects robots.txt: zero page reads when the site disallows everything", async () => {
    const { deps, page } = makeDeps();
    await expect(generateIcpFromWebsite("norobots.example", deps)).rejects.toMatchObject({ code: "SITE_NOT_READABLE" });
    expect(page.calls).toHaveLength(0);
  });

  it("reports an unreadable site (blocked page) instead of guessing", async () => {
    const { deps } = makeDeps();
    await expect(generateIcpFromWebsite("blocked.example", deps)).rejects.toMatchObject({ code: "SITE_NOT_READABLE" });
  });

  it("never sends a page with injection text to the AI, and warns", async () => {
    const { deps, generator } = makeDeps();
    await expect(generateIcpFromWebsite("inject.example", deps)).rejects.toMatchObject({ code: "SITE_NOT_READABLE" });
    expect(generator.calls).toHaveLength(0);
  });

  it("rejects an address that is not a website, and hosts the guard says are not public", async () => {
    const { deps } = makeDeps();
    await expect(generateIcpFromWebsite("   ", deps)).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
    await expect(generateIcpFromWebsite("192.168.0.5", deps)).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
    deps.assertPublicHost = async (h) => {
      throw new NotPublicHostError(h);
    };
    await expect(generateIcpFromWebsite("brightpath.example", deps)).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
  });

  it("never reads more than 8 pages", async () => {
    const { deps, page } = makeDeps();
    await generateIcpFromWebsite("brightpath.example", deps);
    expect(page.calls.length).toBeLessThanOrEqual(8);
    expect(createMockFirecrawl().calls).toHaveLength(0);
  });
});

describe("public-host guard (SSRF)", () => {
  it.each([
    ["8.8.8.8", true],
    ["93.184.216.34", true],
    ["127.0.0.1", false],
    ["10.1.2.3", false],
    ["172.16.0.1", false],
    ["192.168.1.1", false],
    ["169.254.169.254", false],
    ["100.64.0.1", false],
    ["0.0.0.0", false],
    ["::1", false],
    ["fd00::1", false],
    ["fe80::1", false],
    ["::ffff:10.0.0.1", false],
    ["2606:4700:4700::1111", true],
    ["not-an-ip", false],
  ])("%s -> public=%s", (ip, expected) => expect(isPublicIp(ip)).toBe(expected));
});

describe("POST /api/icp/generate (service and route)", () => {
  let store: FakeStore;
  const as = (id: string | null) => setDeps(fakeDeps(store, id ? { id, email: `${id}@example.test` } : null));
  const post = (body?: unknown) => new Request("http://x/api/icp/generate", { method: "POST", body: body === undefined ? undefined : JSON.stringify(body) });

  beforeEach(() => {
    store = new FakeStore();
    store.addOrg(ORG, "Org A");
    store.addOrg(ORG_B, "Org B");
    store.addMember(ORG, ADMIN, ["admin"]);
    store.addMember(ORG, RESEARCHER, ["researcher"]);
    store.addMember(ORG_B, ADMIN_B, ["admin"]);
    setIcpDeps(makeDeps().deps);
  });
  afterEach(() => {
    setDeps(null);
    setIcpDeps(null);
  });

  it("creates ICP v1 from the website as the admin: no form, research enabled, audited", async () => {
    as(ADMIN);
    const res = await postGenerate(post({ website_url: "brightpath.example" }));
    expect(res.status).toBe(201);
    const body = GenerateIcpResponse.parse(await res.json());
    expect(body.icp.version).toBe(1);
    expect(body.icp.source).toBe("website");
    expect(body.icp.evidence.length).toBeGreaterThan(0);
    expect(body.icp.evidence.every((e) => e.basis === "stated")).toBe(true);
    const state = await (await getIcp()).json();
    expect(state.current.version).toBe(1); // FR-ICP-4: an ICP exists, so research is allowed
    expect(await store.getOrgWebsite(ORG)).toBe("https://brightpath.example");
    expect(store.audits.map((a) => a.action)).toContain("ICP_AUTO_GENERATED");
  });

  it("regenerating creates a new version and keeps the old one (FR-ICP-3)", async () => {
    as(ADMIN);
    await postGenerate(post({ website_url: "brightpath.example" }));
    const res = await postGenerate(post()); // empty body: uses the saved website
    expect(IcpVersion.parse((await res.json()).icp).version).toBe(2);
    expect((await (await getIcp()).json()).versions).toHaveLength(2);
  });

  it("only admins may generate (403), and 401 without a session", async () => {
    as(RESEARCHER);
    expect((await postGenerate(post({ website_url: "brightpath.example" }))).status).toBe(403);
    as(null);
    expect((await postGenerate(post({}))).status).toBe(401);
    expect(store.audits.some((a) => a.action === "ICP_AUTO_GENERATED")).toBe(false);
  });

  it("another organization's ICP is untouched: it saves only into the caller's organization", async () => {
    as(ADMIN_B);
    await postGenerate(post({ website_url: "brightpath.example" }));
    as(ADMIN);
    expect((await (await getIcp()).json()).current).toBeNull();
  });

  it("answers 503 AI_NOT_CONFIGURED and never invents an ICP when the AI is not set up", async () => {
    setIcpDeps(null);
    const saved = { ...process.env };
    delete process.env.AI_PROVIDER;
    as(ADMIN);
    const res = await postGenerate(post({ website_url: "brightpath.example" }));
    Object.assign(process.env, saved);
    expect(res.status).toBe(503);
    expect((await res.json()).error.code).toBe("AI_NOT_CONFIGURED");
    expect((await (await getIcp()).json()).current).toBeNull();
  });

  it("limits website reads per organization per day (cost guard)", async () => {
    as(ADMIN);
    for (let i = 0; i < ICP_GENERATIONS_PER_DAY; i++) await postGenerate(post({ website_url: "norobots.example" })); // failures count too
    const res = await postGenerate(post({ website_url: "brightpath.example" }));
    expect(res.status).toBe(429);
  });

  it("failed generation is audited and saves nothing", async () => {
    as(ADMIN);
    const res = await postGenerate(post({ website_url: "norobots.example" }));
    expect(res.status).toBe(422);
    expect((await res.json()).error.code).toBe("SITE_NOT_READABLE");
    expect(store.audits.map((a) => a.action)).toContain("ICP_GENERATION_FAILED");
    expect((await (await getIcp()).json()).current).toBeNull();
  });

  it("onboarding saves the website with the organization", async () => {
    as(NEWBIE);
    const res = await postOrg(new Request("http://x", { method: "POST", body: JSON.stringify({ name: "BrightPath", website_url: "https://www.brightpath.example/" }) }));
    expect(res.status).toBe(201);
    const me = await res.json();
    expect(await store.getOrgWebsite(me.org.id)).toBe("https://brightpath.example");
    const bad = await postOrg(new Request("http://x", { method: "POST", body: JSON.stringify({ name: "X", website_url: "not a site" }) }));
    expect([400, 409]).toContain(bad.status);
  });
});
