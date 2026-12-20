import { describe, expect, it } from "vitest";
import { renamedAfterSearch } from "./find-hold";

const renames = [{ company_id: "c1", at: "2026-12-20T12:00:00Z" }];

describe("a company rename lifts the hold of an older finished search", () => {
  it("a search that finished before the rename no longer holds", () => {
    expect(renamedAfterSearch(renames, "c1", "2026-12-20T09:39:00Z")).toBe(true);
  });
  it("a search that finished after the rename, another company, or no finish time still holds", () => {
    expect(renamedAfterSearch(renames, "c1", "2026-12-20T13:00:00Z")).toBe(false);
    expect(renamedAfterSearch(renames, "c2", "2026-12-20T09:39:00Z")).toBe(false);
    expect(renamedAfterSearch(renames, "c1", null)).toBe(false);
    expect(renamedAfterSearch([], "c1", "2026-12-20T09:39:00Z")).toBe(false);
  });
  it("compares instants, not text (different time formats)", () => {
    expect(renamedAfterSearch([{ company_id: "c1", at: "2026-12-20T12:00:00.500+00:00" }], "c1", "2026-12-20T12:00:00Z")).toBe(true);
  });
});
