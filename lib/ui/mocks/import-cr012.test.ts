import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { setupServer } from "msw/node";
import { api, ApiClientError, setApiBaseUrl } from "../api";
import { createHandlers } from "./handlers";
import { applyImportCr012Seed } from "./import-cr012";
import { createMockDb } from "./state";

const db = createMockDb({ signedIn: true });
const server = setupServer(...createHandlers(db));

beforeAll(() => {
  setApiBaseUrl("http://localhost:3000");
  server.listen({ onUnhandledRequest: "error" });
});
afterEach(() => server.resetHandlers());
afterAll(() => server.close());
beforeEach(() => {
  Object.assign(db, createMockDb({ signedIn: true }));
});

describe("CR-012 sample sets for Import, Lists and Members", () => {
  it("does nothing for a name that is not its own", () => {
    expect(applyImportCr012Seed(db, "m2")).toBe(false);
    expect(applyImportCr012Seed(db, "")).toBe(false);
  });

  it("imported-companies: a finished import with every kind of row", () => {
    expect(applyImportCr012Seed(db, "imported-companies")).toBe(true);
    expect(db.imports).toHaveLength(1);
    expect(db.imports[0].counts).toMatchObject({ accepted: 6, rejected_invalid: 1, duplicate: 1, suppressed: 1, blocked_existing_client: 1, on_hold: 2 });
  });

  it("import-states: adds a failed and a not-finished import, once", () => {
    applyImportCr012Seed(db, "import-states");
    applyImportCr012Seed(db, "import-states");
    expect(db.imports.map((i) => i.status).sort()).toEqual(["completed", "failed", "processing"]);
  });

  it("full-holds-and-lists: 58 do-not-contact and 33 existing-client entries, kept when applied twice", () => {
    applyImportCr012Seed(db, "full-holds-and-lists");
    applyImportCr012Seed(db, "full-holds-and-lists");
    expect(db.suppression).toHaveLength(58);
    expect(db.clients).toHaveLength(33);
    expect(db.suppression.some((e) => e.type === "email")).toBe(true);
    expect(db.clients.every((e) => e.type === "domain")).toBe(true);
    expect(new Set(db.suppression.map((e) => e.id)).size).toBe(58);
  });

  it("many-members: enough people for three rows of cards, with the signed-in person among them", () => {
    applyImportCr012Seed(db, "many-members");
    expect(db.members.length).toBeGreaterThanOrEqual(7);
    expect(db.members.some((m) => m.user_id === db.user.id)).toBe(true);
    expect(db.members.some((m) => m.status === "invited")).toBe(true);
  });

  it("last-admin: exactly one active admin", () => {
    applyImportCr012Seed(db, "last-admin");
    expect(db.members.filter((m) => m.status === "active" && m.roles.includes("admin"))).toHaveLength(1);
  });
});

describe("the last-admin rule in the preview (as in the real app)", () => {
  beforeEach(() => {
    applyImportCr012Seed(db, "last-admin");
  });

  it("refuses to take the Admin role from the only admin", async () => {
    const err = await api.updateRoles("u_1", { roles: ["researcher"] }).catch((e) => e);
    expect(err).toBeInstanceOf(ApiClientError);
    expect(err.status).toBe(409);
    expect(err.message).toBe("An organization must keep at least one admin.");
    expect(db.members[0].roles).toContain("admin");
  });

  it("refuses to remove the only admin", async () => {
    const err = (await api.removeMember("u_1").catch((e: unknown) => e)) as ApiClientError;
    expect(err).toBeInstanceOf(ApiClientError);
    expect(err.status).toBe(409);
    expect(db.members.some((m) => m.user_id === "u_1")).toBe(true);
  });

  it("still lets the admin keep the role and change the others", async () => {
    await expect(api.updateRoles("u_1", { roles: ["admin"] })).resolves.toMatchObject({ roles: ["admin"] });
    await expect(api.updateRoles("u_2", { roles: ["reviewer"] })).resolves.toMatchObject({ roles: ["reviewer"] });
    await expect(api.removeMember("u_2")).resolves.toBeUndefined();
  });

  it("allows it once a second active admin exists", async () => {
    await api.updateRoles("u_2", { roles: ["admin"] });
    await expect(api.updateRoles("u_1", { roles: ["researcher"] })).resolves.toMatchObject({ roles: ["researcher"] });
  });

  it("leaves the ordinary errors alone for someone who is not an admin", async () => {
    db.roles = ["researcher"];
    const err = await api.updateRoles("u_1", { roles: ["researcher"] }).catch((e) => e);
    expect(err.status).toBe(403);
  });
});
