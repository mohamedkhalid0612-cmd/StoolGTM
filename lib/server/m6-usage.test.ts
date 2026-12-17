/**
 * Milestone 6, caps and usage (FR-CAP-1 to FR-CAP-3, AC32): offline tests with the Fake store. Privacy rule: the audit rows checked here hold ids, a metric word and numbers only.
 * The draft cap for a person and for the Autopilot is also proved in cr018-autopilot-tick.test.ts; the research cap in m3-api.test.ts.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { CAP_DEFAULTS, CAP_METRICS, UsageView } from "@/lib/contracts/governance";
import { buildUsageView, capDay, capsOf, hasRoom, usageLine } from "@/lib/domain/caps";
import { GET as getUsage } from "@/app/api/usage/route";
import { POST as postImport } from "@/app/api/imports/route";
import { POST as postCompany } from "@/app/api/companies/route";
import { ApiError } from "./errors";
import { setDeps } from "./deps";
import { fakeDeps, FakeStore } from "./fake-store";
import { askerOf, hasRoomFor, requireImportSize, requireRoom, type CapAsker } from "./usage-service";

const ORG_A = "aaaaaaaa-0000-4000-8000-000000000001";
const ORG_B = "bbbbbbbb-0000-4000-8000-000000000002";
const ADMIN_A = "11111111-0000-4000-8000-000000000001";
const REV_A = "11111111-0000-4000-8000-000000000003";
const ADMIN_B = "22222222-0000-4000-8000-000000000001";
const AT = new Date("2026-12-17T10:00:00Z");
const PERIOD = "2026-12-01";
const HEADER = "company_name,domain,country,source_of_record,collected_on\n";

let store: FakeStore;
const as = (id: string) => setDeps(fakeDeps(store, { id, email: `${id}@example.test` }));
const req = (method: string, body?: unknown) => new Request("http://x", { method, body: body === undefined ? undefined : JSON.stringify(body) });
const person = (orgId: string): CapAsker => ({ orgId, actor: ADMIN_A, system: false });
const system = (orgId: string): CapAsker => ({ orgId, actor: null, system: true });
const capRows = (orgId?: string) => store.audits.filter((a) => a.action === "CAP_REACHED" && (orgId === undefined || a.orgId === orgId));
const csvOf = (n: number, prefix = "c") => HEADER + Array.from({ length: n }, (_, i) => `Co ${prefix}${i},${prefix}${i}.example,GB,x,2026-11-01`).join("\n");
const importCsv = (csv: string) => postImport(req("POST", { file_name: "leads.csv", csv, attested: true }));

beforeEach(() => {
  store = new FakeStore();
  store.addOrg(ORG_A, "Org A");
  store.addOrg(ORG_B, "Org B");
  store.addMember(ORG_A, ADMIN_A, ["admin"]);
  store.addMember(ORG_A, REV_A, ["reviewer"]);
  store.addMember(ORG_B, ADMIN_B, ["admin"]);
  as(ADMIN_A);
});

describe("the cap numbers (pure)", () => {
  it("uses the defaults when the organization has none, and its own numbers where it has them", () => {
    expect(capsOf({})).toEqual({ research_runs: 500, drafts: 200, import_rows: 1000, active_companies: 5000, pages_per_company: 10 });
    expect(capsOf(null)).toEqual(capsOf(undefined));
    expect(capsOf({ research_runs_per_month: 2, drafts_per_month: 7, rows_per_import: 50, active_companies: 9, pages_per_company: 3 })).toEqual({ research_runs: 2, drafts: 7, import_rows: 50, active_companies: 9, pages_per_company: 3 });
  });
  it("ignores a wrong or negative number", () => {
    const c = capsOf({ drafts_per_month: -1, rows_per_import: "many", active_companies: Number.NaN });
    expect(c.drafts).toBe(CAP_DEFAULTS.drafts);
    expect(c.import_rows).toBe(CAP_DEFAULTS.import_rows);
    expect(c.active_companies).toBe(CAP_DEFAULTS.active_companies);
  });
  it("hasRoom: the unit that would pass the limit is refused, a cap of 0 never has room", () => {
    expect(hasRoom(199, 200)).toBe(true);
    expect(hasRoom(200, 200)).toBe(false);
    expect(hasRoom(198, 200, 3)).toBe(false);
    expect(hasRoom(0, 0)).toBe(false);
  });
  it("79% is OK, 80% warns, 100% is reached, and the sentence says so", () => {
    expect(usageLine("drafts", 158, 200).state).toBe("OK");
    const w = usageLine("drafts", 160, 200);
    expect(w.state).toBe("WARNING");
    expect(w.explanation).toContain("80%");
    const r = usageLine("drafts", 200, 200);
    expect(r.state).toBe("REACHED");
    expect(r.explanation).toContain("refused");
  });
  it("the view has one line per metric and the right period", () => {
    const v = buildUsageView(AT, { drafts: 10 }, capsOf({}));
    expect(UsageView.parse(v).lines.map((l) => l.metric)).toEqual([...CAP_METRICS]);
    expect(v.period).toBe(PERIOD);
    expect(capDay(AT)).toBe("2026-12-17");
  });
});

describe("GET /api/usage", () => {
  it("answers every role with its own organization's numbers only", async () => {
    store.usage.set(`${ORG_A}|${PERIOD}|drafts`, 160);
    store.usage.set(`${ORG_B}|${PERIOD}|drafts`, 3);
    for (const who of [ADMIN_A, REV_A]) {
      as(who);
      const res = await getUsage();
      expect(res.status).toBe(200);
      const v = UsageView.parse(await res.json());
      const drafts = v.lines.find((l) => l.metric === "drafts")!;
      expect(drafts.used).toBe(160);
      expect(drafts.state).toBe("WARNING");
    }
    as(ADMIN_B);
    const b = UsageView.parse(await (await getUsage()).json());
    expect(b.lines.find((l) => l.metric === "drafts")).toMatchObject({ used: 3, state: "OK" });
  });
  it("counts the saved companies and uses an organization's own limit", async () => {
    store.caps.set(ORG_A, { active_companies: 5 });
    expect((await importCsv(csvOf(4))).status).toBe(201);
    const v = UsageView.parse(await (await getUsage()).json());
    expect(v.lines.find((l) => l.metric === "active_companies")).toMatchObject({ used: 4, limit: 5, state: "WARNING" });
  });
  it("a signed-out caller gets 401", async () => {
    setDeps(fakeDeps(store, null));
    expect((await getUsage()).status).toBe(401);
  });
});

describe("the refusal and its audit row", () => {
  it("refuses a NEW unit at the limit, allows it below, and never touches another organization", async () => {
    store.usage.set(`${ORG_A}|${PERIOD}|drafts`, 199);
    await requireRoom(store, person(ORG_A), "drafts", { at: AT }); // the 200th still fits
    store.usage.set(`${ORG_A}|${PERIOD}|drafts`, 200);
    await expect(requireRoom(store, person(ORG_A), "drafts", { at: AT })).rejects.toMatchObject({ code: "CAP_REACHED", status: 409, fields: { metric: "drafts" } });
    await expect(requireRoom(store, person(ORG_B), "drafts", { at: AT })).resolves.toBeUndefined();
    expect(capRows(ORG_B)).toHaveLength(0);
  });
  it("writes one audit row per organization, metric and day, with ids and numbers only", async () => {
    store.usage.set(`${ORG_A}|${PERIOD}|drafts`, 200);
    for (let i = 0; i < 5; i += 1) await hasRoomFor(store, person(ORG_A), "drafts", { at: AT });
    await hasRoomFor(store, system(ORG_A), "drafts", { at: AT });
    expect(capRows(ORG_A)).toHaveLength(1);
    expect(capRows(ORG_A)[0]).toMatchObject({ targetType: "organization", targetId: ORG_A, details: { metric: "drafts", limit: 200, used: 200, day: "2026-12-17" } });
    expect(Object.keys(capRows(ORG_A)[0].details ?? {}).sort()).toEqual(["day", "limit", "metric", "used", "writer"]);
    // the next day writes a new row; another metric writes its own
    await hasRoomFor(store, person(ORG_A), "drafts", { at: new Date("2026-12-18T09:00:00Z") });
    expect(capRows(ORG_A)).toHaveLength(2);
    store.usage.set(`${ORG_A}|${PERIOD}|research_runs`, 500);
    await hasRoomFor(store, person(ORG_A), "research_runs", { at: AT });
    expect(capRows(ORG_A)).toHaveLength(3);
  });
  it("the Autopilot asks and gets a plain no, never an error", async () => {
    store.usage.set(`${ORG_A}|${PERIOD}|drafts`, 200);
    await expect(hasRoomFor(store, system(ORG_A), "drafts", { at: AT })).resolves.toBe(false);
    expect(capRows(ORG_A)[0].details).toMatchObject({ writer: "autopilot" });
  });
  it("askerOf: a person is not the system", () => {
    expect(askerOf({ org: { id: ORG_A }, user: { id: ADMIN_A } } as never)).toMatchObject({ orgId: ORG_A, actor: ADMIN_A, system: false });
  });
});

describe("the import caps", () => {
  it("a file over the row limit is 409 CAP_REACHED and nothing is saved", async () => {
    const res = await importCsv(csvOf(1001));
    expect(res.status).toBe(409);
    expect((await res.json()).error.code).toBe("CAP_REACHED");
    expect(store.companies).toHaveLength(0);
    expect(store.importJobs).toHaveLength(0);
    expect(capRows(ORG_A)).toHaveLength(1);
    expect(capRows(ORG_A)[0].details).toMatchObject({ metric: "import_rows", used: 1001, limit: 1000 });
  });
  it("exactly the limit is accepted", async () => {
    store.caps.set(ORG_A, { rows_per_import: 5 });
    expect((await importCsv(csvOf(5))).status).toBe(201);
    expect((await importCsv(csvOf(6, "d"))).status).toBe(409);
  });
  it("an organization with a higher limit may import more than 1,000 rows", async () => {
    store.caps.set(ORG_A, { rows_per_import: 1200 });
    await expect(requireImportSize(store, person(ORG_A), 1100)).resolves.toBeUndefined();
    await expect(requireImportSize(store, person(ORG_A), 1201)).rejects.toBeInstanceOf(ApiError);
  });
  it("the company cap refuses a batch that would pass it, before anything is saved; another organization is unaffected", async () => {
    store.caps.set(ORG_A, { active_companies: 3 });
    expect((await importCsv(csvOf(2))).status).toBe(201);
    const res = await importCsv(csvOf(2, "e")); // 2 + 2 > 3
    expect(res.status).toBe(409);
    expect((await res.json()).error.code).toBe("CAP_REACHED");
    expect(store.companies.filter((c) => c.org_id === ORG_A)).toHaveLength(2);
    expect(capRows(ORG_A).some((r) => r.details?.metric === "active_companies")).toBe(true);
    as(ADMIN_B);
    expect((await importCsv(csvOf(10, "f"))).status).toBe(201);
  });
  it("only rows that become companies count: duplicates do not use room", async () => {
    store.caps.set(ORG_A, { active_companies: 2 });
    expect((await importCsv(csvOf(2))).status).toBe(201);
    const again = await importCsv(csvOf(2)); // the same two domains: duplicates, nothing new
    expect(again.status).toBe(201);
  });
  it("a manual company is refused at the company limit", async () => {
    store.caps.set(ORG_A, { active_companies: 1 });
    expect((await importCsv(csvOf(1))).status).toBe(201);
    const res = await postCompany(req("POST", { company_name: "Extra Ltd", domain: "extra.example", country: "GB", source_of_record: "Manual", collected_on: "2026-11-01", attested: true }));
    expect(res.status).toBe(409);
    expect((await res.json()).error.code).toBe("CAP_REACHED");
  });
});
