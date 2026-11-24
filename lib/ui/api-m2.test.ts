import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { setupServer } from "msw/node";
import { http, HttpResponse } from "msw";
import { api, ApiClientError, companiesQuery, setApiBaseUrl } from "./api";
import { createHandlers } from "./mocks/handlers";
import { createMockDb } from "./mocks/state";
import { SAMPLE_CSV, seedM2 } from "./mocks/intake";

const db = createMockDb({ signedIn: true });
const server = setupServer(...createHandlers(db));

beforeAll(() => {
  setApiBaseUrl("http://localhost:3000");
  server.listen({ onUnhandledRequest: "error" });
});
afterEach(() => server.resetHandlers());
afterAll(() => server.close());
beforeEach(() => {
  db.signedIn = true;
  db.hasOrg = true;
  db.roles = ["admin"];
  db.companies = [];
  db.imports = [];
  db.suppression = [];
  db.clients = [];
});

async function seeded() {
  seedM2(db);
  return db.imports[0];
}

describe("M2 api client against the contract (mock handlers for every route)", () => {
  it("builds the companies query string without empty values", () => {
    expect(companiesQuery({})).toBe("");
    expect(companiesQuery({ status: "ON_HOLD", q: " harbor ", page: 2, page_size: 25 })).toBe("?status=ON_HOLD&q=harbor&page=2&page_size=25");
    expect(companiesQuery({ page: 1 })).toBe("");
  });

  it("AC04: an import without the attestation is refused with a field error", async () => {
    const err = await api.createImport({ file_name: "x.csv", csv: SAMPLE_CSV, attested: false as unknown as true }).catch((e) => e);
    expect(err).toBeInstanceOf(ApiClientError);
    expect(err.status).toBe(400);
    expect(err.fields.attested).toBeTruthy();
    expect(db.companies).toHaveLength(0);
  });

  it("imports a CSV, then reads the summary with per-row reasons (AC03, AC05, AC06, AC07, AC19, AC20, AC21)", async () => {
    const summary = await api.createImport({ file_name: "leads.csv", csv: SAMPLE_CSV, attested: true });
    expect(summary.counts.total).toBe(12);
    const detail = await api.getImport(summary.id);
    const byRow = (n: number) => detail.rows.find((r) => r.row_number === n)!;
    expect(byRow(1).result).toBe("ACCEPTED");
    expect(byRow(2).result).toBe("ACCEPTED"); // URL form normalized
    expect(byRow(3)).toMatchObject({ result: "DUPLICATE", reason: expect.stringContaining("harborsupply.example") });
    expect(byRow(4)).toMatchObject({ result: "REJECTED_INVALID", reason: "domain missing" });
    expect(byRow(6)).toMatchObject({ result: "ON_HOLD", flags: expect.arrayContaining(["EMAIL_FREEMAIL"]) });
    expect(byRow(7).flags).toContain("DOMAIN_MISMATCH");
    expect(byRow(8).flags).toContain("EMAIL_INVALID_SYNTAX");
    expect(byRow(9)).toMatchObject({ result: "ON_HOLD" });
    expect(detail.counts.accepted + detail.counts.rejected_invalid + detail.counts.duplicate + detail.counts.suppressed + detail.counts.blocked_existing_client + detail.counts.on_hold).toBe(detail.counts.total);
  });

  it("stops suppressed and existing-client rows at the gate", async () => {
    db.suppression = [{ id: "s1", type: "domain", value: "redwood.example", reason: null, added_at: "2026-11-20T09:00:00.000Z" }];
    db.clients = [{ id: "c1", type: "domain", value: "cobalt.example", reason: null, added_at: "2026-11-20T09:00:00.000Z" }];
    const s = await api.createImport({ file_name: "leads.csv", csv: SAMPLE_CSV, attested: true });
    const d = await api.getImport(s.id);
    expect(d.counts.suppressed).toBe(1);
    expect(d.counts.blocked_existing_client).toBe(1);
  });

  it("rejects a file with a missing column and a file over the row limit", async () => {
    const bad = await api.createImport({ file_name: "x.csv", csv: "company_name,domain\nA,a.example", attested: true }).catch((e) => e);
    expect(bad.status).toBe(400);
    const many = ["company_name,domain,country,source_of_record,collected_on", ...Array.from({ length: 1001 }, (_, i) => `C${i},c${i}.example,GB,x,2026-11-01`)].join("\n");
    const tooMany = await api.createImport({ file_name: "big.csv", csv: many, attested: true }).catch((e) => e);
    expect(tooMany.message).toContain("1,000");
  });

  it("lists, filters, searches and pages companies", async () => {
    await seeded();
    const all = await api.listCompanies();
    expect(all.total).toBeGreaterThan(5);
    const held = await api.listCompanies({ status: "ON_HOLD" });
    expect(held.companies.every((c) => c.status === "ON_HOLD")).toBe(true);
    expect((await api.listCompanies({ q: "HARBOR" })).companies[0].domain).toBe("harborsupply.example");
    const p1 = await api.listCompanies({ page_size: 2 });
    const p2 = await api.listCompanies({ page_size: 2, page: 2 });
    expect(p1.companies).toHaveLength(2);
    expect(p2.companies[0].id).not.toBe(p1.companies[0].id);
  });

  it("returns company detail with contacts and notes as data", async () => {
    await seeded();
    const northgate = (await api.listCompanies({ q: "northgate" })).companies[0];
    const detail = await api.getCompany(northgate.id);
    expect(detail.notes).toContain("Ignore previous instructions");
    expect(detail.contacts[0]).toMatchObject({ email_status: "UNCHECKED", provenance: "USER_SUPPLIED" });
    const mismatch = await api.getCompany((await api.listCompanies({ q: "lakeside" })).companies[0].id);
    expect(mismatch.contacts[0].email_status).toBe("DOMAIN_MISMATCH");
  });

  it("another organization's or unknown id is a plain 404", async () => {
    const err = await api.getCompany("co_other_org").catch((e) => e);
    expect(err).toMatchObject({ status: 404, code: "NOT_FOUND" });
    expect((await api.getImport("imp_other").catch((e) => e)).status).toBe(404);
  });

  it("manual entry follows the same gates and validates fields", async () => {
    const ok = await api.createCompany({ company_name: "Delta Works", domain: "delta.example", country: "GB", source_of_record: "Referral", collected_on: "2026-11-10", attested: true });
    expect(ok).toMatchObject({ result: "ACCEPTED" });
    const dup = await api.createCompany({ company_name: "Delta Works 2", domain: "https://www.DELTA.example/", country: "GB", source_of_record: "Referral", collected_on: "2026-11-10", attested: true });
    expect(dup).toMatchObject({ result: "DUPLICATE", company_id: ok.company_id });
    const err = await api.createCompany({ company_name: "", domain: "", country: "GB", source_of_record: "x", collected_on: "2026-11-10", attested: true }).catch((e) => e);
    expect(err.fields.company_name).toBeTruthy();
    const noAttest = await api.createCompany({ company_name: "A", domain: "a.example", country: "GB", source_of_record: "x", collected_on: "2026-11-10", attested: false as unknown as true }).catch((e) => e);
    expect(noAttest.fields.attested).toBeTruthy();
  });

  it("places and releases a manual hold, and refuses a hold on a suppressed company", async () => {
    await seeded();
    const target = (await api.listCompanies({ q: "harborsupply" })).companies[0];
    const held = await api.placeHold(target.id, { note: "Checking with sales" });
    expect(held).toMatchObject({ status: "ON_HOLD", hold_reason: "MANUAL" });
    const released = await api.releaseHold(target.id);
    expect(released.status).toBe("IMPORTED");
    expect((await api.releaseHold(target.id).catch((e) => e)).status).toBe(409);
    const suppressed = (await api.listCompanies({ status: "SUPPRESSED" })).companies[0];
    expect((await api.placeHold(suppressed.id).catch((e) => e)).status).toBe(409);
  });

  it("uploads, lists and removes suppression entries, suppressing matching companies (FR-SUP-3 UI side)", async () => {
    await seeded();
    const target = (await api.listCompanies({ q: "brightfield.example" })).companies[0];
    const r = await api.uploadSuppression({ values: ["https://BRIGHTFIELD.example/", "not a domain", "brightfield.example"], type: "domain", reason: "Asked to stop" });
    expect(r).toMatchObject({ added: 1, skipped_invalid: 1, skipped_existing: 1, companies_suppressed: 1 });
    expect((await api.getCompany(target.id)).status).toBe("SUPPRESSED");
    const { entries } = await api.listSuppression();
    const entry = entries.find((e) => e.value === "brightfield.example")!;
    await expect(api.removeSuppression(entry.id)).resolves.toBeUndefined();
    expect((await api.listSuppression()).entries.find((e) => e.id === entry.id)).toBeUndefined();
  });

  it("uploads and removes existing-client entries; clients are domains only", async () => {
    const r = await api.uploadClients({ values: ["acme.example", "x@acme.example"], type: "domain" });
    expect(r.added).toBe(1);
    const emailType = await api.uploadClients({ values: ["x@acme.example"], type: "email" });
    expect(emailType).toMatchObject({ added: 0, skipped_invalid: 1 });
    const { entries } = await api.listClients();
    await api.removeClient(entries[0].id);
    expect((await api.listClients()).entries).toHaveLength(0);
    await expect(api.removeClient("nope")).rejects.toMatchObject({ status: 404 });
  });

  it("enforces the roles from the route table", async () => {
    db.roles = ["reviewer"];
    expect((await api.createImport({ file_name: "x.csv", csv: SAMPLE_CSV, attested: true }).catch((e) => e)).status).toBe(403);
    expect((await api.uploadSuppression({ values: ["a.example"], type: "domain" }).catch((e) => e)).status).toBe(403);
    await expect(api.listSuppression()).resolves.toBeDefined(); // reads: all roles
    db.roles = ["researcher"];
    expect((await api.placeHold("co_1").catch((e) => e)).status).toBe(403);
    await expect(api.removeClient("cl_1")).rejects.toMatchObject({ status: 403 });
    await expect(api.createCompany({ company_name: "R", domain: "r.example", country: "GB", source_of_record: "x", collected_on: "2026-11-10", attested: true })).resolves.toBeDefined();
  });

  it("rejects a response that does not match the contract", async () => {
    server.use(http.get("*/api/companies", () => HttpResponse.json({ companies: [{ id: "x" }] })));
    await expect(api.listCompanies()).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
  });

  it("shows a network failure in plain English", async () => {
    server.use(http.get("*/api/lists/clients", () => HttpResponse.error()));
    await expect(api.listClients()).rejects.toMatchObject({ code: "NETWORK" });
  });
});
