/**
 * CR-012 decision 15 (AC67, decision-15 part): the four additions to existing GET routes return the right values to the right roles
 * (website reads for admins only), nothing from another organisation, and `requireUser()` runs before any `Date.now()`.
 * Offline: fake store, mock site, test-kit offers AI. No network, no Supabase.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CompanyList, IcpState, OffersState, OFFER_GENERATIONS_PER_DAY, type IcpProfile } from "@/lib/contracts";
import { GET as getCompanies } from "@/app/api/companies/route";
import { DELETE as releaseHoldRoute, POST as holdRoute } from "@/app/api/companies/[id]/hold/route";
import { POST as postIcpGenerate } from "@/app/api/icp/generate/route";
import { GET as getIcpRoute, POST as postIcp } from "@/app/api/icp/route";
import { POST as postImport } from "@/app/api/imports/route";
import { POST as postOffersGenerate } from "@/app/api/offers/generate/route";
import { GET as getOffersRoute } from "@/app/api/offers/route";
import { createMockIcpV4Generator } from "@/lib/ai/icp-mock";
import { createMockPageFetcher, createMockRobotsFetch } from "@/lib/research/fetch/mock";
import { holdActor, OFFER_DRAFT_ACTION, WEBSITE_READ_ACTION } from "./cr012-fields";
import { setDeps } from "./deps";
import { fakeDeps, FakeStore } from "./fake-store";
import { createHeldListMethods } from "./held-list-store";
import { setIcpDeps } from "./icp-deps";
import { setOffersAi, type OffersAi } from "./offers-ai";
import { standInCheckOffer, standInMockGenerate, standInVerify } from "./offers-testkit";
import { ICP_GENERATIONS_PER_DAY } from "./services";

const ORG = "aaaaaaaa-0000-4000-8000-000000000001";
const ORG_B = "bbbbbbbb-0000-4000-8000-000000000002";
const ADMIN = "11111111-0000-4000-8000-000000000001";
const ADMIN2 = "11111111-0000-4000-8000-000000000004";
const RESEARCHER = "11111111-0000-4000-8000-000000000002";
const REVIEWER = "11111111-0000-4000-8000-000000000003";
const ADMIN_B = "22222222-0000-4000-8000-000000000001";
const EMAIL: Record<string, string> = {
  [ADMIN]: "asha@acme.example",
  [ADMIN2]: "ben@acme.example",
  [RESEARCHER]: "chris@acme.example",
  [REVIEWER]: "dana@acme.example",
  [ADMIN_B]: "erin@other.example",
};
const DAY_MS = 24 * 60 * 60 * 1000;
const instant = { now: () => Date.now(), sleep: async () => {} };

let store: FakeStore;
const as = (id: string | null) => setDeps(fakeDeps(store, id ? { id, email: EMAIL[id] ?? "" } : null));
const post = (url: string, body?: unknown) => new Request(`http://x${url}`, { method: "POST", body: body === undefined ? undefined : JSON.stringify(body) });
const get = (url: string) => new Request(`http://x${url}`, { method: "GET" });
const idCtx = (id: string) => ({ params: Promise.resolve({ id }) });
const raw = async (res: Response) => {
  expect(res.status).toBe(200);
  return (await res.json()) as Record<string, unknown>;
};
const icpState = async () => IcpState.parse(await raw(await getIcpRoute()));
const offersState = async () => OffersState.parse(await raw(await getOffersRoute()));
const heldList = async () => CompanyList.parse(await raw(await getCompanies(get("/api/companies?status=ON_HOLD"))));

const criteria = { industries: ["Dental clinics"], countries: ["GB"], signals: [], exclusions: [], freshness_months: 12 };

beforeEach(() => {
  store = new FakeStore();
  store.addOrg(ORG, "Org A");
  store.addOrg(ORG_B, "Org B");
  for (const [id, roles] of [[ADMIN, ["admin"]], [ADMIN2, ["admin"]], [RESEARCHER, ["researcher"]], [REVIEWER, ["reviewer"]]] as const) store.addMember(ORG, id, [...roles], "active", EMAIL[id]);
  store.addMember(ORG_B, ADMIN_B, ["admin"], "active", EMAIL[ADMIN_B]);
  as(ADMIN);
});
afterEach(() => {
  vi.restoreAllMocks();
  setDeps(null);
  setIcpDeps(null);
  setOffersAi(null);
});

// ---------------------------------------------------------------- GET /api/icp: who saved each version (ICP choice H1)

describe("GET /api/icp: the saver's email on every version, for every role (ICP choice H1)", () => {
  it("admin, researcher and reviewer all see who saved each version, on current, draft and the history", async () => {
    as(ADMIN);
    expect((await postIcp(post("/api/icp", { criteria }))).status).toBe(201);
    as(ADMIN2);
    expect((await postIcp(post("/api/icp", { criteria: { ...criteria, industries: ["Vets"] } }))).status).toBe(201);
    // A newer incomplete version (CR-007 draft), saved by the first admin.
    const draft = await store.insertIcpVersion(ORG, 3, { ...criteria, countries: [] }, ADMIN, { source: "manual", evidence: [], complete: false });
    expect(draft.ok).toBe(true);

    for (const viewer of [ADMIN, ADMIN2, RESEARCHER, REVIEWER]) {
      as(viewer);
      const s = await icpState();
      expect(s.versions.map((v) => [v.version, v.created_by, v.created_by_email])).toEqual([
        [3, ADMIN, EMAIL[ADMIN]],
        [2, ADMIN2, EMAIL[ADMIN2]],
        [1, ADMIN, EMAIL[ADMIN]],
      ]);
      expect(s.current).toMatchObject({ version: 2, created_by_email: EMAIL[ADMIN2] });
      expect(s.draft).toMatchObject({ version: 3, created_by_email: EMAIL[ADMIN] });
    }
  });

  it("is null when no saver is recorded or the account is gone; an organisation without an ICP looks the same as before", async () => {
    as(RESEARCHER);
    expect(await icpState()).toEqual({ current: null, draft: null, versions: [] });
    const emails = vi.spyOn(store, "emailsFor");
    await icpState();
    expect(emails).not.toHaveBeenCalled(); // no versions: nobody is looked up

    store.icps.push({ org_id: ORG, id: store.id("0c0c0c0c"), version: 1, criteria, source: "manual", evidence: [], created_by: null, created_at: "2026-12-01T10:00:00.000Z" });
    store.icps.push({ org_id: ORG, id: store.id("0c0c0c0c"), version: 2, criteria, source: "manual", evidence: [], created_by: "99999999-0000-4000-8000-000000000009", created_at: "2026-12-02T10:00:00.000Z" });
    const s = await icpState();
    expect(s.versions.map((v) => [v.version, v.created_by_email])).toEqual([
      [2, null],
      [1, null],
    ]);
    expect(emails).toHaveBeenLastCalledWith(["99999999-0000-4000-8000-000000000009"]); // a missing saver is not looked up
  });

  it("nothing from another organisation: only this organisation's savers are looked up and shown", async () => {
    as(ADMIN);
    await postIcp(post("/api/icp", { criteria }));
    as(ADMIN_B);
    await postIcp(post("/api/icp", { criteria: { ...criteria, industries: ["Freight"] } }));
    await postIcp(post("/api/icp", { criteria: { ...criteria, industries: ["Freight", "Retail"] } }));

    const emails = vi.spyOn(store, "emailsFor");
    for (const viewer of [ADMIN, RESEARCHER, REVIEWER]) {
      as(viewer);
      const res = await getIcpRoute();
      const text = await res.text();
      const s = IcpState.parse(JSON.parse(text));
      expect(s.versions.map((v) => [v.version, v.created_by_email])).toEqual([[1, EMAIL[ADMIN]]]);
      expect(text).not.toContain(EMAIL[ADMIN_B]);
      expect(text).not.toContain(ADMIN_B);
      expect(text).not.toContain("Freight");
    }
    for (const call of emails.mock.calls) expect(call[0]).toEqual([ADMIN]);

    as(ADMIN_B);
    const b = await icpState();
    expect(b.versions.map((v) => [v.version, v.created_by_email])).toEqual([
      [2, EMAIL[ADMIN_B]],
      [1, EMAIL[ADMIN_B]],
    ]);
  });
});

// ---------------------------------------------------------------- GET /api/icp: website reads (admins only)

describe("GET /api/icp: website reads used in the last 24 hours, admins only", () => {
  const wireMock = () => setIcpDeps({ fetch: createMockRobotsFetch(), fetchPage: createMockPageFetcher().fetchPage, generator: createMockIcpV4Generator(), assertPublicHost: async () => {}, clock: instant });
  const read = () => postIcpGenerate(post("/api/icp/generate", { website_url: "norobots.example" })); // a site that refuses robots: the read fails, and still counts

  it("admins see the count and the limit; researchers and reviewers do not get the field at all", async () => {
    as(ADMIN);
    expect((await icpState()).website_reads).toEqual({ used: 0, limit: ICP_GENERATIONS_PER_DAY });
    for (const viewer of [RESEARCHER, REVIEWER]) {
      as(viewer);
      const body = await raw(await getIcpRoute());
      expect("website_reads" in body).toBe(false);
    }
  });

  it("counts every read the cost guard counts, failures included, and stops at the limit with the guard", async () => {
    wireMock();
    as(ADMIN);
    for (let i = 1; i <= ICP_GENERATIONS_PER_DAY; i++) {
      expect((await read()).status).toBe(422);
      expect((await icpState()).website_reads).toEqual({ used: i, limit: ICP_GENERATIONS_PER_DAY });
    }
    expect((await read()).status).toBe(429); // the guard refuses now, and a refused attempt writes nothing
    as(ADMIN2);
    expect((await icpState()).website_reads).toEqual({ used: ICP_GENERATIONS_PER_DAY, limit: ICP_GENERATIONS_PER_DAY });
  });

  it("uses the guard's own count: same organisation, same audit action, the same rolling 24 hours", async () => {
    wireMock();
    as(ADMIN);
    const count = vi.spyOn(store, "countAuditEvents");
    await read();
    const guard = count.mock.calls[0]!;
    count.mockClear();
    const before = Date.now();
    await icpState();
    const after = Date.now();
    expect(count).toHaveBeenCalledTimes(1);
    const [orgId, action, since] = count.mock.calls[0]!;
    expect([orgId, action]).toEqual([guard[0], guard[1]]);
    expect([orgId, action]).toEqual([ORG, WEBSITE_READ_ACTION]);
    expect(Date.parse(since)).toBeGreaterThanOrEqual(before - DAY_MS);
    expect(Date.parse(since)).toBeLessThanOrEqual(after - DAY_MS);
    expect(Date.parse(since) - Date.parse(guard[2])).toBeLessThan(60_000); // the guard's window, a moment earlier
  });

  it("nothing from another organisation: another organisation's reads are not counted", async () => {
    wireMock();
    as(ADMIN_B);
    await read();
    await read();
    await store.audit({ orgId: ORG_B, actor: ADMIN_B, action: WEBSITE_READ_ACTION });
    as(ADMIN);
    expect((await icpState()).website_reads).toEqual({ used: 0, limit: ICP_GENERATIONS_PER_DAY });
    await read();
    expect((await icpState()).website_reads).toEqual({ used: 1, limit: ICP_GENERATIONS_PER_DAY });
    as(ADMIN_B);
    expect((await icpState()).website_reads).toEqual({ used: 3, limit: ICP_GENERATIONS_PER_DAY });
  });
});

// ---------------------------------------------------------------- GET /api/offers: offer drafts used (Offers choice D1)

describe("GET /api/offers: offer drafts used in the last 24 hours (Offers choice D1)", () => {
  const item = (text: string) => ({ text, label: "FROM_YOU" as const });
  const profile: IcpProfile = {
    offering: [item("Bookkeeping for small clinics")],
    customer_type: { value: "B2B", label: "FROM_YOU" },
    pain_points: [item("Late month-end accounts")],
    desired_outcomes: [item("Accounts ready by the 5th")],
    buying_triggers: [],
    decision_roles: [],
    objections: [],
    purchasing: [item("From 300 per month")],
  };
  const offerCriteria = { ...criteria, niche: "Dental clinics", employees_min: 10, employees_max: 200 };
  const ai: OffersAi = {
    async generate(input) {
      return { offers: standInMockGenerate(input).offers, warnings: [] };
    },
    verify: standInVerify,
    check: (offer, icp) => standInCheckOffer(offer, icp),
  };
  const draft = () => postOffersGenerate(post("/api/offers/generate"));

  beforeEach(async () => {
    for (const org of [ORG, ORG_B]) {
      const r = await store.insertIcpVersion(org, 1, offerCriteria, org === ORG ? ADMIN : ADMIN_B, { source: "manual", evidence: [], profile, complete: true });
      expect(r.ok).toBe(true);
    }
    setOffersAi(ai);
  });

  it("every role that reads the offers sees the count and the limit", async () => {
    as(ADMIN);
    expect((await draft()).status).toBe(201);
    for (const viewer of [ADMIN, RESEARCHER, REVIEWER]) {
      as(viewer);
      expect((await offersState()).drafts).toEqual({ used: 1, limit: OFFER_GENERATIONS_PER_DAY });
    }
  });

  it("counts every draft the cost guard counts and stops at the limit with the guard", async () => {
    as(ADMIN);
    expect((await offersState()).drafts).toEqual({ used: 0, limit: OFFER_GENERATIONS_PER_DAY });
    for (let i = 1; i <= OFFER_GENERATIONS_PER_DAY; i++) {
      expect((await draft()).status).toBe(201);
      expect((await offersState()).drafts?.used).toBe(i);
    }
    expect((await draft()).status).toBe(429); // a refused attempt writes nothing
    as(REVIEWER);
    expect((await offersState()).drafts).toEqual({ used: OFFER_GENERATIONS_PER_DAY, limit: OFFER_GENERATIONS_PER_DAY });
  });

  it("uses the guard's own count: same organisation, same audit action, the same rolling 24 hours", async () => {
    as(ADMIN);
    const count = vi.spyOn(store, "countAuditEvents");
    await draft();
    const guard = count.mock.calls[0]!;
    count.mockClear();
    const before = Date.now();
    await offersState();
    const after = Date.now();
    expect(count).toHaveBeenCalledTimes(1);
    const [orgId, action, since] = count.mock.calls[0]!;
    expect([orgId, action]).toEqual([guard[0], guard[1]]);
    expect([orgId, action]).toEqual([ORG, OFFER_DRAFT_ACTION]);
    expect(Date.parse(since)).toBeGreaterThanOrEqual(before - DAY_MS);
    expect(Date.parse(since)).toBeLessThanOrEqual(after - DAY_MS);
    expect(Date.parse(since) - Date.parse(guard[2])).toBeLessThan(60_000);
  });

  it("nothing from another organisation: another organisation's drafts are not counted", async () => {
    as(ADMIN_B);
    expect((await draft()).status).toBe(201);
    expect((await draft()).status).toBe(201);
    as(RESEARCHER);
    expect((await offersState()).drafts).toEqual({ used: 0, limit: OFFER_GENERATIONS_PER_DAY });
    as(ADMIN_B);
    expect((await offersState()).drafts).toEqual({ used: 2, limit: OFFER_GENERATIONS_PER_DAY });
  });
});

// ---------------------------------------------------------------- GET /api/companies?status=ON_HOLD: who placed each open hold (Holds and Lists 2 A)

describe("GET /api/companies?status=ON_HOLD: who placed each open hold and when (Holds and Lists choice 2 A)", () => {
  const HEADER = "company_name,domain,country,source_of_record,collected_on,contact_role,contact_email,notes\n";
  const importCsv = (csv: string) => postImport(post("/api/imports", { file_name: "leads.csv", csv, attested: true }));
  const companyId = (domain: string, orgId = ORG) => store.companies.find((c) => c.domain === domain && c.org_id === orgId)!.id;
  const openHoldOf = (id: string) => store.holds.find((h) => h.company_id === id && !h.released_at)!;

  /** Alpha: held by the admin. Beta: held by the reviewer. Gamma: held automatically by the researcher's import (a country not researched yet). Delta: not held. */
  async function seed() {
    as(RESEARCHER);
    expect((await importCsv(`${HEADER}Alpha Ltd,alpha.example,GB,x,2026-10-01,,,\nBeta Ltd,beta.example,US,x,2026-10-01,,,\nGamma SARL,gamma.example,FR,x,2026-10-01,,,\nDelta Ltd,delta.example,GB,x,2026-10-01,,,\n`)).status).toBe(201);
    as(ADMIN);
    expect((await holdRoute(post("/x", {}), idCtx(companyId("alpha.example")))).status).toBe(200);
    as(REVIEWER);
    expect((await holdRoute(post("/x", {}), idCtx(companyId("beta.example")))).status).toBe(200);
    expect(openHoldOf(companyId("gamma.example"))).toMatchObject({ reason: "REGION_RULES_UNKNOWN", placed_by: RESEARCHER });
  }

  const byDomain = (list: CompanyList) => Object.fromEntries(list.companies.map((c) => [c.domain, c.open_hold?.placed_by]));

  it("says you, a teammate or automatically, as each viewer sees it; an import's hold is automatic even for the importer", async () => {
    await seed();
    const expected: Record<string, Record<string, string>> = {
      [ADMIN]: { "alpha.example": "you", "beta.example": "teammate", "gamma.example": "automatic" },
      [REVIEWER]: { "alpha.example": "teammate", "beta.example": "you", "gamma.example": "automatic" },
      [RESEARCHER]: { "alpha.example": "teammate", "beta.example": "teammate", "gamma.example": "automatic" },
      [ADMIN2]: { "alpha.example": "teammate", "beta.example": "teammate", "gamma.example": "automatic" },
    };
    for (const [viewer, want] of Object.entries(expected)) {
      as(viewer);
      const list = await heldList();
      expect(list.total).toBe(3);
      expect(byDomain(list)).toEqual(want);
    }
  });

  it("says when: the open hold's placed_at", async () => {
    await seed();
    as(REVIEWER);
    for (const c of (await heldList()).companies) expect(c.open_hold?.placed_at).toBe(new Date(openHoldOf(c.id).placed_at).toISOString());
  });

  it("only the open hold counts: after a release and a new hold, the new placer and time are shown", async () => {
    await seed();
    const alpha = companyId("alpha.example");
    as(ADMIN);
    expect((await releaseHoldRoute(new Request("http://x", { method: "DELETE" }), idCtx(alpha))).status).toBe(200);
    expect((await heldList()).companies.map((c) => c.domain).sort()).toEqual(["beta.example", "gamma.example"]);
    const released = store.holds.find((h) => h.company_id === alpha && h.released_at)!;
    released.placed_at = "2026-01-01T00:00:00.000Z"; // make the old hold's time recognisable
    as(REVIEWER);
    expect((await holdRoute(post("/x", {}), idCtx(alpha))).status).toBe(200);
    as(ADMIN);
    const row = (await heldList()).companies.find((c) => c.id === alpha)!;
    expect(row.open_hold).toEqual({ placed_by: "teammate", placed_at: new Date(openHoldOf(alpha).placed_at).toISOString() });
    expect(row.open_hold?.placed_at).not.toBe(released.placed_at);
  });

  it("is absent from every other list, held companies included", async () => {
    await seed();
    as(ADMIN);
    for (const url of ["/api/companies", "/api/companies?q=alpha", "/api/companies?status=IMPORTED"]) {
      const body = await raw(await getCompanies(get(url)));
      const list = CompanyList.parse(body);
      expect(list.companies.length).toBeGreaterThan(0);
      expect(list.companies.some((c) => "open_hold" in c)).toBe(false);
    }
    const all = CompanyList.parse(await raw(await getCompanies(get("/api/companies"))));
    expect(all.companies.filter((c) => c.status === "ON_HOLD")).toHaveLength(3); // held rows on the full list carry nothing extra
  });

  it("nothing from another organisation: its held companies and its hold rows never appear", async () => {
    await seed();
    as(ADMIN_B);
    expect((await importCsv(`${HEADER}Omega GmbH,omega.example,GB,x,2026-10-01,,,\n`)).status).toBe(201);
    const omega = companyId("omega.example", ORG_B);
    expect((await holdRoute(post("/x", {}), idCtx(omega))).status).toBe(200);
    // A stray hold row of organisation B that names organisation A's company: the organisation filter must ignore it.
    const alpha = companyId("alpha.example");
    store.holds.push({ id: store.id("0f0f0f0f"), org_id: ORG_B, company_id: alpha, reason: "MANUAL", note: null, placed_by: ADMIN_B, placed_at: "2030-01-01T00:00:00.000Z", prior_status: "IMPORTED", released_at: null, released_by: null });

    as(ADMIN);
    const text = await (await getCompanies(get("/api/companies?status=ON_HOLD"))).text();
    const list = CompanyList.parse(JSON.parse(text));
    expect(list.companies.map((c) => c.domain).sort()).toEqual(["alpha.example", "beta.example", "gamma.example"]);
    expect(list.companies.find((c) => c.id === alpha)?.open_hold).toEqual({ placed_by: "you", placed_at: new Date(openHoldOf(alpha).placed_at).toISOString() });
    expect(text).not.toContain("omega.example");
    expect(text).not.toContain("2030-01-01");
    expect(await store.listOpenHolds(ORG, [omega])).toEqual([]);

    as(ADMIN_B);
    const b = await heldList();
    expect(b.companies.map((c) => [c.domain, c.open_hold?.placed_by])).toEqual([["omega.example", "you"]]);
  });

  it("holdActor: any reason other than MANUAL is automatic; a manual hold is you or a teammate; no recorded placer is a teammate", () => {
    expect(holdActor({ reason: "PERSONAL_DATA_RISK", placed_by: ADMIN }, ADMIN)).toBe("automatic");
    expect(holdActor({ reason: "REGION_RULES_UNKNOWN", placed_by: null }, ADMIN)).toBe("automatic");
    expect(holdActor({ reason: "MANUAL", placed_by: ADMIN }, ADMIN)).toBe("you");
    expect(holdActor({ reason: "MANUAL", placed_by: REVIEWER }, ADMIN)).toBe("teammate");
    expect(holdActor({ reason: "MANUAL", placed_by: null }, ADMIN)).toBe("teammate");
  });
});

