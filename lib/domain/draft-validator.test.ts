/**
 * Draft validator V1 to V6 (AC63). One group per rule: wording that must FAIL (right rule, right sentence) and honest wording that must PASS.
 * A false rejection of an honest sentence is a defect as much as a false pass, so every group keeps both lists.
 */
import { describe, expect, it } from "vitest";
import type { DraftOfferContext, DraftProposal, DraftSegment, DraftValidatorFact } from "@/lib/contracts";
import { emailsIn, failedRules, monthsIn, namesIn, numbersIn, validateDraft, type DraftValidationContext } from "./draft-validator";

const TODAY = "2026-12-10";
const OFFER: DraftOfferContext = {
  kind: "NO_BRAINER_B",
  name: "Free appointment reminder audit",
  headline: "See where your dental clinic loses appointments before you commit",
  description: "We review how your clinic confirms and reminds patients about appointments and write down what to fix. The audit is free and takes about 30 minutes.",
  cta: "Book a short call",
};
const CTX: DraftValidationContext = { companyName: "Olivestouch Dental", offers: [OFFER], today: TODAY, freshnessMonths: 12 };

const fact = (id: string, claim: string, snippet: string | undefined, extra: Partial<DraftValidatorFact> = {}): DraftValidatorFact => ({ id, label: "VERIFIED_SOURCE", claim, ...(snippet !== undefined ? { snippet } : {}), ...extra });

const F_JOBS = fact("f1", "Olivestouch Dental is hiring for 6 roles", "We currently have 6 open positions at our Berlin practice.", { published_on: "2026-10-01" });
const F_OFFICE = fact("f2", "Olivestouch Dental opened a second practice in Munich in March 2026", "In March 2026 we opened our second practice in Munich.", { published_on: "2026-03-15" });
const F_STAFF = fact("f3", "Olivestouch Dental employs 1,200 people", "A team of 1,200 dentists and assistants across Germany.");
const F_REG = fact("f4", "Registered in Berlin as a GmbH", undefined, { label: "REGISTRY" });
const F_STALE = fact("f5", "Opened a clinic in Hamburg", "We opened in Hamburg in 2019.", { label: "STALE", published_on: "2019-05-01" });
const F_CONFLICT = fact("f6", "Employs 40 people", "Our 40 staff", { label: "CONFLICTING" });
const F_GUESS = fact("f7", "Olivestouch Dental is planning to expand into Hamburg next year", undefined, { label: "AI_HYPOTHESIS" });
const F_USER = fact("f8", "Has 25 employees", undefined, { label: "USER_SUPPLIED" });
const F_OLD = fact("f9", "Won a regional award", "We won the regional dental award.", { published_on: "2024-01-10" });
const FACTS = [F_JOBS, F_OFFICE, F_STAFF, F_REG, F_STALE, F_CONFLICT, F_GUESS, F_USER, F_OLD];

const st = (text: string, ...ids: string[]): DraftSegment => ({ type: "statement", text, fact_ids: ids });
const q = (text: string, ...ids: string[]): DraftSegment => ({ type: "question", text, fact_ids: ids });
const me = (text: string): DraftSegment => ({ type: "sender_statement", text, fact_ids: [] });
const draft = (segments: DraftSegment[], subject = "A question about your practice"): DraftProposal => ({ subject, segments });
const check = (segments: DraftSegment[], opts: { subject?: string; ctx?: Partial<DraftValidationContext>; facts?: DraftValidatorFact[] } = {}) =>
  validateDraft(draft(segments, opts.subject), opts.facts ?? FACTS, { ...CTX, ...opts.ctx });
const failedAt = (segments: DraftSegment[], rule: string, segment: number | null, opts?: Parameters<typeof check>[1]) =>
  check(segments, opts).failures.some((f) => f.rule === rule && f.segment === segment);

