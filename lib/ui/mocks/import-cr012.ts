/**
 * CR-012 preview additions for the Import, Lists and Members pages (mock mode only; never in the live product).
 *
 * - `importCr012Handlers`: the real app's last-admin rule for role changes and removals ("An organization must keep at least
 *   one admin.", lib/server/services.ts), which the older mock did not enforce. Registered first in `createHandlers`; it answers only
 *   when the rule applies and otherwise lets the existing handler run.
 * - `applyImportCr012Seed`: the plain sample-set names of the App frame board (row 11) that concern these pages, picked with
 *   `?mock-seed=`. Every seed is safe to apply twice (the preview runs the set-up again on every load).
 *
 *   ?mock-seed=empty-organisation     nothing imported yet: every empty state
 *   ?mock-seed=imported-companies     a finished import with every kind of row, plus one entry on each list
 *   ?mock-seed=import-states          as imported-companies, with a failed import and one still processing (extra, for Earlier imports)
 *   ?mock-seed=full-holds-and-lists   58 do-not-contact and 33 existing-client entries (the lists half; holds are seeded by the Holds page)
 *   ?mock-seed=many-members           eight people: three rows of member cards
 *   ?mock-seed=last-admin             one active admin, who cannot lose the Admin role or be removed
 */
import { http, HttpResponse } from "msw";
import { UpdateRolesInput } from "@/lib/contracts/org";
import type { ListEntry } from "@/lib/contracts/company";
import type { Member } from "@/lib/contracts/org";
import { normalizeRoles, wouldLeaveNoAdmin } from "@/lib/domain/roles";
import { seedM2 } from "./intake";
import type { MockDb } from "./state";

const LAST_ADMIN_MESSAGE = "An organization must keep at least one admin.";

function conflict() {
  return HttpResponse.json({ error: { code: "CONFLICT", message: LAST_ADMIN_MESSAGE } }, { status: 409 });
}

/** True when the caller may use the members routes at all; otherwise the normal handler answers (401, 404, 403). */
const mayManage = (db: MockDb) => db.signedIn && db.hasOrg && db.roles.includes("admin");

export function importCr012Handlers(db: MockDb) {
  return [
    http.patch("*/api/members/:userId", async ({ request, params }) => {
      if (!mayManage(db)) return undefined;
      const parsed = UpdateRolesInput.safeParse(await request.clone().json().catch(() => null));
      if (!parsed.success) return undefined; // the normal handler explains what is wrong
      return wouldLeaveNoAdmin(db.members, String(params.userId), normalizeRoles(parsed.data.roles)) ? conflict() : undefined;
    }),
    http.delete("*/api/members/:userId", ({ params }) => {
      if (!mayManage(db)) return undefined;
      return wouldLeaveNoAdmin(db.members, String(params.userId), null) ? conflict() : undefined;
    }),
  ];
}

// ---- Sample data ----------------------------------------------------------------------------------------------------

const DAY = 24 * 60 * 60 * 1000;
const iso = (daysAgo: number, hour = 9) => new Date(Date.UTC(2026, 11, 8, hour) - daysAgo * DAY).toISOString();

const WORDS = ["wrenfield", "harbor", "brightfield", "quayside", "northgate", "lakeside", "atlas", "ostrava", "redwood", "cobalt", "tamsworth", "holtby", "ashby", "pennine", "marlow", "kestrel", "fenwick", "oakham", "thornbury", "calder", "ludlow", "severn", "alder", "bramley", "carrow", "dunmore", "elmstead", "foxley", "garrow"];
const KINDS = ["pack", "freight", "foods", "supply", "tools", "dairy", "metals", "retail", "logistics", "haulage", "cold", "mill"];
const REASONS = ["Asked not to be contacted", "Replied to stop", "Competitor", "Legal request", "Former employer", null, null];

const domainAt = (i: number) => `${WORDS[i % WORDS.length]}${KINDS[(i * 7) % KINDS.length]}.example`;