// ---------------------------------------------------------------- the Supabase half of the held list (offline stub, no network)

describe("Supabase half of listOpenHolds (stub client, no network)", () => {
  function stubClient(result: { data: unknown[] | null; error: { code?: string } | null }) {
    const calls: unknown[][] = [];
    const query = {
      select: (...a: unknown[]) => (calls.push(["select", ...a]), query),
      eq: (...a: unknown[]) => (calls.push(["eq", ...a]), query),
      in: (...a: unknown[]) => (calls.push(["in", ...a]), query),
      is: (...a: unknown[]) => (calls.push(["is", ...a]), query),
      then: (ok: (v: unknown) => unknown, bad?: (e: unknown) => unknown) => Promise.resolve(result).then(ok, bad),
    };
    const db = { from: (t: string) => (calls.push(["from", t]), query) } as unknown as SupabaseClient;
    return { calls, db };
  }
  const failWith = (where: string): never => {
    throw new Error(`fail:${where}`);
  };

  it("reads open holds of the given companies of the organisation, through the user session", async () => {
    const row = { company_id: "c1", reason: "MANUAL", placed_by: ADMIN, placed_at: "2026-12-08T10:00:00.123456+00:00" };
    const { calls, db } = stubClient({ data: [row], error: null });
    const m = createHeldListMethods(async () => db, failWith);
    expect(await m.listOpenHolds(ORG, ["c1", "c1", "c2"])).toEqual([row]);
    expect(calls).toEqual([
      ["from", "holds"],
      ["select", "company_id, reason, placed_by, placed_at"],
      ["eq", "org_id", ORG],
      ["in", "company_id", ["c1", "c2"]],
      ["is", "released_at", null],
    ]);
  });

  it("asks nothing for no companies, splits long id lists, and fails safely on a database error", async () => {
    const empty = stubClient({ data: [], error: null });
    expect(await createHeldListMethods(async () => empty.db, failWith).listOpenHolds(ORG, [])).toEqual([]);
    expect(empty.calls).toEqual([]);

    const many = stubClient({ data: [], error: null });
    await createHeldListMethods(async () => many.db, failWith).listOpenHolds(ORG, Array.from({ length: 150 }, (_, i) => `c${i}`));
    expect(many.calls.filter((c) => c[0] === "in").map((c) => (c[2] as string[]).length)).toEqual([100, 50]);
    expect(many.calls.filter((c) => c[0] === "eq")).toEqual([["eq", "org_id", ORG], ["eq", "org_id", ORG]]);

    const broken = stubClient({ data: null, error: { code: "42501" } });
    await expect(createHeldListMethods(async () => broken.db, failWith).listOpenHolds(ORG, ["c1"])).rejects.toThrow("fail:listOpenHolds");
  });
});

// ---------------------------------------------------------------- requireUser() before any Date.now() (kickoff decision 1)

describe("requireUser() runs before any Date.now()", () => {
  const routes: [string, () => Promise<Response>, boolean][] = [
    ["GET /api/icp", () => getIcpRoute(), true],
    ["GET /api/offers", () => getOffersRoute(), true],
    ["GET /api/companies?status=ON_HOLD", () => getCompanies(get("/api/companies?status=ON_HOLD")), false],
  ];
  for (const [name, call, readsClock] of routes) {
    it(name, async () => {
      const order: string[] = [];
      const realNow = Date.now.bind(Date);
      vi.spyOn(Date, "now").mockImplementation(() => {
        order.push("now");
        return realNow();
      });
      setDeps({ store, currentUser: async () => (order.push("auth"), { id: ADMIN, email: EMAIL[ADMIN]! }) });
      expect((await call()).status).toBe(200);
      expect(order[0]).toBe("auth");
      if (readsClock) expect(order).toContain("now");

      order.length = 0;
      setDeps({ store, currentUser: async () => (order.push("auth"), null) });
      expect((await call()).status).toBe(401);
      expect(order).toEqual(["auth"]); // signed out: the clock is never read
    });
  }
});
