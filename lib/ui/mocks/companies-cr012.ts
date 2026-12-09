/**
 * msw handlers for the CR-012 Companies, Company and Holds pages (mock mode and tests). Registered in handlers.ts before the
 * milestone 2 handlers, so these answers win for the routes below and everything else falls through.
 *
 *   GET    /api/dashboard/summary          counts of the 15 statuses in one call (lib/contracts/dashboard.ts)
 *   GET    /api/companies                  the same list as milestone 2, plus `open_hold` (who held it and when) on ON_HOLD rows
 *   POST   /api/companies/:id/hold         refused while research is running (Company choice R1), cancels a queued run, remembers who
 *   DELETE /api/companies/:id/hold         goes back to the status before a manual hold, or to Imported (Holds choice 7)
 *
 * `?mock-seed=cr012` fills the list with companies in every status (so the status card, paging and every badge can be seen);
 * `?mock-seed=cr012-many` adds 120 more holds (the "Show more" button of the Holds page). Both start from the m4 seed.
 */
import { http, HttpResponse } from "msw";
import type { ApiErrorCode } from "@/lib/contracts/org";
import { CompanyListQuery, HoldInput, type CompanyDetail } from "@/lib/contracts/company";
import { ACTIVE_RUN_STATUSES } from "@/lib/contracts/run";
import { CompanyStatus, FINAL_BLOCKING_STATUSES, type ActorKind, type HoldReason, type Role } from "@/lib/contracts/status";
import { seedM4 } from "./research";
import { saveMockDb, type MockDb } from "./state";

type HoldMeta = { placed_by: ActorKind; placed_at: string; prior: CompanyDetail["status"] };
type WithHolds = MockDb & { holdMeta?: Record<string, HoldMeta> };

const metaOf = (db: MockDb): Record<string, HoldMeta> => ((db as WithHolds).holdMeta ??= {});

function fail(status: number, code: ApiErrorCode, message: string, fields?: Record<string, string>) {
  return HttpResponse.json({ error: { code, message, ...(fields ? { fields } : {}) } }, { status });
}

const NAMES = [
  "Ashby Cold Storage", "Barrowfield Foods", "Calder Ridge Haulage", "Dunmore Dairy", "Elmstead Packaging", "Foxhill Freight", "Garrow Bakery Supplies",
  "Hartwell Pallets", "Ivybridge Logistics", "Juniper Lane Foods", "Kinloch Distribution", "Lowmoor Fulfilment", "Marlbrook Preserves", "Netherby Grain",
  "Orchard Quay Chilled", "Pendle Harbour Freight", "Quarry Bank Bakery", "Rushmere Warehousing", "Sedgemoor Dairy", "Thornley Transport", "Upland Seafoods",
  "Vale of Ayr Foods", "Westerham Packaging", "Yarrow Cold Chain", "Zennor Provisions", "Alderley Haulage", "Bramwell Bakery", "Cressfield Freight",
  "Dalloway Foods", "Eastcote Pallets", "Fenwick Chilled", "Glenmore Logistics", "Hawksmoor Dairy", "Irongate Warehousing", "Jessop Packaging",
  "Kelsey Grain", "Lindale Preserves", "Moorgate Transport", "Northcliffe Foods", "Oldbury Distribution",
];

const iso = (day: number, hour = 9): string => new Date(Date.UTC(2026, 10, day, hour, 0, 0)).toISOString();

function slug(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, "");
}

/** Statuses of the extra companies, in the order they are added (one of each first, so the status card shows all of them). */
const EXTRA_STATUSES: CompanyDetail["status"][] = [
  ...CompanyStatus.options.filter((s) => s !== "ON_HOLD" && s !== "DUPLICATE" && s !== "CAP_REACHED"),
  "RESEARCHED", "RESEARCHED", "IMPORTED", "IMPORTED", "NO_EVIDENCE", "RESTRICTED", "UNREACHABLE", "FAILED", "SUPPRESSED", "BLOCKED_EXISTING_CLIENT", "CANCELLED",
  "RESEARCHED", "RESEARCHED", "IMPORTED", "NEEDS_RESOLUTION", "QUEUED", "RESEARCHING",
];