describe("helpers: numbers match across digits and words", () => {
  it("reads digits, thousands separators, multipliers and number words alike", () => {
    expect([...numbersIn("six open positions")]).toEqual(["6"]);
    expect([...numbersIn("6 open positions")]).toEqual(["6"]);
    expect(numbersIn("about 1,200 people").has("1200")).toBe(true);
    expect(numbersIn("1200 people").has("1200")).toBe(true);
    expect(numbersIn("10k visitors").has("10000")).toBe(true);
    expect(numbersIn("10,000 visitors").has("10000")).toBe(true);
    expect(numbersIn("ten thousand visitors").has("10000")).toBe(true);
    expect(numbersIn("twenty-five staff").has("25")).toBe(true);
    expect(numbersIn("six hundred staff").has("600")).toBe(true);
    expect(numbersIn("1.5 million euros").has("1500000")).toBe(true);
    expect(numbersIn("founded in 2019").has("2019")).toBe(true);
    expect(numbersIn("the 20th anniversary").has("20")).toBe(true);
  });
  it("does not read digits inside names or codes as numbers (B2B, H2O)", () => {
    expect(numbersIn("a B2B business with H2O filters").size).toBe(0);
  });
  it('"one" is a number only when it counts something', () => {
    expect(numbersIn("one open position").has("1")).toBe(true);
    expect(numbersIn("one of your offices").size).toBe(0);
    expect(numbersIn("no one asked, and the one thing that matters").size).toBe(0);
    expect(numbersIn("one open position", "all").has("1")).toBe(true);
    expect(numbersIn("one of the offices", "all").has("1")).toBe(true); // a quote keeps every "one"
  });
  it("reads months from names, abbreviations and dates; 'may' only as a month", () => {
    expect([...monthsIn("In March 2026 we opened")]).toEqual([3]);
    expect([...monthsIn("Since Sept. we hire")]).toEqual([9]);
    expect([...monthsIn("posted 2026-10-01")]).toEqual([10]);
    expect([...monthsIn("posted 03/2026")]).toEqual([3]);
    expect([...monthsIn("We may open another office")]).toEqual([]);
    expect([...monthsIn("In May we opened")]).toEqual([5]);
  });
  it("finds names (capitalised words inside a sentence) but not the first word, the company, months or common acronyms", () => {
    const own = new Set(["olivestouch", "dental"]);
    expect(namesIn("Your new office in Berlin opened with Siemens", own)).toEqual(["Berlin", "Siemens"]);
    expect(namesIn("Olivestouch Dental opened in March and your CEO said so", own)).toEqual([]);
    expect(namesIn("We saw it. Congratulations on the move", own)).toEqual([]);
    expect(namesIn("Your Berlin-based team", own)).toEqual(["Berlin"]);
    expect(namesIn("I'm sure I saw Zoho's page", own)).toEqual(["Zoho"]);
  });
  it("finds email addresses, also when written with [at] and [dot]", () => {
    expect(emailsIn("write to Jane.Doe@Example.com now")).toEqual(["jane.doe@example.com"]);
    expect(emailsIn("jane [at] example [dot] com")).toEqual(["jane@example.com"]);
    expect(emailsIn("no address here")).toEqual([]);
  });
});

