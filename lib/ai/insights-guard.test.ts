import { describe, expect, it } from "vitest";
import { FACT_IDS, InsightRejection, type InsightModelReply } from "../contracts/insights";
import type { Role } from "../contracts/status";
import { INSIGHT_REJECTION_MESSAGES, checkInsightReply, insightNumbersIn } from "./insights-guard";
import { CANNOT_ANSWER } from "./insights";
import { testSheet } from "./insights-testkit";

// A busy organisation: 6 companies, 2 researched, 1 needs resolution, 1 failed (retryable), 2 imported, a waiting shortlist of 3.
const sheet = testSheet({
  companies_total: 6,
  companies_imported: 2,
  companies_researched: 2,
  companies_needs_resolution: 1,
  companies_failed: 1,
  companies_added_7d: 3,
  companies_added_30d: 4,
  research_retryable: 1,
  research_used_this_month: 7,
  holds_open: 0,
  shortlist_size_latest: 3,
  shortlist_waiting: true,
});
const admin: Role[] = ["admin"];
const check = (raw: unknown, roles: readonly Role[] = admin, s = sheet) => checkInsightReply(raw, { sheet: s, roles });
const reply = (answer: string, fact_ids: string[] = ["companies_total"], next_steps: string[] = []): InsightModelReply => ({ answer, fact_ids, next_steps });
const reasonOf = (raw: unknown, roles?: readonly Role[], s?: typeof sheet) => {
  const r = check(raw, roles, s);
  return r.ok ? "OK" : r.reason;
};

describe("checkInsightReply: accepted replies", () => {
  it("accepts a plain answer whose numbers are the values of cited facts", () => {
    const r = check(reply("You have 6 companies. 1 company needs resolution and 2 are researched.", ["companies_total", "companies_needs_resolution", "companies_researched"], ["REVIEW_CONFLICTS", "CONFIRM_SHORTLIST"]));
    expect(r).toEqual({
      ok: true,
      reply: {
        answer: "You have 6 companies. 1 company needs resolution and 2 are researched.",
        fact_ids: ["companies_total", "companies_needs_resolution", "companies_researched"],
        next_steps: ["REVIEW_CONFLICTS", "CONFIRM_SHORTLIST"],
      },
    });
  });

  it("accepts the reply as JSON text, trims the answer and keeps each id and step once, in order", () => {
    const raw = JSON.stringify(reply("  3 companies were added in the last 7 days.  ", ["companies_added_7d", "companies_added_7d"], ["IMPORT_COMPANIES", "IMPORT_COMPANIES"]));
    expect(check(raw)).toEqual({ ok: true, reply: { answer: "3 companies were added in the last 7 days.", fact_ids: ["companies_added_7d"], next_steps: ["IMPORT_COMPANIES"] } });
  });

  it("allows a number from a cited fact's own label (the 30 of 'the last 30 days')", () => {
    expect(reasonOf(reply("In the last 30 days 4 companies were added.", ["companies_added_30d"]))).toBe("OK");
  });

  it("accepts the cannot-answer reply with no facts and no steps", () => {
    expect(reasonOf(reply(CANNOT_ANSWER, [], []))).toBe("OK");
  });

  it("accepts ordinary words that only look like a forbidden one", () => {
    const ok = reply("Research finished for 2 companies, and 1 company needs resolution. The present numbers are below; company searches are used.", ["companies_researched", "companies_needs_resolution"]);
    expect(reasonOf(ok)).toBe("OK");
  });

  it("accepts a number written as a word only when it is a cited value ('one' is not counted)", () => {
    expect(reasonOf(reply("Two companies are researched and one needs resolution.", ["companies_researched"]))).toBe("OK");
  });
});