function suppressionEntries(count: number): ListEntry[] {
  return Array.from({ length: count }, (_, i): ListEntry => {
    const email = i % 4 === 3;
    return {
      id: `sup_${i + 1}`,
      type: email ? "email" : "domain",
      value: email ? `${WORDS[(i * 3) % WORDS.length]}.${KINDS[i % KINDS.length]}@${domainAt(i + 5)}` : domainAt(i),
      reason: REASONS[i % REASONS.length],
      added_at: iso(i * 1.5 + 1, 8 + (i % 9)),
    };
  });
}

function clientEntries(count: number): ListEntry[] {
  return Array.from({ length: count }, (_, i): ListEntry => ({
    id: `cl_${i + 1}`,
    type: "domain",
    value: domainAt(i + 11),
    reason: i % 3 === 0 ? "Existing client since 2024" : null,
    added_at: iso(i * 2 + 2, 10 + (i % 7)),
  }));
}

const BOARD_ORG = "Acme Research Ltd";

/** The member sets are applied once; later changes made in the preview are kept when the page is opened again. */
const hasBoardMembers = (db: MockDb) => db.members.some((m) => m.email.endsWith("@acme.example"));

function boardMembers(): Member[] {
  return [
    { user_id: "u_1", email: "asha@acme.example", roles: ["admin", "researcher", "reviewer"], status: "active" },
    { user_id: "u_2", email: "daniel@acme.example", roles: ["researcher"], status: "active" },
    { user_id: "u_3", email: "tom@acme.example", roles: ["reviewer"], status: "active" },
    { user_id: "u_4", email: "meera@acme.example", roles: ["reviewer"], status: "invited" },
  ];
}

function manyMembers(): Member[] {
  const people: [string, Member["roles"], Member["status"]][] = [
    ["asha", ["admin", "researcher", "reviewer"], "active"],
    ["daniel", ["researcher"], "active"],
    ["tom", ["reviewer"], "active"],
    ["meera", ["reviewer"], "invited"],
    ["priya", ["researcher", "reviewer"], "active"],
    ["jonas", ["researcher"], "active"],
    ["leila", ["admin"], "active"],
    ["owen", ["reviewer"], "invited"],
  ];
  return people.map(([name, roles, status], i) => ({ user_id: `u_${i + 1}`, email: `${name}@acme.example`, roles: [...roles], status }));
}

/** Adds a failed and a still-processing import to what `seedM2` made (Import choice S1: every status has words). */
function addImportStates(db: MockDb) {
  if (db.imports.some((i) => i.status !== "completed")) return;
  const zero = { total: 0, accepted: 0, rejected_invalid: 0, duplicate: 0, suppressed: 0, blocked_existing_client: 0, on_hold: 0 };
  db.imports.push(
    { id: "imp_failed", file_name: "partner-list-oct.csv", status: "failed", counts: zero, attested_at: iso(30), created_at: iso(30), rows: [] },
    { id: "imp_processing", file_name: "expo-follow-ups.csv", status: "processing", counts: zero, attested_at: iso(0, 7), created_at: iso(0, 7), rows: [] },
  );
}

/** True when `seed` was one of this file's sets (the caller then saves the mock state and stops). */
export function applyImportCr012Seed(db: MockDb, seed: string): boolean {
  switch (seed) {
    case "empty-organisation":
      return true;
    case "imported-companies":
      seedM2(db);
      return true;
    case "import-states":
      seedM2(db);
      addImportStates(db);
      return true;
    case "full-holds-and-lists":
      if (db.suppression.length < 10) db.suppression = suppressionEntries(58);
      if (db.clients.length < 10) db.clients = clientEntries(33);
      return true;
    case "many-members":
      if (!hasBoardMembers(db)) {
        db.orgName = BOARD_ORG;
        db.user = { id: "u_1", email: "asha@acme.example" };
        db.members = manyMembers();
      }
      return true;
    case "last-admin":
      if (!hasBoardMembers(db)) {
        db.orgName = BOARD_ORG;
        db.user = { id: "u_1", email: "asha@acme.example" };
        db.members = boardMembers();
      }
      return true;
    default:
      return false;
  }
}
