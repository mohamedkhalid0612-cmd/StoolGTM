/**
 * Draft validator rule V7, no false familiarity (CR-015 phase D, kickoff decision 12 and "Phase D design" D7). It runs ONLY for a follow-up (`ctx.followUp`).
 * One group per kind of claim (REPLY, CALL, AGREEMENT, SAID, SEVERAL_MESSAGES, RELATIONSHIP, SEEN): wording that must FAIL (rule V7, the right sentence, a plain message that never
 * repeats the text) and the honest wording that must PASS: a false rejection of an honest reference to the ONE message that was sent is a defect as much as a false pass.
 * Also: the rule is off for a first message (the existing results are identical with the flag off), the quoted fact text of a sentence is stripped before it is checked, and it
 * runs on the subject too.
 */
import { describe, expect, it } from "vitest";
import type { DraftOfferContext, DraftProposal, DraftSegment, DraftValidatorFact } from "@/lib/contracts";
import { DRAFT_FIXTURES } from "@/lib/ai/draft-mock";
import { createMockDraftGenerator } from "@/lib/ai/draft-mock";
import { FAMILIARITY_GROUPS, FAMILIARITY_RULES, findFalseFamiliarity, validateDraft, withoutQuotedRuns, type DraftValidationContext, type FamiliarityGroup } from "./draft-validator";

const TODAY = "2026-12-15";
const OFFER: DraftOfferContext = {
  kind: "NO_BRAINER_B",
  name: "Free appointment reminder audit",
  headline: "See where your dental clinic loses appointments before you commit",
  description: "We review how your clinic confirms and reminds patients about appointments and write down what to fix. The audit is free and takes about 30 minutes.",
  cta: "Book a short call",
};
const CTX: DraftValidationContext = { companyName: "Olivestouch Dental", offers: [OFFER], today: TODAY, freshnessMonths: 12, followUp: true };

const fact = (id: string, claim: string, snippet: string, extra: Partial<DraftValidatorFact> = {}): DraftValidatorFact => ({ id, label: "VERIFIED_SOURCE", claim, snippet, ...extra });
const F_OFFICE = fact("f2", "Olivestouch Dental opened a second practice in Munich in March 2026", "In March 2026 we opened our second practice in Munich.", { published_on: "2026-11-15" });
const F_CALL = fact("f3", "Olivestouch Dental offers a call back service", "Our team will give you a call back and our last meeting notes are on the blog.", { published_on: "2026-11-20" });
const FACTS = [F_OFFICE, F_CALL];

const st = (text: string, ...ids: string[]): DraftSegment => ({ type: "statement", text, fact_ids: ids });
const q = (text: string, ...ids: string[]): DraftSegment => ({ type: "question", text, fact_ids: ids });
const me = (text: string): DraftSegment => ({ type: "sender_statement", text, fact_ids: [] });

const SUBJECT = "A short follow-up to my earlier note";
const BASE: DraftSegment[] = [q("Could you take a quick look at my earlier note?"), st("You opened a second practice in Munich in March 2026.", "f2"), me("We review how your clinic confirms and reminds patients about appointments."), me(OFFER.cta + ".")];
const run = (segments: DraftSegment[], opts: { subject?: string; ctx?: Partial<DraftValidationContext>; facts?: DraftValidatorFact[] } = {}) =>
  validateDraft({ subject: opts.subject ?? SUBJECT, segments } as DraftProposal, opts.facts ?? FACTS, { ...CTX, ...opts.ctx });
const v7 = (segments: DraftSegment[], opts?: Parameters<typeof run>[1]) => run(segments, opts).failures.filter((f) => f.rule === "V7");
/** The base note with ONE segment replaced: the position and type of the segment under test stay in the checked list. */
const withSegment = (seg: DraftSegment, at = 0): DraftSegment[] => BASE.map((s, i) => (i === at ? seg : s));

describe("the base note an honest follow-up looks like passes V1 to V7", () => {
  it("passes with the flag on, and V1 to V6 give the same answer with the flag off", () => {
    const on = run(BASE);
    expect(on.failures).toEqual([]);
    expect(on.passed).toBe(true);
    expect(run(BASE, { ctx: { followUp: false } })).toEqual(on);
    expect(run(BASE, { ctx: { followUp: undefined } })).toEqual(on);
  });
});