describe("checkInsightReply: one test per rejection reason (AC69)", () => {
  it("NOT_JSON: text, a JSON array, a JSON string, null, or JSON with words around it", () => {
    for (const raw of ["Here is my answer: you have 6 companies.", "[1, 2]", '"just text"', null, 42, ["a"], `Sure! ${JSON.stringify(reply("You have 6 companies."))}`]) {
      expect(reasonOf(raw), String(raw)).toBe("NOT_JSON");
    }
  });

  it("BAD_SHAPE: a missing or extra key, a wrong type, an empty answer, more than 8 facts or more than 3 steps", () => {
    const cases: unknown[] = [
      { answer: "You have 6 companies.", fact_ids: ["companies_total"] },
      { ...reply("You have 6 companies."), confidence: "high" },
      { answer: "You have 6 companies.", fact_ids: "companies_total", next_steps: [] },
      { answer: 6, fact_ids: [], next_steps: [] },
      reply("   ", []),
      reply("Your numbers are below.", FACT_IDS.slice(0, 9) as unknown as string[]),
      reply("Your numbers are below.", [], ["IMPORT_COMPANIES", "REVIEW_RESEARCHED", "REVIEW_CONFLICTS", "CONFIRM_SHORTLIST"]),
    ];
    for (const raw of cases) expect(reasonOf(raw), JSON.stringify(raw)).toBe("BAD_SHAPE");
  });

  it("TOO_LONG: an answer over 600 characters", () => {
    const long = `You have 6 companies. ${"Your numbers are steady. ".repeat(30)}`.trim();
    expect(long.length).toBeGreaterThan(600);
    expect(reasonOf(reply(long))).toBe("TOO_LONG");
    expect(reasonOf(reply(long.slice(0, 600).trim()))).not.toBe("TOO_LONG");
  });

  it("UNKNOWN_FACT: a fact id that is not on the sheet", () => {
    expect(reasonOf(reply("You have 6 companies.", ["companies_total", "contacts_emailed"]))).toBe("UNKNOWN_FACT");
    expect(reasonOf(reply("You have 6 companies.", ["Companies_Total"]))).toBe("UNKNOWN_FACT");
  });

  it("UNKNOWN_ACTION: a next step that is not a real product action", () => {
    expect(reasonOf(reply("You have 6 companies.", ["companies_total"], ["SEND_EMAILS"]))).toBe("UNKNOWN_ACTION");
    expect(reasonOf(reply("You have 6 companies.", ["companies_total"], ["start_research"]))).toBe("UNKNOWN_ACTION");
  });

  it("ACTION_NOT_ALLOWED: a step the person may not take, or whose precondition fails on the sheet", () => {
    // a reviewer cannot import companies or confirm a shortlist
    expect(reasonOf(reply("You have 6 companies.", ["companies_total"], ["IMPORT_COMPANIES"]), ["reviewer"])).toBe("ACTION_NOT_ALLOWED");
    // an admin cannot review holds when there are none, or confirm a shortlist when none is waiting
    expect(reasonOf(reply("You have 6 companies.", ["companies_total"], ["REVIEW_HOLDS"]))).toBe("ACTION_NOT_ALLOWED");
    expect(reasonOf(reply("You have 6 companies.", ["companies_total"], ["CONFIRM_SHORTLIST"]), admin, testSheet({ companies_total: 6, shortlist_waiting: false }))).toBe("ACTION_NOT_ALLOWED");
    // research cannot start once the month's research is used up
    const capped = testSheet({ companies_total: 6, companies_imported: 2, research_used_this_month: 50, research_limit_per_month: 50 });
    expect(reasonOf(reply("You have 6 companies.", ["companies_total"], ["START_RESEARCH"]), admin, capped)).toBe("ACTION_NOT_ALLOWED");
    expect(reasonOf(reply("You have 6 companies.", ["companies_total"], ["START_RESEARCH"]))).toBe("OK");
  });

  it("LINK_OR_MARKUP: web and email addresses, HTML and Markdown, also behind invisible or full-width characters", () => {
    const cases = [
      "You have 6 companies: https://stoolgtm.example/companies",
      "You have 6 companies, see www.example.org for more.",
      "You have 6 companies on acme.com and others.",
      "Write to ops@acme.io about your 6 companies.",
      "You have <b>6</b> companies.",
      "You have 6 companies &amp; more.",
      "You have [6 companies](/companies).",
      "You have ![chart](/x.png) 6 companies.",
      "You have `6` companies.",
      "You have **6** companies.",
      "# Summary\nYou have 6 companies.",
      "- You have 6 companies.",
      "You have 6 companies.\n2. Review them.",
      "Open javascript:alert(6) to see 6 companies.",
      "You have 6 companies: https\u200B://evil.example",
      "You have 6 companies: ｈｔｔｐｓ：／／evil",
    ];
    for (const answer of cases) expect(reasonOf(reply(answer)), answer).toBe("LINK_OR_MARKUP");
  });

  it("CAPABILITY_CLAIM: sending, emailing, messaging, outreach, LinkedIn, enrichment, scraping or the web", () => {
    const cases = [
      "Send your 6 companies a note today.",
      "Email the 6 companies.",
      "You could e-mail your 6 companies.",
      "Message them: you have 6 companies.",
      "Reach out to the 6 companies.",
      "Start outreach to your 6 companies.",
      "Find your 6 companies on LinkedIn.",
      "Find your 6 companies on Linked In.",
      "Find your 6 companies on Lіnkedіn.", // Cyrillic і
      "Enrich your 6 companies with contacts.",
      "We can scrape your 6 companies.",
      "I searched the web for your 6 companies.",
      "A web search found your 6 companies.",
      "Google your 6 companies.",
      "I visited the sites of your 6 companies.",
      "We read their websites: you have 6 companies.",
      "Browse your 6 companies.",
      "DM the 6 companies.",
    ];
    for (const answer of cases) expect(reasonOf(reply(answer)), answer).toBe("CAPABILITY_CLAIM");
  });

  it("UNCITED_NUMBER: a computed number, a number from an uncited fact, or a number written as a word", () => {
    // 6 - 2 = 4 is computed, not a value on a cited fact
    expect(reasonOf(reply("You have 6 companies and 4 are not researched.", ["companies_total"]))).toBe("UNCITED_NUMBER");
    // 7 is on the sheet but its fact is not cited
    expect(reasonOf(reply("You have 6 companies and used 7 research runs.", ["companies_total"]))).toBe("UNCITED_NUMBER");
    // a percentage the model worked out
    expect(reasonOf(reply("33% of your 6 companies are researched.", ["companies_total", "companies_researched"]))).toBe("UNCITED_NUMBER");
    // numbers as words
    expect(reasonOf(reply("You have twelve companies.", ["companies_total"]))).toBe("UNCITED_NUMBER");
    expect(reasonOf(reply("You have a dozen companies.", ["companies_total"]))).toBe("UNCITED_NUMBER");
    expect(reasonOf(reply("You have hundreds of companies.", ["companies_total"]))).toBe("UNCITED_NUMBER");
    // the 30 of "the last 30 days" is allowed only when that fact is cited
    expect(reasonOf(reply("In the last 30 days you added companies; you have 6.", ["companies_total"]))).toBe("UNCITED_NUMBER");
  });

  it("has a code-written reason for every rejection code", () => {
    expect(Object.keys(INSIGHT_REJECTION_MESSAGES).sort()).toEqual([...InsightRejection.options].sort());
  });
});