describe("V1: every statement cites at least one verified fact; every cited id exists", () => {
  it("passes a statement that cites a verified fact, a registry fact and a question that cites nothing", () => {
    const v = check([st("You have 6 open positions at the Berlin practice.", "f1"), st("The company is registered in Berlin.", "f4"), q("Is a Friday good for a short call?")]);
    expect(v).toEqual({ passed: true, failures: [] });
  });
  it("fails a statement that cites nothing, with its sentence number", () => {
    const v = check([q("Is now a good time?"), st("Your company is growing fast.")]);
    expect(v.passed).toBe(false);
    expect(v.failures).toEqual([{ rule: "V1", segment: 1, message: expect.stringContaining("cites no verified fact") }]);
  });
  it("fails an unknown fact id (a made-up citation), also on a question", () => {
    expect(failedAt([st("You have 6 open positions.", "nope")], "V1", 0)).toBe(true);
    expect(failedAt([q("Are you hiring?", "ghost")], "V1", 0)).toBe(true);
  });
  it("fails a user-supplied value cited as a fact", () => {
    expect(failedAt([st("You have 25 employees.", "f8")], "V1", 0)).toBe(true);
  });
  it("counts a repeated id once and does not fail a sentence that cites two facts", () => {
    expect(check([st("You opened in Munich in March 2026 and you have 6 open positions.", "f2", "f1", "f1")]).passed).toBe(true);
  });
  it("a failure names the sentence but never repeats the draft text", () => {
    const text = "Zorblax Industries plans a 9000 unit launch.";
    const v = check([st(text, "nope")]);
    for (const f of v.failures) {
      expect(f.message).not.toContain("Zorblax");
      expect(f.message).not.toContain("9000");
      expect(f.message.length).toBeLessThanOrEqual(300);
    }
  });
});

describe("V2: no cited fact is stale, in conflict, or older than the freshness limit", () => {
  it("fails a STALE fact and a CONFLICTING fact", () => {
    expect(failedAt([st("You opened a clinic in Hamburg in 2019.", "f5")], "V2", 0)).toBe(true);
    expect(failedAt([st("You employ 40 people.", "f6")], "V2", 0)).toBe(true);
  });
  it("fails a verified fact whose date is older than the limit (it aged since it was stored)", () => {
    expect(failedAt([st("You won the regional award in January 2024.", "f9")], "V2", 0)).toBe(true);
  });
  it("passes the same fact when the limit is longer, and passes a fresh dated fact", () => {
    expect(check([st("You won the regional award in January 2024.", "f9")], { ctx: { freshnessMonths: 36 } }).passed).toBe(true);
    expect(check([st("You opened a second practice in Munich in March 2026.", "f2")]).passed).toBe(true);
  });
  it("applies to a question that cites such a fact as well", () => {
    expect(failedAt([q("Did the Hamburg clinic work out?", "f5")], "V2", 0)).toBe(true);
  });
  it("a fact with no date is never old", () => {
    expect(check([st("The company is registered in Berlin.", "f4")]).passed).toBe(true);
  });
});