/** One failing and one honest passing example for every group, as [type, text]. The honest ones are what a writer is told to say. */
const GROUPS: Record<FamiliarityGroup, { fail: [DraftSegment["type"], string][]; pass: [DraftSegment["type"], string][]; message: RegExp }> = {
  REPLY: {
    fail: [
      ["question", "Thanks for getting back to me last week?"],
      ["question", "Did you get my reply, since you replied to my first note?"],
      ["question", "It was great to hear from you, so may I ask one more thing?"],
      ["question", "Can we build on your earlier message?"],
      ["question", "Thank you for letting me know, and may I follow up?"],
    ],
    pass: [
      ["question", "Could you take a quick look at my earlier note?"],
      ["question", "Did my earlier message reach the right person?"],
      ["sender_statement", "I have not heard back, which is fine."],
      ["question", "If you replied already, please ignore this note?"],
      ["question", "Would it be great to hear from you either way?"],
    ],
    message: /reply or answered|replied/,
  },
  CALL: {
    fail: [
      ["question", "Is it still a good time after our call last week?"],
      ["question", "Since we spoke last week, are you still interested?"],
      ["question", "It was great to speak with you, so may I ask a second thing?"],
      ["question", "I tried calling you, so did you get my voicemail?"],
      ["question", "Can we pick up where our last meeting ended?"],
    ],
    pass: [
      ["sender_statement", "Book a short call."],
      ["question", "Would a short call next week suit you?"],
      ["question", "Would it be great to speak with you for 15 minutes?"],
      ["sender_statement", "I wrote to you last week about appointment reminders."],
    ],
    message: /call, chat or meeting/,
  },
  AGREEMENT: {
    fail: [
      ["question", "As we discussed, shall I send the details?"],
      ["question", "As you asked, here is the audit?"],
      ["question", "Per your request, may I book the audit?"],
      ["question", "You agreed to look at it, so is now fine?"],
      ["question", "Can we stick to our agreement?"],
    ],
    pass: [
      ["question", "Would you like me to send the details?"],
      ["question", "If you agreed to a review elsewhere, please ignore this?"],
      ["sender_statement", "The audit is free and takes about 30 minutes."],
    ],
    message: /agreement, a promise or a request/,
  },
  SAID: {
    fail: [
      ["question", "You mentioned that you are busy, so is this a better time?"],
      ["question", "You told me you would check, so did you?"],
      ["question", "As you said, the timing is hard, so may I ask again?"],
    ],
    pass: [
      ["statement", "You mentioned on your careers page that you opened a second practice in Munich in March 2026."],
      ["question", "If you mentioned the audit to your team, was it useful?"],
      ["question", "Would it help to know where your clinic loses appointments?"],
    ],
    message: /told or said something/,
  },
  SEVERAL_MESSAGES: {
    fail: [
      ["question", "Did my previous emails reach you?"],
      ["question", "I have written to you several times, so may I ask once more?"],
      ["question", "Is this the third attempt to reach you?"],
      ["question", "Have you seen my earlier messages?"],
      ["question", "I have tried a few times, so is it a bad time?"],
    ],
    pass: [
      ["question", "Did my earlier message reach you?"],
      ["sender_statement", "I wrote to you earlier about appointment reminders."],
      ["question", "Could you take a quick look at my note from last week?"],
    ],
    message: /several earlier messages/,
  },
  RELATIONSHIP: {
    fail: [
      ["question", "How is our partnership going?"],
      ["question", "Since you became a customer, has the audit helped?"],
      ["question", "As a valued client, would you like the audit?"],
      ["question", "We worked together before, so may I ask?"],
      ["question", "Can we continue our work together?"],
    ],
    pass: [
      ["question", "Would you consider a first audit?"],
      ["sender_statement", "We write down what to fix."],
      ["question", "Could a partner help with your reminders?"],
    ],
    message: /relationship or work together/,
  },
  SEEN: {
    fail: [
      ["question", "I see you opened my message, so may I ask one thing?"],
      ["question", "You have read my email, so is this useful?"],
      ["question", "I noticed that you viewed my profile, so may I ask?"],
    ],
    pass: [
      ["question", "Have you seen my message?"],
      ["question", "Did you open my note?"],
      ["question", "If you have read my email already, please ignore this?"],
    ],
    message: /read or opened the first message/,
  },
};