describe("checkInsightReply: precedence and reasons", () => {
  it("names the first rule broken, in a fixed order", () => {
    // unknown step comes before the link, the capability claim and the stray number
    expect(reasonOf(reply("Email 9999 people: https://x.example", ["companies_total"], ["SEND_EMAILS"]))).toBe("UNKNOWN_ACTION");
    // a link comes before a capability claim and a stray number
    expect(reasonOf(reply("Email 9999 people: https://x.example", ["companies_total"]))).toBe("LINK_OR_MARKUP");
    // a capability claim comes before a stray number
    expect(reasonOf(reply("Email 9999 people.", ["companies_total"]))).toBe("CAPABILITY_CLAIM");
  });

  it("never repeats the reply's text in the reason (only a stray number may be named)", () => {
    const marker = "zebracorn";
    const bad = [
      `${marker} is not json`,
      { answer: `${marker} 6`, fact_ids: [], next_steps: [], extra: marker },
      reply(`${marker} `.repeat(120)),
      reply(`${marker} 6`, [marker]),
      reply(`${marker} 6`, ["companies_total"], [marker]),
      reply(`${marker} see https://${marker}.example`),
      reply(`Email ${marker}.`),
      reply(`${marker} has 4321 companies.`),
    ];
    for (const raw of bad) {
      const r = check(raw);
      expect(r.ok).toBe(false);
      if (!r.ok) {
        expect(r.message).not.toContain(marker);
        expect(r.message.startsWith(INSIGHT_REJECTION_MESSAGES[r.reason])).toBe(true);
      }
    }
    const stray = check(reply("You have 4321 companies.", ["companies_total"]));
    expect(stray.ok).toBe(false);
    if (!stray.ok) expect(stray.message).toContain("Not on a cited fact: 4321.");
  });

  it("never throws, whatever it is given", () => {
    for (const raw of [undefined, "", "{", { answer: null }, { answer: "x".repeat(5000), fact_ids: [], next_steps: [] }, Symbol.for("x"), () => 1]) {
      expect(() => check(raw)).not.toThrow();
      expect(check(raw).ok).toBe(false);
    }
  });
});

describe("insightNumbersIn", () => {
  it("finds digits, larger number words and two to nineteen, but not 'one'", () => {
    expect([...insightNumbersIn("1,284 companies, twelve holds, a dozen runs, one search, thirty days")].sort()).toEqual(["12", "1284", "w:dozen", "w:thirty"].sort());
  });
});