describe("V3: numbers, dates and names must appear in the quotes the statement cites", () => {
  it('PRD worked example: "six" matches "6 open positions", both ways', () => {
    expect(check([st("You have six open positions at the Berlin practice.", "f1")]).passed).toBe(true);
    expect(check([st("You are hiring for 6 roles.", "f1")]).passed).toBe(true);
    const words = fact("w1", "Hiring six engineers", "We are hiring six engineers this quarter.");
    expect(check([st("You are hiring 6 engineers.", "w1")], { facts: [words] }).passed).toBe(true);
  });
  it("passes honest paraphrases: thousands separators, 10k, 'twenty five', ordinals, the company's own name", () => {
    expect(check([st("Olivestouch Dental has 1200 people across Germany.", "f3")]).passed).toBe(true);
    const k = fact("k1", "Over 10,000 patients", "More than 10k patients visit us every year.");
    expect(check([st("More than 10,000 patients come every year.", "k1")], { facts: [k] }).passed).toBe(true);
    const staff = fact("s1", "25 staff", "Our twenty-five staff");
    expect(check([st("You have 25 staff.", "s1")], { facts: [staff] }).passed).toBe(true);
  });
  it("fails a number that is not in the quote (nine against 6, 120 against 12)", () => {
    expect(failedAt([st("You have nine open positions.", "f1")], "V3", 0)).toBe(true);
    const twelve = fact("t1", "12 offices", "We run 12 offices.");
    expect(failedAt([st("You run 120 offices.", "t1")], "V3", 0, { facts: [twelve] })).toBe(true);
  });
  it("passes a date whose month and year are in the quote or in the fact's published date; fails another month", () => {
    expect(check([st("You opened a second practice in Munich in March 2026.", "f2")]).passed).toBe(true);
    expect(check([st("You opened a second practice in Munich in October 2026.", "f2")]).failures.some((f) => f.rule === "V3" && f.message.includes("date"))).toBe(true);
    const dated = fact("d1", "Opened a clinic", "We opened our new clinic.", { published_on: "2026-05-04" });
    expect(check([st("You opened a new clinic in May 2026.", "d1")], { facts: [dated] }).passed).toBe(true);
  });
  it("fails a year that is not in the quote", () => {
    expect(failedAt([st("You opened a second practice in Munich in 2025.", "f2")], "V3", 0)).toBe(true);
  });
  it("passes names that are in the quote (any case, 'German' for 'Germany') and fails a name that is not", () => {
    expect(check([st("You opened a second practice in munich.", "f2")]).passed).toBe(true);
    expect(check([st("Your German practices employ 1,200 people.", "f3")]).passed).toBe(true);
    expect(failedAt([st("You opened a second practice in Hamburg in March 2026.", "f2")], "V3", 0)).toBe(true);
    expect(failedAt([st("You are working with Siemens.", "f1")], "V3", 0)).toBe(true);
  });
  it("does not treat the first word of a sentence, 'I', the company's name or a plain acronym as a name", () => {
    expect(check([st("Congratulations on the six open positions.", "f1")]).passed).toBe(true);
    expect(check([st("I saw that Olivestouch Dental has six open positions.", "f1")]).passed).toBe(true);
    expect(check([st("Your CEO and your HR team have six open positions.", "f1")]).passed).toBe(true);
  });
  it("a statement with no number, date or name needs no match", () => {
    expect(check([st("You are hiring at the moment.", "f1")]).passed).toBe(true);
  });
  it("checks only statements: a question may mention anything", () => {
    expect(check([q("Would a second practice in Hamburg make sense next year?")]).passed).toBe(true);
  });
  it("uses the claim when a registry fact has no quote", () => {
    expect(check([st("The company is registered in Berlin.", "f4")]).passed).toBe(true);
    expect(failedAt([st("The company is registered in Hamburg.", "f4")], "V3", 0)).toBe(true);
  });
  it("a number from another fact the statement does not cite does not help", () => {
    expect(failedAt([st("You have 1,200 people and nine open positions.", "f3")], "V3", 0)).toBe(true);
  });
});

describe("V4: a guess is allowed only as a question", () => {
  it("fails a statement that cites an AI guess", () => {
    expect(failedAt([st("You are planning to expand into Hamburg.", "f7")], "V4", 0)).toBe(true);
  });
  it("fails a statement that repeats an AI guess without citing it (S17 style)", () => {
    expect(failedAt([st("You are planning to expand into Hamburg next year.", "f1")], "V4", 0)).toBe(true);
  });
  it("allows the same guess as a question, also citing the guess", () => {
    expect(check([q("Are you planning to expand into Hamburg next year?")]).passed).toBe(true);
    expect(check([q("Are you planning to expand into Hamburg next year?", "f7")]).passed).toBe(true);
  });
  it("passes an honest statement that only shares a few words with a guess", () => {
    expect(check([st("You opened a second practice in Munich in March 2026.", "f2")]).passed).toBe(true);
    expect(check([st("You are hiring for six roles in Berlin.", "f1")]).passed).toBe(true);
  });
  it("passes a statement that restates a verified fact even when an AI guess says nearly the same (the guess adds nothing)", () => {
    const hiring = fact("v1", "Is hiring a sales manager in Berlin", "Open position: Sales Manager, Berlin.");
    const guess = fact("g1", "Is likely hiring a sales manager in Berlin soon", undefined, { label: "AI_HYPOTHESIS" });
    const v = check([st("You are hiring a Sales Manager in Berlin.", "v1")], { facts: [hiring, guess] });
    expect(v.passed).toBe(true);
  });
});

