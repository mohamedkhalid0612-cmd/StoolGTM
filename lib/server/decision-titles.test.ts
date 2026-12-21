import { describe, expect, it } from "vitest";
import { decisionTitles } from "./autopilot-contact-policy";

describe("who a people search asks for (owner report 2026-12-20: A2B got marketing leaders only)", () => {
  const roles = ["Head of Marketing"];
  it("a startup is searched for founders and the CEO first, whatever the size says", () => {
    const titles = decisionTitles(120, roles, true);
    expect(titles.slice(0, 2)).toEqual(expect.arrayContaining(["founder", "ceo"]));
    expect(decisionTitles(null, roles, true)[0]).toBe("founder");
  });
  it("a company that is not a startup keeps the size rule", () => {
    expect(decisionTitles(120, roles)).not.toContain("founder");
    expect(decisionTitles(30, roles)[0]).toBe("founder");
  });
});
