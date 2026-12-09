import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { setupServer } from "msw/node";
import { http, HttpResponse } from "msw";
import { CompanyStatus } from "@/lib/contracts/status";
import { api, ApiClientError, setApiBaseUrl } from "./api";
import { getDashboardSummary } from "./api-cr012-companies";
import { companiesHref, heldByLine, heldByText, holdReasonCounts, parseCompaniesParams, shortDate, sortHeldNewestFirst, statusCardParts, statusTableRows } from "./companies-cr012";
import { createHandlers } from "./mocks/handlers";
import { createMockDb } from "./mocks/state";
import { seedM2 } from "./mocks/intake";
import { SCORE_SWATCH } from "./evidence";

const params = (q: string) => parseCompaniesParams(new URLSearchParams(q));

describe("parseCompaniesParams and companiesHref (Companies choice U1: the filter is in the page address)", () => {
  it("reads status, search and page, and ignores anything that is not valid", () => {
    expect(params("status=ON_HOLD&q=%20harbour%20&page=3")).toEqual({ status: "ON_HOLD", q: "harbour", page: 3 });
    expect(params("")).toEqual({ status: "", q: "", page: 1 });
    expect(params("status=NOT_A_STATUS&page=0")).toEqual({ status: "", q: "", page: 1 });
    expect(params("page=abc").page).toBe(1);
    expect(params("page=-4").page).toBe(1);
    expect(params(`q=${"x".repeat(300)}`).q).toHaveLength(200);
  });

  it("builds the address without empty values and without page 1", () => {
    expect(companiesHref({})).toBe("/companies");
    expect(companiesHref({ status: "", q: "  ", page: 1 })).toBe("/companies");
    expect(companiesHref({ status: "ON_HOLD", q: " harbour ", page: 2 })).toBe("/companies?status=ON_HOLD&q=harbour&page=2");
    expect(companiesHref({ q: "a b&c" })).toBe("/companies?q=a+b%26c");
  });

  it("round-trips through the parser", () => {
    const href = companiesHref({ status: "RESEARCHED", q: "fern hollow", page: 4 });
    expect(parseCompaniesParams(new URL(href, "http://x").searchParams)).toEqual({ status: "RESEARCHED", q: "fern hollow", page: 4 });
  });
});

describe("hold wording (Holds choices 2 A and 14 A)", () => {
  it("says who held it, in words", () => {
    expect(heldByText("you")).toBe("Held by you");
    expect(heldByText("teammate")).toBe("Held by a teammate");
    expect(heldByText("automatic")).toBe("Held automatically");
    expect(heldByText(undefined)).toBe("Held");
  });

  it("writes the date as a short day and month with a non-breaking space", () => {
    expect(shortDate("2026-12-03T10:00:00.000Z")).toBe("3 Dec");
    expect(shortDate("not a date")).toBe("");
    expect(heldByLine({ placed_by: "you", placed_at: "2026-12-03T10:00:00.000Z" })).toBe("Held by you · 3 Dec");
    expect(heldByLine(undefined)).toBe("Held");
  });

  it("sorts the newest hold first and keeps rows without hold details in their order, after the others", () => {
    const rows = [
      { id: "a", open_hold: { placed_by: "you" as const, placed_at: "2026-12-01T09:00:00.000Z" } },
      { id: "b", open_hold: undefined },
      { id: "c", open_hold: { placed_by: "automatic" as const, placed_at: "2026-12-04T09:00:00.000Z" } },
      { id: "d", open_hold: undefined },
      { id: "e", open_hold: { placed_by: "teammate" as const, placed_at: "2026-12-02T09:00:00.000Z" } },
    ];
    expect(sortHeldNewestFirst(rows).map((r) => r.id)).toEqual(["c", "e", "a", "b", "d"]);
    expect(rows[0].id).toBe("a"); // the input is not changed
  });

  it("counts the held companies on the page by reason, and the ones with no reason separately", () => {
    const counts = holdReasonCounts([{ hold_reason: "MANUAL" }, { hold_reason: "MANUAL" }, { hold_reason: "PERSONAL_DATA_RISK" }, { hold_reason: null }]);
    expect(counts.byReason).toEqual({ PERSONAL_DATA_RISK: 1, REGION_RULES_UNKNOWN: 0, MANUAL: 2 });
    expect(counts.none).toBe(1);
  });
});

