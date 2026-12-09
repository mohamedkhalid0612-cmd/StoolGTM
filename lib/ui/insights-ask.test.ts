import { describe, expect, it } from "vitest";
import { InsightAction } from "@/lib/contracts/insights";
import {
  ACTION_LINKS,
  AI_LABEL,
  ASK_PRESETS,
  INSIGHT_ASKS_PER_DAY,
  INSIGHT_QUESTION_MAX,
  RULES_LABEL,
  checkQuestion,
  factValueText,
  limitMessage,
  pageNameFor,
  sourceLabel,
  usageLine,
  usedWords,
} from "./insights-ask";

describe("Home AI box words and rules (kickoff decision 8, choices A1, Q1)", () => {
  it("offers the three ready-made questions in the board's order", () => {
    expect(ASK_PRESETS.map((p) => p.label)).toEqual(["What next?", "What changed?", "Where is work stuck?"]);
    expect(ASK_PRESETS.map((p) => p.preset)).toEqual(["WHAT_NEXT", "WHAT_CHANGED", "WHERE_STUCK"]);
  });

  it("has a label and a real page for every step an answer may suggest", () => {
    for (const action of InsightAction.options) {
      const link = ACTION_LINKS[action];
      expect(link, action).toBeDefined();
      expect(link.label.length).toBeGreaterThan(0);
      expect(link.href.startsWith("/")).toBe(true);
    }
    expect(Object.keys(ACTION_LINKS).sort()).toEqual([...InsightAction.options].sort());
  });

  it("names the page a link opens", () => {
    expect(pageNameFor("/companies?status=FAILED")).toBe("Companies");
    expect(pageNameFor("/companies")).toBe("Companies");
    expect(pageNameFor("/discover")).toBe("Discover");
    expect(pageNameFor("/holds")).toBe("Holds");
    expect(pageNameFor("/icp")).toBe("ICP");
    expect(pageNameFor("/somewhere-else")).toBe("this page");
  });

  it("shows a fact value as a number with thousands, Yes or No, or 'Not known yet'", () => {
    expect(factValueText({ value: 1284 })).toBe("1,284");
    expect(factValueText({ value: 0 })).toBe("0");
    expect(factValueText({ value: true })).toBe("Yes");
    expect(factValueText({ value: false })).toBe("No");
    expect(factValueText({ value: null })).toBe("Not known yet");
  });

  it("counts the question without its outer spaces against the 300-character limit", () => {
    expect(INSIGHT_QUESTION_MAX).toBe(300);
    expect(checkQuestion("")).toEqual({ length: 0, empty: true, over: false });
    expect(checkQuestion("   ")).toEqual({ length: 0, empty: true, over: false });
    expect(checkQuestion(`  ${"a".repeat(300)}  `)).toEqual({ length: 300, empty: false, over: false });
    expect(checkQuestion("a".repeat(312))).toEqual({ length: 312, empty: false, over: true });
  });

  it("shows how many of the 20 questions are used in every state (choice Q1)", () => {
    expect(INSIGHT_ASKS_PER_DAY).toBe(20);
    expect(usedWords(4)).toBe("4 of 20 questions used in the last 24 hours.");
    expect(usageLine("idle", 4)).toBe("4 of 20 questions used in the last 24 hours. Answers use only your StoolGTM numbers.");
    expect(usageLine("idle", null)).toBe("Answers use only your StoolGTM numbers.");
    expect(usageLine("plain", 20)).toBe("20 of 20 questions used in the last 24 hours.");
    expect(usageLine("plain", null)).toBe("");
    expect(usageLine("answer", 5)).toBe(`${AI_LABEL} · 5 of 20 questions used in the last 24 hours.`);
    expect(usageLine("answer", null)).toBe(AI_LABEL);
  });

  it("says who wrote the answer: AI or the rules (choice A1)", () => {
    expect(sourceLabel("ai")).toBe(AI_LABEL);
    expect(sourceLabel("rules")).toBe(RULES_LABEL);
    expect(usageLine("rules", 6)).toBe(`${RULES_LABEL} · 6 of 20 questions used in the last 24 hours.`);
    expect(RULES_LABEL).toContain("not by AI");
    expect(AI_LABEL).toContain("from your StoolGTM numbers only");
  });

  it("words the limit message with the number", () => {
    expect(limitMessage()).toBe("Your organization has asked 20 questions in the last 24 hours, the most allowed.");
    expect(limitMessage(5)).toContain("5 questions");
  });
});
