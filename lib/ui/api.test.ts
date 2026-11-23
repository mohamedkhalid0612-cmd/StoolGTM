import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { setupServer } from "msw/node";
import { http, HttpResponse } from "msw";
import { api, ApiClientError, setApiBaseUrl, setUnauthenticatedHandler } from "./api";
import { createHandlers } from "./mocks/handlers";
import { createMockDb } from "./mocks/state";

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
  db.icpVersions = [];
});

const icp = { industries: ["Logistics"], countries: ["GB"], employees_min: 20, employees_max: 500, signals: ["expansion" as const], exclusions: [], freshness_months: 12 };

describe("api client against the contract", () => {
  it("validates /api/me with the contract schema", async () => {
    const me = await api.me();
    expect(me.org.name).toBe(db.orgName);
    expect(me.roles).toContain("admin");
  });

  it("rejects a response that does not match the contract", async () => {
    server.use(http.get("*/api/me", () => HttpResponse.json({ user: { id: "x" } })));
    await expect(api.me()).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
  });

  it("returns ORG_NOT_FOUND for a signed-in user without an organization", async () => {
    db.hasOrg = false;
    await expect(api.me()).rejects.toMatchObject({ status: 404, code: "ORG_NOT_FOUND" });
  });

  it("calls the unauthenticated handler on 401 (expired session, T-M1-04)", async () => {
    db.signedIn = false;
    const handler = vi.fn();
    setUnauthenticatedHandler(handler);
    await expect(api.me()).rejects.toMatchObject({ status: 401, code: "UNAUTHENTICATED" });
    expect(handler).toHaveBeenCalledOnce();
    setUnauthenticatedHandler(null);
  });

  it("treats another organization's record as a plain 404 with no leaked detail", async () => {
    server.use(http.patch("*/api/members/:id", () => HttpResponse.json({ error: { code: "NOT_FOUND", message: "We could not find that." } }, { status: 404 })));
    const err = await api.updateRoles("u_other_org", { roles: ["reviewer"] }).catch((e) => e);
    expect(err).toBeInstanceOf(ApiClientError);
    expect(err.status).toBe(404);
    expect(err.message).toBe("We could not find that.");
  });

  it("surfaces 403 for a non-admin and never invents data", async () => {
    db.roles = ["researcher"];
    await expect(api.listMembers()).rejects.toMatchObject({ status: 403, code: "FORBIDDEN" });
  });

  it("falls back to a safe message when an error body is not an ApiError", async () => {
    server.use(http.get("*/api/icp", () => new HttpResponse("<html>boom</html>", { status: 500 })));
    const err = await api.getIcp().catch((e) => e);
    expect(err.code).toBe("INTERNAL");
    expect(err.message).not.toContain("boom");
  });

  it("reports a network failure in plain English", async () => {
    server.use(http.get("*/api/icp", () => HttpResponse.error()));
    await expect(api.getIcp()).rejects.toMatchObject({ code: "NETWORK" });
  });

  it("creates a new ICP version on every save (FR-ICP-3, AC01 UI side)", async () => {
    expect((await api.getIcp()).current).toBeNull();
    const v1 = await api.saveIcp(icp);
    const v2 = await api.saveIcp({ ...icp, employees_min: 50 });
    expect([v1.version, v2.version]).toEqual([1, 2]);
    const state = await api.getIcp();
    expect(state.current?.version).toBe(2);
    expect(state.versions.map((v) => v.version)).toEqual([2, 1]);
  });

  it("returns field-level errors for an invalid ICP", async () => {
    const err = await api.saveIcp({ ...icp, industries: [] }).catch((e) => e);
    expect(err.code).toBe("VALIDATION_FAILED");
    expect(err.fields.industries).toBeTruthy();
  });

  it("removes a member with a 204", async () => {
    await expect(api.removeMember("u_2")).resolves.toBeUndefined();
    const { members } = await api.listMembers();
    expect(members.find((m) => m.user_id === "u_2")).toBeUndefined();
  });
});