describe("V7: one failing and one honest example for every group", () => {
  for (const group of FAMILIARITY_GROUPS) {
    const g = GROUPS[group];
    it(`${group}: the failing wording fails V7 at its sentence with a plain message that does not repeat the text`, () => {
      for (const [type, text] of g.fail) {
        const seg: DraftSegment = { type, text, fact_ids: type === "statement" ? ["f2"] : [] };
        const failures = v7(withSegment(seg));
        expect(failures.length, text).toBeGreaterThan(0);
        expect(failures.every((f) => f.segment === 0), text).toBe(true);
        expect(failures.some((f) => g.message.test(f.message)), `${text} -> ${failures.map((f) => f.message).join(" | ")}`).toBe(true);
        for (const f of failures) {
          expect(f.message, text).not.toContain(text);
          expect(f.message.length, text).toBeLessThan(200);
        }
        expect(findFalseFamiliarity(text), text).toContain(group);
      }
    });
    it(`${group}: the honest wording passes V1 to V7`, () => {
      for (const [type, text] of g.pass) {
        const seg: DraftSegment = { type, text, fact_ids: type === "statement" ? ["f2"] : [] };
        const result = run(withSegment(seg));
        expect(result.failures, text).toEqual([]);
        expect(findFalseFamiliarity(text), text).not.toContain(group);
      }
    });
  }

  it("every group has at least one failing and one honest example, and every rule of the table belongs to a known group", () => {
    for (const group of FAMILIARITY_GROUPS) {
      expect(GROUPS[group].fail.length, group).toBeGreaterThan(0);
      expect(GROUPS[group].pass.length, group).toBeGreaterThan(0);
    }
    expect(new Set(FAMILIARITY_RULES.map((r) => r.group))).toEqual(new Set(FAMILIARITY_GROUPS));
  });
});

describe("V7: the honest references to the ONE message that was sent are never refused", () => {
  const HONEST = [
    "Could you take a quick look at my earlier note?",
    "Did my earlier message about appointment reminders reach you?",
    "Following up on my note about appointment reminders.",
    "I wrote to you last week about appointment reminders.",
    "I have not heard back, which is fine.",
    "I know your inbox is busy, so this is a short follow-up to my message.",
    "I sent you a note recently about appointment reminders.",
    "Is this still on your radar?",
    "Please ignore this if the timing is not right.",
  ];
  it("as a sender statement and as a question, each honest reference passes V1 to V7", () => {
    for (const text of HONEST) {
      for (const make of [me, (t: string) => q(t)]) {
        const r = run(withSegment(make(text)));
        expect(r.failures, text).toEqual([]);
      }
    }
  });
  it("and none of them is a false-familiarity claim by itself", () => {
    for (const text of HONEST) expect(findFalseFamiliarity(text), text).toEqual([]);
  });
});

