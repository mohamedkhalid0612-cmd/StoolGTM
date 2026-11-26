import { describe, expect, it } from "vitest";
import { decideAccess } from "./guard";
import { nextIcpVersion, toIcpState, type IcpRow } from "./icp";
import { hasAnyRole, normalizeRoles, wouldLeaveNoAdmin } from "./roles";

const criteria = { industries: ["Software"], countries: ["DE"], employees_min: 10, employees_max: 200, signals: [], exclusions: [], freshness_months: 12 };

describe("roles", () => {
  it("admin counts as every role", () => {
    expect(hasAnyRole(["admin"], ["reviewer"])).toBe(true);
    expect(hasAnyRole(["researcher"], ["reviewer"])).toBe(false);
    expect(hasAnyRole(["researcher", "reviewer"], ["reviewer"])).toBe(true);
  });
  it("normalizes roles: stable order, no duplicates", () => {
    expect(normalizeRoles(["reviewer", "admin", "reviewer"])).toEqual(["admin", "reviewer"]);
  });
  it("last-admin invariant", () => {
    const m = [
      { user_id: "a", roles: ["admin" as const], status: "active" as const },
      { user_id: "b", roles: ["researcher" as const], status: "active" as const },
    ];
    expect(wouldLeaveNoAdmin(m, "a", ["researcher"])).toBe(true);
    expect(wouldLeaveNoAdmin(m, "a", null)).toBe(true);
    expect(wouldLeaveNoAdmin(m, "a", ["admin", "reviewer"])).toBe(false);
    expect(wouldLeaveNoAdmin(m, "b", null)).toBe(false);
    const two = [...m, { user_id: "c", roles: ["admin" as const], status: "active" as const }];
    expect(wouldLeaveNoAdmin(two, "a", null)).toBe(false);
    // an invited admin does not count as an active admin
    const invited = [m[0], { user_id: "d", roles: ["admin" as const], status: "invited" as const }];
    expect(wouldLeaveNoAdmin(invited, "a", null)).toBe(true);
  });
});

describe("decideAccess", () => {
  it("matrix", () => {
    expect(decideAccess({ userId: null, roles: null })).toBe("unauthenticated");
    expect(decideAccess({ userId: "u", roles: null })).toBe("org_not_found");
    expect(decideAccess({ userId: "u", roles: ["researcher"] }, ["admin"])).toBe("forbidden");
    expect(decideAccess({ userId: "u", roles: ["admin"] }, ["admin"])).toBe("ok");
    expect(decideAccess({ userId: "u", roles: ["reviewer"] })).toBe("ok");
  });
});

describe("ICP versioning", () => {
  it("numbers versions max + 1", () => {
    expect(nextIcpVersion([])).toBe(1);
    expect(nextIcpVersion([1])).toBe(2);
    expect(nextIcpVersion([3, 1, 2])).toBe(4);
  });
  it("state: newest first, current null when empty", () => {
    expect(toIcpState([])).toEqual({ current: null, draft: null, versions: [] });
    const rows: IcpRow[] = [1, 2].map((v) => ({ id: `id${v}`, version: v, criteria, source: "manual" as const, evidence: [], created_by: null, created_at: "2026-11-24T10:00:00Z" }));
    const s = toIcpState(rows);
    expect(s.current?.version).toBe(2);
    expect(s.versions.map((v) => v.version)).toEqual([2, 1]);
  });
});
