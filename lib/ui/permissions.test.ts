import { describe, expect, it } from "vitest";
import { can } from "./permissions";

describe("can (CR-012 decision 12)", () => {
  it("lets admins and researchers import and research", () => {
    expect(can(["admin"], "import")).toBe(true);
    expect(can(["researcher"], "import")).toBe(true);
    expect(can(["researcher"], "research")).toBe(true);
    expect(can(["reviewer"], "import")).toBe(false);
    expect(can(["reviewer"], "research")).toBe(false);
  });

  it("lets admins and reviewers review (holds, conflicts)", () => {
    expect(can(["admin"], "review")).toBe(true);
    expect(can(["reviewer"], "review")).toBe(true);
    expect(can(["researcher"], "review")).toBe(false);
  });

  it("keeps Members and the other admin tasks for admins", () => {
    expect(can(["admin"], "admin")).toBe(true);
    expect(can(["researcher", "reviewer"], "admin")).toBe(false);
  });

  it("combines several roles", () => {
    expect(can(["reviewer", "researcher"], "import")).toBe(true);
    expect(can(["reviewer", "researcher"], "review")).toBe(true);
  });

  it("grants nothing without roles", () => {
    expect(can([], "import")).toBe(false);
    expect(can(null, "review")).toBe(false);
    expect(can(undefined, "admin")).toBe(false);
  });
});