describe("V7: where it looks", () => {
  it("runs on every sentence type: a statement, a question and a sender statement", () => {
    expect(v7(withSegment(st("You said that you opened a second practice in Munich in March 2026.", "f2"), 1)).length).toBeGreaterThan(0);
    expect(v7(withSegment(q("Is it still a good time after our call last week?"), 0)).length).toBeGreaterThan(0);
    // a sender statement that claims a call is also a V6 failure (the offer does not say it); V7 is reported next to it
    const r = run(withSegment(me("Thanks for our call last week."), 2));
    expect(r.failures.some((f) => f.rule === "V7" && f.segment === 2)).toBe(true);
  });

  it("runs on the subject (the failure has no segment) and the message names the subject", () => {
    const f = v7(BASE, { subject: "Following our call last week" });
    expect(f).toHaveLength(1);
    expect(f[0].segment).toBeNull();
    expect(f[0].message).toMatch(/^The subject /);
    expect(v7(BASE, { subject: "Re: a short follow-up to my earlier note" })).toEqual([]);
    expect(v7(BASE, { subject: "A quick note about your appointments" })).toEqual([]);
  });

  it("is case-insensitive and straightens curly apostrophes", () => {
    expect(v7(withSegment(q("IS IT STILL A GOOD TIME AFTER OUR CALL LAST WEEK?"))).length).toBeGreaterThan(0);
    expect(v7(withSegment(q("Since you\u2019ve replied already, may I ask one more thing?"))).length).toBeGreaterThan(0);
    expect(v7(withSegment(q("Since you\u2019ve REPLIED already, may I ask one more thing?"))).length).toBeGreaterThan(0);
  });

  it("strips the quoted fact text of the segment before it looks: a quote that says 'our last meeting' is the company's own public words, not the writer's claim", () => {
    // the cited fact (f3) says "give you a call back and our last meeting notes"; a statement that cites it with the quote's own words passes V7
    const seg = st("Our team will give you a call back and our last meeting notes are on the blog.", "f3");
    expect(v7(withSegment(seg, 1))).toEqual([]);
    // the same words in a sentence that does NOT cite the fact (or in a question) are the writer's own claim
    expect(v7(withSegment(q("Is our last meeting notes page useful?"))).length).toBeGreaterThan(0);
    expect(withoutQuotedRuns("Our team will give you a call back and our last meeting notes are on the blog.", [F_CALL.snippet ?? ""]).trim()).toBe("");
    // a quote of fewer than three words is not enough to hide a claim
    expect(withoutQuotedRuns("Our last meeting went well", ["our last meeting"]).toLowerCase()).not.toContain("our last meeting");
    expect(withoutQuotedRuns("Hello there", [])).toBe("Hello there");
  });

  it("does not look at the company's own name", () => {
    const named: DraftValidationContext = { ...CTX, companyName: "Our Last Meeting Ltd" };
    expect(validateDraft({ subject: SUBJECT, segments: withSegment(q("Is Our Last Meeting Ltd the right company?")) }, FACTS, named).failures.filter((f) => f.rule === "V7")).toEqual([]);
  });

  it("a failure of V7 is the only reason when the rest of the note is honest, and each failure carries the rule V7", () => {
    const r = run(withSegment(q("Is it still a good time after our call last week?")));
    expect(r.passed).toBe(false);
    expect(r.failures.map((f) => f.rule)).toEqual(["V7"]);
  });
});

describe("V7 is for a follow-up only: a first message is validated exactly as before", () => {
  it("the same false claims pass V1 to V6 for a first message (the flag is off)", () => {
    for (const text of ["Is it still a good time after our call last week?", "Thanks for getting back to me last week?", "How is our partnership going?"]) {
      const r = run(withSegment(q(text)), { ctx: { followUp: false } });
      expect(r.failures.filter((f) => f.rule === "V7"), text).toEqual([]);
      expect(r.passed, text).toBe(true);
    }
  });

  it("every existing first-message fixture and mock draft gives an identical result with the flag off, on and absent for V1 to V6", async () => {
    expect(Object.keys(DRAFT_FIXTURES).length).toBeGreaterThanOrEqual(6);
    for (const [name, fx] of Object.entries(DRAFT_FIXTURES)) {
      const p = (await createMockDraftGenerator(fx.mode, fx.options).propose({ job: fx.job })) as DraftProposal;
      const ctx: DraftValidationContext = { companyName: fx.job.company.name, offers: fx.job.offers, today: "2026-11-13", freshnessMonths: 12 };
      const absent = validateDraft(p, fx.findings, ctx);
      const off = validateDraft(p, fx.findings, { ...ctx, followUp: false });
      const on = validateDraft(p, fx.findings, { ...ctx, followUp: true });
      expect(off, name).toEqual(absent);
      // turning the flag on may only ADD V7 failures, never change a V1 to V6 result
      expect(on.failures.filter((f) => f.rule !== "V7"), name).toEqual(absent.failures);
    }
  });

  it("the rule table is data: every rule is global (so every match is seen) and no rule can match the empty string", () => {
    for (const rule of FAMILIARITY_RULES) {
      expect(rule.re.flags, String(rule.re)).toContain("g");
      expect(rule.re.test(""), String(rule.re)).toBe(false);
      rule.re.lastIndex = 0;
    }
  });
});