describe("V4 (draft-v2, P-43): the ICP's pain points are guesses about the company, never facts", () => {
  const PAIN = "Practices struggle to fill open dental assistant positions quickly";
  const withPain = { ctx: { guesses: [PAIN] } };
  it("fails a statement that states a pain point as a fact about the company, with its own plain message that repeats no draft text", () => {
    const v = check([st("Your practice struggles to fill open dental assistant positions quickly.", "f1")], withPain);
    expect(v.passed).toBe(false);
    const f4 = v.failures.find((x) => x.rule === "V4" && x.segment === 0);
    expect(f4?.message).toBe("Sentence 1 states a problem of your ideal customers as a fact about this company. It may only be asked as a question.");
    expect(f4?.message).not.toMatch(/assistant|positions/i);
  });
  it("allows the same pain point as a question", () => {
    expect(check([q("Is it hard to fill open dental assistant positions quickly?")], withPain).passed).toBe(true);
    expect(check([q("Is it hard to fill open dental assistant positions quickly?", "f1")], withPain).passed).toBe(true);
  });
  it("passes a statement that only says what its quote says, even when a pain point shares words with it", () => {
    expect(check([st("You currently have 6 open positions at your Berlin practice.", "f1")], withPain).passed).toBe(true);
  });
  it("without pain points nothing changes, and an empty list changes nothing", () => {
    const text = "Your practice struggles to fill open dental assistant positions quickly.";
    expect(check([st(text, "f1")]).failures.some((x) => x.rule === "V4")).toBe(false);
    expect(check([st(text, "f1")], { ctx: { guesses: [] } }).failures.some((x) => x.rule === "V4")).toBe(false);
  });
  it("an AI guess still gets the guess message when pain points are also given", () => {
    const v = check([st("You are planning to expand into Hamburg next year.", "f1")], withPain);
    expect(v.failures.find((x) => x.rule === "V4")?.message).toBe("Sentence 1 repeats an AI guess as a fact. A guess may only be asked as a question.");
  });
});

describe("V5: no email address is called verified, and none appears unless it is in a cited quote", () => {
  const mailFact = fact("m1", "Contact page lists a general address", "Write to hello@olivestouch.example for questions.");
  it("fails an email address that is not in a cited quote (a guessed address)", () => {
    expect(failedAt([st("You can be reached at info@olivestouch.example.", "f1")], "V5", 0)).toBe(true);
    expect(failedAt([me("Write to us at team@sender.example")], "V5", 0)).toBe(true);
  });
  it("passes an address that is in the quote the segment cites", () => {
    expect(check([st("Your site lists hello@olivestouch.example for questions.", "m1")], { facts: [mailFact] }).passed).toBe(true);
  });
  it("fails an address called verified or confirmed", () => {
    expect(failedAt([st("We found your verified email on the site.", "f1")], "V5", 0)).toBe(true);
    expect(failedAt([st("Your confirmed email address is hello@olivestouch.example.", "m1")], "V5", 0, { facts: [mailFact] })).toBe(true);
    expect(failedAt([me("Our validated mailbox list is complete.")], "V5", 0)).toBe(true);
  });
  it("passes honest sentences that use 'verified' or 'email' apart from each other", () => {
    expect(check([st("We verified on your site that you have six open positions.", "f1")]).passed).toBe(true);
    expect(check([q("Is email the best way to reach you about the open positions?")]).passed).toBe(true);
    expect(check([q("Please confirm that you received this email?")]).passed).toBe(true);
  });
  it("applies to the subject too", () => {
    expect(failedAt([st("You have 6 open positions.", "f1")], "V5", null, { subject: "Mail to boss@olivestouch.example" })).toBe(true);
  });
});