function extra(db: MockDb, i: number, status: CompanyDetail["status"], hold: HoldReason | null, placed_by?: ActorKind): void {
  const name = i < NAMES.length ? NAMES[i] : `${NAMES[i % NAMES.length]} ${Math.floor(i / NAMES.length) + 1}`;
  const country = hold === "REGION_RULES_UNKNOWN" ? (i % 2 ? "IE" : "CZ") : i % 7 === 3 ? "IE" : "GB";
  const created_at = iso(1 + (i % 27), 8 + (i % 9));
  db.companies.push({
    id: `co_x${i}`,
    name,
    domain: `${slug(name)}.example`,
    country,
    employees: i % 4 === 0 ? null : 15 + ((i * 37) % 420),
    status,
    hold_reason: hold,
    possible_duplicate_of: null,
    created_at,
    source_of_record: "Trade show list",
    collected_on: "2026-11-01",
    notes: null,
    contacts: [],
  });
  if (status === "ON_HOLD") {
    metaOf(db)[`co_x${i}`] = {
      placed_by: placed_by ?? (hold === "MANUAL" ? (i % 2 ? "you" : "teammate") : "automatic"),
      placed_at: iso(1 + ((i * 3) % 28), 7 + (i % 11)),
      prior: "IMPORTED",
    };
  }
}

/** `?mock-seed=cr012` and `cr012-many`: the m4 sample plus companies in every status and a spread of holds. */
function ensureSeed(db: MockDb): void {
  if (typeof window === "undefined") return;
  const seed = new URLSearchParams(window.location.search).get("mock-seed") ?? "";
  if (!seed.startsWith("cr012") || db.companies.length > 0) return;
  seedM4(db);
  let i = 0;
  for (const status of EXTRA_STATUSES) extra(db, i++, status, null);
  const reasons: HoldReason[] = ["PERSONAL_DATA_RISK", "REGION_RULES_UNKNOWN", "MANUAL", "PERSONAL_DATA_RISK", "MANUAL", "REGION_RULES_UNKNOWN"];
  for (const reason of reasons) extra(db, i++, "ON_HOLD", reason);
  if (seed === "cr012-many") for (let n = 0; n < 120; n++) extra(db, i++, "ON_HOLD", reasons[n % reasons.length]);
  saveMockDb();
}