describe("status card (Companies choices S1 and K1)", () => {
  const counts = Object.fromEntries(CompanyStatus.options.map((s) => [s, 0])) as Record<CompanyStatus, number>;
  counts.IMPORTED = 5;
  counts.RESEARCHED = 3;
  counts.ON_HOLD = 2;

  it("keeps only statuses with companies, in the order of the 15 statuses", () => {
    expect(statusCardParts(counts).map((p) => [p.status, p.count])).toEqual([
      ["IMPORTED", 5],
      ["RESEARCHED", 3],
      ["ON_HOLD", 2],
    ]);
  });

  it("lists all 15 statuses in the table, zeros included, then the total", () => {
    const rows = statusTableRows(counts, (s) => s.toLowerCase());
    expect(rows).toHaveLength(CompanyStatus.options.length + 1);
    expect(rows.at(-1)).toEqual({ label: "All statuses", count: 10 });
    expect(rows.find((r) => r.label === "queued")?.count).toBe(0);
  });
});

describe("score bar patterns (Company choice S1): never colour alone", () => {
  it("gives met, not met and unknown three different patterns", () => {
    expect(new Set(Object.values(SCORE_SWATCH).map((s) => s.pattern)).size).toBe(3);
    expect(SCORE_SWATCH.MET.pattern).toBe("hatch");
    expect(SCORE_SWATCH.NOT_MET.pattern).toBe("solid");
    expect(SCORE_SWATCH.UNKNOWN.pattern).toBe("dots");
  });
});

describe("mock handlers for the CR-012 pages", () => {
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
    db.runs = [];
    delete (db as unknown as Record<string, unknown>).holdMeta;
    seedM2(db);
  });

  it("GET /api/dashboard/summary counts every status, the open holds and the total", async () => {
    const s = await getDashboardSummary("http://localhost:3000");
    expect(Object.keys(s.companies_by_status).sort()).toEqual([...CompanyStatus.options].sort());
    expect(s.companies_total).toBe(db.companies.length);
    expect(Object.values(s.companies_by_status).reduce((n, v) => n + v, 0)).toBe(s.companies_total);
    expect(s.holds_open).toBe(s.companies_by_status.ON_HOLD);
  });

  it("the summary client turns a server error into an ApiClientError, and a bad body into INVALID_RESPONSE", async () => {
    db.signedIn = false;
    const denied = await getDashboardSummary("http://localhost:3000").catch((e) => e);
    expect(denied).toBeInstanceOf(ApiClientError);
    expect(denied.status).toBe(401);
    server.use(http.get("*/api/dashboard/summary", () => HttpResponse.json({ nope: true })));
    const bad = await getDashboardSummary("http://localhost:3000").catch((e) => e);
    expect(bad).toBeInstanceOf(ApiClientError);
    expect(bad.code).toBe("INVALID_RESPONSE");
  });

  it("a held company in the list carries who held it and when (Holds choice 2 A)", async () => {
    const target = (await api.listCompanies({ q: "harborsupply" })).companies[0];
    await api.placeHold(target.id, { note: "Checking with sales" });
    const held = (await api.listCompanies({ status: "ON_HOLD" })).companies.find((c) => c.id === target.id);
    expect(held?.open_hold?.placed_by).toBe("you");
    expect(Number.isNaN(Date.parse(held?.open_hold?.placed_at ?? ""))).toBe(false);
  });

  it("releasing a manual hold puts the company back where it was, and releasing twice is refused", async () => {
    const target = (await api.listCompanies({ q: "harborsupply" })).companies[0];
    const before = (await api.getCompany(target.id)).status;
    expect((await api.placeHold(target.id)).status).toBe("ON_HOLD");
    expect((await api.releaseHold(target.id)).status).toBe(before === "ON_HOLD" ? "IMPORTED" : before);
    expect((await api.releaseHold(target.id).catch((e) => e)).status).toBe(409);
  });

  it("refuses a hold on a company that is already on hold, or that research is running for (Holds choice R1)", async () => {
    const target = (await api.listCompanies({ q: "harborsupply" })).companies[0];
    await api.placeHold(target.id);
    const again = await api.placeHold(target.id).catch((e) => e);
    expect(again.status).toBe(409);
    expect(again.message).toBe("This company is already on hold.");

    await api.releaseHold(target.id);
    const company = db.companies.find((c) => c.id === target.id)!;
    company.status = "RESEARCHING";
    const running = await api.placeHold(target.id).catch((e) => e);
    expect(running.status).toBe(409);
    expect(running.message).toBe("Research is running for this company. Try again when it finishes.");
  });

  it("a reviewer may hold, a researcher may not", async () => {
    const target = (await api.listCompanies({ q: "harborsupply" })).companies[0];
    db.roles = ["researcher"];
    expect((await api.placeHold(target.id).catch((e) => e)).status).toBe(403);
    db.roles = ["reviewer"];
    expect((await api.placeHold(target.id)).status).toBe("ON_HOLD");
  });
});