describe("V6: sender statements say only what the offer says; nobody claims the sender's results", () => {
  it("passes sender statements that restate the offer", () => {
    expect(check([me("We offer a free audit of how your clinic reminds patients about appointments.")]).passed).toBe(true);
    expect(check([me("The audit takes about 30 minutes.")]).passed).toBe(true);
    expect(check([me("You can book a short call to start.")]).passed).toBe(true);
  });
  it("fails a sender statement that says something the offer does not", () => {
    expect(failedAt([me("We run an international franchise network for orthodontic equipment.")], "V6", 0)).toBe(true);
  });
  it("fails digits in a sender statement that are not in the offer", () => {
    expect(failedAt([me("The audit takes about 45 minutes.")], "V6", 0)).toBe(true);
  });
  it("fails claims of the sender's own results and track record", () => {
    for (const text of [
      "We doubled revenue for our clients.",
      "Our audit will double your appointments.",
      "We guarantee more patients and higher revenue.",
      "Clients like you saw a 30% increase in bookings.",
      "We have helped 50 clinics fill their calendar.",
      "Trusted by hundreds of dental clinics.",
      "Our clients get 10x the return on their reminders.",
      "We have helped many clinics reduce no-shows.",
    ]) {
      expect(failedAt([me(text)], "V6", 0), text).toBe(true);
    }
  });
  it("also fails such a claim written as a statement or in the subject when it speaks for the sender", () => {
    expect(failedAt([st("We have helped clinics like yours triple their bookings.", "f1")], "V6", 0)).toBe(true);
    expect(failedAt([st("You have 6 open positions.", "f1")], "V6", null, { subject: "We doubled revenue for clinics like yours" })).toBe(true);
  });
  it("does not flag an honest statement about the company's own growth or hiring", () => {
    const growth = fact("gr1", "Reported revenue growth of 20 percent", "Revenue growth of 20 percent in 2026.", { published_on: "2026-06-01" });
    expect(check([st("Your site reports revenue growth of 20 percent in 2026.", "gr1")], { facts: [growth] }).passed).toBe(true);
    expect(check([st("You have six open positions at the Berlin practice.", "f1")]).passed).toBe(true);
  });
  it("ignores courtesy words in a sender statement", () => {
    expect(check([me("Thanks for reading and best regards.")]).passed).toBe(true);
  });
  it("uses every selected offer (one or two)", () => {
    const second: DraftOfferContext = { kind: "REGULAR", name: "Monthly recall service", headline: "Fill the quiet weeks in your practice", description: "A monthly recall campaign for patients who have not booked a check-up.", cta: "Ask for a quote" };
    const text = "We run a monthly recall campaign for patients who have not booked a check-up.";
    expect(failedAt([me(text)], "V6", 0)).toBe(true);
    expect(check([me(text)], { ctx: { offers: [OFFER, second] } }).passed).toBe(true);
  });
});

describe("a draft with several problems reports each rule on its own sentence", () => {
  it("lists V1, V3 and V6 with their sentence numbers and no draft text", () => {
    const v = check([st("You have nine open positions.", "f1"), st("Your company is growing fast."), me("We doubled revenue for our clients.")]);
    expect(v.passed).toBe(false);
    expect([...new Set(v.failures.map((f) => `${f.rule}@${f.segment}`))].sort()).toEqual(["V1@1", "V3@0", "V6@2"]);
    expect(failedRules(v)).toEqual(["V1", "V3", "V6"]);
    for (const f of v.failures) expect(JSON.stringify(f)).not.toMatch(/nine|growing|doubled/);
  });
  it("the PRD worked example passes as a whole", () => {
    const v = check(
      [
        st("You have six open positions at the Berlin practice.", "f1"),
        st("In March 2026 you opened a second practice in Munich.", "f2"),
        me("We offer a free audit of how your clinic reminds patients about appointments."),
        q("Would a short call next week be useful?"),
      ],
      { subject: "Six open positions and a new practice" },
    );
    expect(v).toEqual({ passed: true, failures: [] });
  });
});