export function companiesCr012Handlers(db: MockDb) {
  const allowed = (roles: Role[], what: string) => {
    if (!db.signedIn) return fail(401, "UNAUTHENTICATED", "Your session has ended. Please sign in again.");
    if (!db.hasOrg) return fail(404, "ORG_NOT_FOUND", "You do not have an organization yet.");
    if (!db.roles.some((r) => roles.includes(r))) return fail(403, "FORBIDDEN", `Your role does not allow you to ${what}.`);
    return null;
  };
  const ALL: Role[] = ["admin", "researcher", "reviewer"];

  const summary = (c: CompanyDetail) => {
    const m = c.status === "ON_HOLD" ? metaOf(db)[c.id] : undefined;
    const holdFor = m ?? (c.status === "ON_HOLD" ? { placed_by: (c.hold_reason === "MANUAL" ? "you" : "automatic") as ActorKind, placed_at: c.created_at } : undefined);
    return {
      id: c.id,
      name: c.name,
      domain: c.domain,
      country: c.country,
      employees: c.employees,
      status: c.status,
      hold_reason: c.hold_reason,
      possible_duplicate_of: c.possible_duplicate_of,
      created_at: c.created_at,
      ...(holdFor ? { open_hold: { placed_by: holdFor.placed_by, placed_at: holdFor.placed_at } } : {}),
    };
  };
  const detail = (c: CompanyDetail) => ({
    id: c.id,
    name: c.name,
    domain: c.domain,
    country: c.country,
    employees: c.employees,
    status: c.status,
    hold_reason: c.hold_reason,
    possible_duplicate_of: c.possible_duplicate_of,
    created_at: c.created_at,
    source_of_record: c.source_of_record,
    collected_on: c.collected_on,
    notes: c.notes,
    contacts: c.contacts,
  });

  return [
    http.get("*/api/dashboard/summary", () => {
      const denied = allowed(ALL, "see the counts");
      if (denied) return denied;
      ensureSeed(db);
      const companies_by_status = Object.fromEntries(CompanyStatus.options.map((s) => [s, db.companies.filter((c) => c.status === s).length]));
      return HttpResponse.json({
        companies_by_status,
        companies_total: db.companies.length,
        holds_open: db.companies.filter((c) => c.status === "ON_HOLD").length,
        research_active: db.runs.filter((r) => ACTIVE_RUN_STATUSES.includes(r.status)).length,
        as_of: new Date().toISOString(),
      });
    }),
    http.get("*/api/companies", ({ request }) => {
      const denied = allowed(ALL, "see companies");
      if (denied) return denied;
      ensureSeed(db);
      const url = new URL(request.url);
      const q = CompanyListQuery.safeParse(Object.fromEntries(url.searchParams));
      if (!q.success) return fail(400, "VALIDATION_FAILED", "Check the highlighted fields.", { form: q.error.issues[0]?.message ?? "Invalid" });
      const { status, page, page_size } = q.data;
      const needle = (q.data.q ?? "").toLowerCase();
      const hits = db.companies.filter((c) => (!status || c.status === status) && (!needle || c.name.toLowerCase().includes(needle) || c.domain.includes(needle)));
      const slice = hits.slice((page - 1) * page_size, page * page_size);
      return HttpResponse.json({ companies: slice.map(summary), total: hits.length, page, page_size });
    }),
    http.post("*/api/companies/:id/hold", async ({ params, request }) => {
      const denied = allowed(["admin", "reviewer"], "place a hold");
      if (denied) return denied;
      const c = db.companies.find((x) => x.id === params.id);
      if (!c) return fail(404, "NOT_FOUND", "We could not find that.");
      const parsed = HoldInput.safeParse(await request.json().catch(() => ({})));
      if (!parsed.success) return fail(400, "VALIDATION_FAILED", "Check the highlighted fields.", { note: parsed.error.issues[0]?.message ?? "Invalid note" });
      if (FINAL_BLOCKING_STATUSES.includes(c.status)) return fail(409, "CONFLICT", "This company is suppressed, an existing client or a duplicate, so a hold changes nothing.");
      if (c.status === "ON_HOLD") return fail(409, "CONFLICT", "This company is already on hold.");
      if (c.status === "RESEARCHING") return fail(409, "CONFLICT", "Research is running for this company. Try again when it finishes.");
      const prior = c.status === "QUEUED" ? "IMPORTED" : c.status;
      if (c.status === "QUEUED") {
        // A queued run is cancelled by the hold (Company choice Q1).
        for (const r of db.runs) {
          if (r.company_id === c.id && ACTIVE_RUN_STATUSES.includes(r.status)) {
            r.status = "CANCELLED";
            r.ended_at = new Date().toISOString();
            r.message = "Research was cancelled because the company was put on hold.";
          }
        }
      }
      metaOf(db)[c.id] = { placed_by: "you", placed_at: new Date().toISOString(), prior };
      c.status = "ON_HOLD";
      c.hold_reason = "MANUAL";
      saveMockDb();
      return HttpResponse.json(detail(c));
    }),
    http.delete("*/api/companies/:id/hold", ({ params }) => {
      const denied = allowed(["admin", "reviewer"], "release a hold");
      if (denied) return denied;
      const c = db.companies.find((x) => x.id === params.id);
      if (!c) return fail(404, "NOT_FOUND", "We could not find that.");
      if (c.status !== "ON_HOLD") return fail(409, "CONFLICT", "This company is not on hold.");
      const meta = metaOf(db);
      c.status = c.hold_reason === "MANUAL" && meta[c.id] ? meta[c.id].prior : "IMPORTED";
      c.hold_reason = null;
      delete meta[c.id];
      saveMockDb();
      return HttpResponse.json(detail(c));
    }),
  ];
}
