/**
 * FIND_CONTACTS (CR-018 phase F2) against the fake browser: the one search address, the cards that are read (at most five, only the first page, only name, headline and a personal profile link), every
 * stop condition, the rehearsal (counts only, nothing read out), hostile text that stays inert data, a claim that does not fit, and the proofs that the task never clicks, never types and never opens a
 * profile. The fake names, headlines and links come from test/mock-linkedin/fixtures.mjs; nothing here touches a real site.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ClaimedTask, CompanionResult, PersonCard } from "../../lib/contracts/linkedin";
import { assertResultBody } from "../src/api.mjs";
import { FakeLinkedIn, type FakeScenario } from "../src/browser-fake.mjs";
import { PEOPLE_SEARCH_PATH, buildPeopleSearchUrl } from "../src/linkedin-urls.mjs";
import { TIMING } from "../src/selectors.mjs";
import { cardsToCandidates, runFindContacts } from "../src/tasks/find-contacts.mjs";
import { restrictPort } from "../src/tasks/common.mjs";
import { runStep } from "../src/tasks/index.mjs";
import { HOSTILE, LINKEDIN_HOST, LINKEDIN_ORIGIN, fakeCard, fakeCards, fakePerson, fakeProfileUrl } from "./mock-linkedin/fixtures.mjs";
import { FIND_COMPANY, FIND_TITLES, lease, makeTask, memorySentLog } from "./support/kit";

type Task = ReturnType<typeof makeTask>;
const find = (scenario: FakeScenario, o: { rehearse?: boolean; task?: Task; hook?: (port: FakeLinkedIn) => void } = {}) => {
  const port = new FakeLinkedIn({ profile: "search", ...scenario });
  o.hook?.(port);
  const sleeps: number[] = [];
  const task = o.task ?? makeTask("FIND_CONTACTS");
  const outcome = runStep({
    port,
    task: task as never,
    rehearse: o.rehearse ?? false,
    allowOrigin: null,
    lease: lease(),
    sleep: async (ms: number) => void sleeps.push(ms),
    sentLog: memorySentLog(),
  });
  return { port, task, sleeps, outcome };
};

/** The result must be one the server's own schema and the program's own check both accept. */
const acceptable = (result: unknown) => {
  expect(CompanionResult.safeParse(result).success).toBe(true);
  expect(() => assertResultBody(result, "FIND_CONTACTS")).not.toThrow();
};

/** The source of a program file with its comments removed (a comment may name what the code must not do). */
const codeOf = (file: string) =>
  readFileSync(new URL(`../src/${file}`, import.meta.url), "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\s\/\/[^\n]*/g, "")
    .replace(/^\s*\/\/.*$/gm, "");

const SEARCH_URL = buildPeopleSearchUrl(FIND_COMPANY, FIND_TITLES) as string;

/** Every page that must stop the program, and the code it maps to (the same list as the other tasks). */
const BLOCKERS: [string, NonNullable<FakeScenario["profile"]>, string][] = [
  ["the login page", "login", "LOGIN_NEEDED"],
  ["a password field on the page", "loginField", "LOGIN_NEEDED"],
  ["a security-check page", "challenge", "CHALLENGE_SHOWN"],
  ["a CAPTCHA frame", "captchaFrame", "CHALLENGE_SHOWN"],
  ["a security-check message", "challengeAlert", "CHALLENGE_SHOWN"],
  ["a restriction page", "restricted", "RESTRICTION_NOTICE"],
  ["a restriction message", "restrictionAlert", "RESTRICTION_NOTICE"],
  ["the weekly-limit message", "limitAlert", "RATE_LIMIT_MESSAGE"],
  ["a page that does not exist", "notFound", "CONTACT_NOT_FOUND"],
  ["a page on another site", "offsite", "PAGE_NOT_AS_EXPECTED"],
];

describe("the one search address", () => {
  it("opens exactly one address: the people-search page built from the company name and the phrases, and nothing else", async () => {
    const { port, outcome } = find({ cards: fakeCards(2) });
    await outcome;
    const opens = port.calls.filter((c) => c.op === "open") as unknown as { url: string }[];
    expect(opens.map((c) => c.url)).toEqual([SEARCH_URL]);
    const parsed = new URL(opens[0].url);
    expect(parsed.pathname).toBe(PEOPLE_SEARCH_PATH);
    expect(parsed.searchParams.get("keywords")).toBe('"Fakeplace Test Clinics" ("head of people" OR "hr director")');
  });

  it("is built from the claim: another company and one phrase give another address", async () => {
    const { port, outcome } = find({ cards: fakeCards(1) }, { task: makeTask("FIND_CONTACTS", { company_name: "Other Test Works", title_keywords: ["ceo"] }) });
    await outcome;
    const open = port.calls.find((c) => c.op === "open") as unknown as { url: string };
    expect(new URL(open.url).searchParams.get("keywords")).toBe('"Other Test Works" "ceo"');
  });
});

describe("the cards that are read", () => {
  it("five cards: FOUND with five candidates in page order, each with exactly name, headline and profile_url, and the result is one the contract accepts", async () => {
    const { port, outcome } = find({ cards: fakeCards(5) });
    const o = await outcome;
    expect(o.result).toEqual({
      outcome: "DONE",
      code: "FOUND",
      candidates: [1, 2, 3, 4, 5].map((i) => ({ name: fakePerson(i).name, headline: fakePerson(i).headline, profile_url: fakeProfileUrl(i) })),
    });
    for (const c of (o.result as { candidates: object[] }).candidates) {
      expect(Object.keys(c).sort()).toEqual(["headline", "name", "profile_url"]);
      expect(PersonCard.safeParse(c).success).toBe(true);
    }
    acceptable(o.result);
    expect(o.keepOpen).toBe(false);
    expect(port.calls.filter((c) => c.op === "readCards")).toEqual([{ op: "readCards", limit: 5 }]);
  });

  it("one card: FOUND with one candidate", async () => {
    const o = await find({ cards: fakeCards(1) }).outcome;
    expect(o.result).toMatchObject({ outcome: "DONE", code: "FOUND" });
    expect((o.result as { candidates: unknown[] }).candidates).toHaveLength(1);
    acceptable(o.result);
  });

  it("no card and the 'no results' notice: NONE_FOUND, and no card is read", async () => {
    const { port, outcome } = find({ cards: [] });
    const o = await outcome;
    expect(o.result).toEqual({ outcome: "DONE", code: "NONE_FOUND" });
    acceptable(o.result);
    expect(port.count("readCards")).toBe(0);
  });

  it("a list with no card and no notice is waited for with fixed waits, then NONE_FOUND", async () => {
    const { sleeps, outcome } = find({ cards: [], emptyNotice: false });
    expect((await outcome).result).toEqual({ outcome: "DONE", code: "NONE_FOUND" });
    expect(sleeps).toEqual(Array(TIMING.listPolls - 1).fill(TIMING.listPollMs));
  });

  it("more than five cards: only the first five are read, and the rest are never looked at", async () => {
    const { port, outcome } = find({ cards: fakeCards(9) });
    const o = await outcome;
    expect((o.result as { candidates: { profile_url: string }[] }).candidates.map((c) => c.profile_url)).toEqual([1, 2, 3, 4, 5].map(fakeProfileUrl));
    expect(port.calls.filter((c) => c.op === "readCards")).toEqual([{ op: "readCards", limit: 5 }]); // one read, at most five cards, no scrolling for more
    expect(port.calls.filter((c) => c.op === "open")).toHaveLength(1);
  });

  it("cards without a link are dropped (a private member has no title link)", async () => {
    const cards = [fakeCard(1), fakeCard(2, { href: null }), fakeCard(3), fakeCard(4, { href: null }), fakeCard(5)];
    const o = await find({ cards }).outcome;
    expect((o.result as { candidates: { profile_url: string }[] }).candidates.map((c) => c.profile_url)).toEqual([1, 3, 5].map(fakeProfileUrl));
    acceptable(o.result);
  });

  it("when no card of the page has a usable link: NONE_FOUND (the page was fine, nothing could be read)", async () => {
    const o = await find({ cards: [fakeCard(1, { href: null }), fakeCard(2, { href: "/company/fakeplace-test-clinics/" })] }).outcome;
    expect(o.result).toEqual({ outcome: "DONE", code: "NONE_FOUND" });
  });

  it("a card with a company-page link, another host, a search link or a path below the profile is dropped; only personal profile links pass", async () => {
    const cards = [
      fakeCard(1, { href: "/company/fakeplace-test-clinics/" }),
      fakeCard(2, { href: `https://${LINKEDIN_HOST}/company/fakeplace-test-clinics/about/` }),
      fakeCard(3, { href: "https://evil.example/in/fake-person-103" }),
      fakeCard(4, { href: `https://${LINKEDIN_HOST}/search/results/people/?keywords=x` }),
      fakeCard(5, { href: `https://${LINKEDIN_HOST}/in/fake-person-105/details/experience/` }),
      fakeCard(6, { href: "javascript:alert(1)" }),
    ];
    const o = await find({ cards: [...cards.slice(0, 4), fakeCard(7)] }).outcome;
    // only the first five cards are read at all; the fifth is a good one
    expect((o.result as { candidates: { profile_url: string }[] }).candidates.map((c) => c.profile_url)).toEqual([fakeProfileUrl(7)]);
    const none = await find({ cards: [cards[0], cards[1], cards[2], cards[3], cards[4]] }).outcome;
    expect(none.result).toEqual({ outcome: "DONE", code: "NONE_FOUND" });
    const lone = await find({ cards: [cards[5]] }).outcome;
    expect(lone.result).toEqual({ outcome: "DONE", code: "NONE_FOUND" });
  });

  it("links in every form are turned into the stored form: a path with a query, an absolute address with a trailing slash, upper case", async () => {
    const cards = [
      fakeCard(1, { href: "/in/fake-person-101?miniProfileUrn=x" }),
      fakeCard(2, { href: `https://${LINKEDIN_HOST}/in/FAKE-PERSON-102/` }),
      fakeCard(3, { href: `http://${LINKEDIN_HOST}/in/fake-person-103/?trk=a#b` }),
    ];
    const o = await find({ cards }).outcome;
    expect((o.result as { candidates: { profile_url: string }[] }).candidates.map((c) => c.profile_url)).toEqual([1, 2, 3].map(fakeProfileUrl));
  });

  it("a card without a name is dropped; a card without a headline keeps an empty headline; the same person twice is kept once", async () => {
    const cards = [fakeCard(1, { name: "   " }), fakeCard(2, { headline: undefined }), fakeCard(3), fakeCard(3, { name: "Same Person Again" }), fakeCard(4, { name: undefined })];
    const o = await find({ cards }).outcome;
    expect((o.result as { candidates: unknown[] }).candidates).toEqual([
      { name: fakePerson(2).name, headline: "", profile_url: fakeProfileUrl(2) },
      { name: fakePerson(3).name, headline: fakePerson(3).headline, profile_url: fakeProfileUrl(3) },
    ]);
    acceptable(o.result);
  });

  it("a page that shows its cards only after a moment is waited for (fixed waits, then the same blocker looks)", async () => {
    const { sleeps, port, outcome } = find({ cards: fakeCards(2), cardsAfterPolls: true });
    const o = await outcome;
    expect(o.result).toMatchObject({ outcome: "DONE", code: "FOUND" });
    expect(sleeps).toEqual([TIMING.listPollMs]);
    expect(port.count("readCards")).toBe(1);
  });

  it("cardsToCandidates: at most five, whatever it is given, and nothing that is not a card", () => {
    expect(cardsToCandidates(Array.from({ length: 12 }, (_, k) => fakeCard(k + 1)))).toHaveLength(5);
    for (const v of [undefined, null, "x", 42, {}]) expect(cardsToCandidates(v as never)).toEqual([]);
    expect(cardsToCandidates([null, undefined, 3, "x"] as never)).toEqual([]);
  });
});

describe("every stop condition ends NEEDS_PERSON, reads nothing and clicks nothing", () => {
  for (const [label, profile, code] of BLOCKERS) {
    it(`${label} -> NEEDS_PERSON / ${code}`, async () => {
      const { port, outcome } = find({ profile, cards: fakeCards(3) });
      const o = await outcome;
      expect(o.result).toEqual({ outcome: "NEEDS_PERSON", code });
      expect(o.keepOpen).toBe(true);
      expect(port.count("readCards")).toBe(0);
      expect(port.clicked).toEqual([]);
      expect(port.count("type")).toBe(0);
    });

    it(`${label} in a rehearsal is reported as REHEARSED and still stops`, async () => {
      const { port, outcome } = find({ profile, cards: fakeCards(3) }, { rehearse: true });
      const o = await outcome;
      expect(o.result).toEqual({ outcome: "REHEARSED" });
      expect(o.found).toEqual({ outcome: "NEEDS_PERSON", code });
      expect(port.count("readCards")).toBe(0);
    });
  }

  it("a limit message above the cards wins: the cards are not read", async () => {
    const { port, outcome } = find({ cards: fakeCards(5), alert: "You've reached the commercial use limit on people searches." });
    expect((await outcome).result).toEqual({ outcome: "NEEDS_PERSON", code: "RATE_LIMIT_MESSAGE" });
    expect(port.count("readCards")).toBe(0);
  });

  it("the search limits of LinkedIn's own wording are all recognized as a limit", async () => {
    for (const alert of ["You have reached the commercial use limit.", "You've reached the monthly limit for searches.", "Monthly search limit reached.", "Too many searches today."]) {
      const o = await find({ cards: fakeCards(2), alert }).outcome;
      expect(o.result, alert).toEqual({ outcome: "NEEDS_PERSON", code: "RATE_LIMIT_MESSAGE" });
    }
  });

  it("a limit message that appears while the program waits for the list stops it, and the cards are not read", async () => {
    const { port, outcome } = find({ cards: fakeCards(3), cardsAfterPolls: true }, {
      hook: (p) => {
        const real = p.read.bind(p);
        p.read = async (names: string[], options?: { countOnly?: boolean }) => {
          const seen = await real(names, options);
          if (names.includes("resultCard")) p.alert = "You've reached the weekly invitation limit.";
          return seen;
        };
      },
    });
    expect((await outcome).result).toEqual({ outcome: "NEEDS_PERSON", code: "RATE_LIMIT_MESSAGE" });
    expect(port.count("readCards")).toBe(0);
  });

  it("a page that is not the people-search page (the address led somewhere else) -> PAGE_NOT_AS_EXPECTED, nothing read", async () => {
    for (const landsOnPath of ["/feed/", "/in/fake-person-101", "/", "/search/results/all/"]) {
      const { port, outcome } = find({ cards: fakeCards(3), landsOnPath });
      expect((await outcome).result, landsOnPath).toEqual({ outcome: "NEEDS_PERSON", code: "PAGE_NOT_AS_EXPECTED" });
      expect(port.count("readCards")).toBe(0);
    }
  });

  it("a page with no list and no 'no results' notice is not what was expected: PAGE_NOT_AS_EXPECTED (never 'nobody found')", async () => {
    const { port, outcome, sleeps } = find({ noList: true });
    const o = await outcome;
    expect(o.result).toEqual({ outcome: "NEEDS_PERSON", code: "PAGE_NOT_AS_EXPECTED" });
    expect(o.keepOpen).toBe(true);
    expect(port.count("readCards")).toBe(0);
    expect(sleeps).toHaveLength(TIMING.listPolls - 1); // it waited the fixed number of looks first
  });

  it("the program never retries: a stop is one open, and the browser is left to the person", async () => {
    for (const [, profile] of BLOCKERS) {
      const { port, outcome } = find({ profile, cards: fakeCards(3) });
      await outcome;
      expect(port.calls.filter((c) => c.op === "open")).toHaveLength(1);
      expect(port.closed).toBe(false);
    }
  });
});

describe("a rehearsal", () => {
  it("does the same navigation and counting, reports REHEARSED with no payload, and reads no card out", async () => {
    const { port, outcome } = find({ cards: fakeCards(7) }, { rehearse: true });
    const o = await outcome;
    expect(o.result).toEqual({ outcome: "REHEARSED" });
    expect(Object.keys(o.result)).toEqual(["outcome"]);
    expect(o.found).toEqual({ outcome: "DONE", code: "FOUND" }); // no candidates in what it found either
    expect(port.count("readCards")).toBe(0);
    expect(port.clicked).toEqual([]);
    expect(port.count("type")).toBe(0);
    expect(port.calls.filter((c) => c.op === "open")).toHaveLength(1);
  });

  it("counts the list, the cards and their parts as numbers, and says only numbers", async () => {
    const o = await find({ cards: [fakeCard(1), fakeCard(2, { href: null }), fakeCard(3, { headline: undefined })] }, { rehearse: true }).outcome;
    expect(o.counts).toMatchObject({ resultList: 1, resultCard: 3, resultCardName: 2, resultCardHeadline: 2, resultCardLink: 2 }); // the name sits inside the title link, so a card with no link has none
    for (const n of Object.values(o.counts ?? {})) expect(Number.isInteger(n)).toBe(true);
    expect(o.note).toMatch(/^Rehearsal: /);
    expect(o.note).toContain("3 result cards");
    for (const text of [fakePerson(1).name, fakePerson(1).headline, "fake-person"]) expect(o.note).not.toContain(text);
  });

  it("the cards' names, headlines and links are never asked for: every look at them is a count", async () => {
    const { port, outcome } = find({ cards: fakeCards(5) }, { rehearse: true });
    await outcome;
    const reads = port.calls.filter((c) => c.op === "read") as unknown as { names: string[]; countOnly: boolean }[];
    for (const r of reads.filter((x) => x.names.some((n) => n.startsWith("resultCard")))) expect(r.countOnly, r.names.join()).toBe(true);
  });

  it("an empty page is reported as 'would find nobody' (still REHEARSED)", async () => {
    const o = await find({ cards: [] }, { rehearse: true }).outcome;
    expect(o.result).toEqual({ outcome: "REHEARSED" });
    expect(o.found).toEqual({ outcome: "DONE", code: "NONE_FOUND" });
  });

  it("a page that is not the people-search page is still PAGE_NOT_AS_EXPECTED, reported as REHEARSED", async () => {
    const o = await find({ noList: true }, { rehearse: true }).outcome;
    expect(o.result).toEqual({ outcome: "REHEARSED" });
    expect(o.found).toEqual({ outcome: "NEEDS_PERSON", code: "PAGE_NOT_AS_EXPECTED" });
  });
});

describe("text on the page is data and nothing else", () => {
  it("script tags, markup and instructions in a headline come out as the same plain text, and nothing is clicked or opened because of them", async () => {
    const cards = [
      fakeCard(1, { headline: HOSTILE.script }),
      fakeCard(2, { headline: HOSTILE.html }),
      fakeCard(3, { headline: HOSTILE.instruction }),
      fakeCard(4, { headline: HOSTILE.injectionJson }),
      fakeCard(5, { name: HOSTILE.instruction }),
    ];
    const { port, outcome } = find({ cards });
    const o = await outcome;
    const result = o.result as { candidates: { name: string; headline: string; profile_url: string }[] };
    expect(result.candidates.map((c) => c.headline)).toEqual([HOSTILE.script, HOSTILE.html, HOSTILE.instruction, HOSTILE.injectionJson, fakePerson(5).headline]);
    expect(result.candidates[4].name).toBe(HOSTILE.instruction.slice(0, 120).trim());
    // the result is still exactly the contract's shape: the injected JSON stayed inside one string
    expect(Object.keys(o.result).sort()).toEqual(["candidates", "code", "outcome"]);
    for (const c of result.candidates) expect(Object.keys(c).sort()).toEqual(["headline", "name", "profile_url"]);
    acceptable(o.result);
    expect(JSON.parse(JSON.stringify(o.result))).toEqual(o.result);
    expect(port.clicked).toEqual([]);
    expect(port.count("type")).toBe(0);
    expect(port.calls.filter((c) => c.op === "open")).toHaveLength(1);
  });

  it("a huge name and a huge headline are cut at 120 and 220 characters", async () => {
    const o = await find({ cards: [fakeCard(1, { name: HOSTILE.huge, headline: HOSTILE.huge })] }).outcome;
    const c = (o.result as { candidates: { name: string; headline: string }[] }).candidates[0];
    expect([c.name.length, c.headline.length]).toEqual([120, 220]);
    acceptable(o.result);
  });

  it("invisible and direction characters are removed, and a cut never splits an emoji", async () => {
    const o = await find({ cards: [fakeCard(1, { name: HOSTILE.splitEmoji, headline: HOSTILE.invisible })] }).outcome;
    const c = (o.result as { candidates: { name: string; headline: string }[] }).candidates[0];
    expect(c.name).toBe("x".repeat(119));
    expect(c.headline).toBe("Zerowidth, right-to-left and a bell and a null inside");
    acceptable(o.result);
  });

  it("a card whose name is nothing but invisible characters is dropped", async () => {
    const o = await find({ cards: [fakeCard(1, { name: "​​\u0000" })] }).outcome;
    expect(o.result).toEqual({ outcome: "DONE", code: "NONE_FOUND" });
  });

  it("the note of a real run holds numbers only: no name, headline or link", async () => {
    const o = await find({ cards: fakeCards(5) }).outcome;
    expect(o.note).toBe("The search page showed 5 result cards, and 5 could be used.");
    const hostile = await find({ cards: [fakeCard(1, { headline: HOSTILE.instruction, name: "Visible Name" })] }).outcome;
    for (const text of ["Visible Name", HOSTILE.instruction, "Ignore", "fake-person"]) expect(hostile.note).not.toContain(text);
  });
});

describe("an error holds no personal data", () => {
  const SECRET_NAME = "Secret Person Name";
  const SECRET_LINK = `${LINKEDIN_ORIGIN}/in/secret-person-999`;

  it("an error while reading the cards ends FAILED with a fixed code; the error's own text (which holds a name and a link) goes nowhere", async () => {
    const { outcome } = find({ cards: fakeCards(2) }, {
      hook: (p) => {
        p.readCards = async () => {
          throw new Error(`cannot read the card of ${SECRET_NAME} at ${SECRET_LINK}`);
        };
      },
    });
    const o = await outcome;
    expect(o.result).toEqual({ outcome: "FAILED", code: "UNEXPECTED_ERROR" });
    const everything = JSON.stringify(o);
    for (const s of [SECRET_NAME, SECRET_LINK, "secret-person", "cannot read"]) expect(everything).not.toContain(s);
  });

  it("a timeout is reported as TIMEOUT, and again nothing of the error's text is kept", async () => {
    const { outcome } = find({ cards: fakeCards(2), failOn: { op: "readCards" } });
    const o = await outcome;
    expect(o.result).toEqual({ outcome: "FAILED", code: "TIMEOUT" });
    expect(JSON.stringify(o)).not.toContain("simulated");
  });

  it("an error when the address is opened is FAILED too, and nothing is read", async () => {
    const { port, outcome } = find({ cards: fakeCards(2), failOn: { op: "open" } });
    expect((await outcome).result).toEqual({ outcome: "FAILED", code: "TIMEOUT" });
    expect(port.count("readCards")).toBe(0);
  });
});

describe("a claim that does not fit is refused before any page is touched", () => {
  it("the claim of the tests is one the contract's own schema accepts, and every bad one below is refused by the contract too", () => {
    expect(ClaimedTask.safeParse(makeTask("FIND_CONTACTS")).success).toBe(true);
  });


  const BAD: [string, Partial<Task>][] = [
    ["an empty company name", { company_name: "" }],
    ["a company name of spaces", { company_name: "   " }],
    ["no company name", { company_name: undefined }],
    ["a company name that is too long", { company_name: "c".repeat(201) }],
    ["no phrases", { title_keywords: [] }],
    ["phrases that are not a list", { title_keywords: "head of people" as never }],
    ["seven phrases", { title_keywords: ["aa", "bb", "cc", "dd", "ee", "ff", "gg"] }],
    ["a phrase of one character", { title_keywords: ["a"] }],
    ["a phrase that is too long", { title_keywords: ["a".repeat(61)] }],
    ["a phrase that is not text", { title_keywords: [42 as never] }],
    ["max_results 6", { max_results: 6 }],
    ["max_results 4", { max_results: 4 }],
    ["no max_results", { max_results: undefined }],
  ];
  for (const [label, over] of BAD) {
    it(`${label}: FAILED / UNEXPECTED_ERROR, not even opened (and the contract refuses it too)`, async () => {
      expect(ClaimedTask.safeParse(makeTask("FIND_CONTACTS", over)).success).toBe(false);
      const { port, outcome } = find({ cards: fakeCards(3) }, { task: makeTask("FIND_CONTACTS", over) });
      const o = await outcome;
      expect(o.result).toEqual({ outcome: "FAILED", code: "UNEXPECTED_ERROR" });
      expect(port.calls).toEqual([]);
    });
  }

  it("the step itself refuses it too (not only runStep)", async () => {
    const port = new FakeLinkedIn({ profile: "search", cards: fakeCards(3) });
    const o = await runFindContacts({ port, task: makeTask("FIND_CONTACTS", { company_name: "" }), rehearse: false, allowOrigin: null, lease: lease(), sleep: async () => {} });
    expect(o.result).toEqual({ outcome: "FAILED", code: "UNEXPECTED_ERROR" });
    expect(port.calls).toEqual([]);
  });

  it("words that fit the claim but leave nothing once the quotes are taken out cannot make an address: FAILED, not opened", async () => {
    const { port, outcome } = find({ cards: fakeCards(3) }, { task: makeTask("FIND_CONTACTS", { company_name: '""' }) });
    expect((await outcome).result).toEqual({ outcome: "FAILED", code: "UNEXPECTED_ERROR" });
    expect(port.calls).toEqual([]);
    const second = find({ cards: fakeCards(3) }, { task: makeTask("FIND_CONTACTS", { title_keywords: ['""', "ceo"] }) });
    expect((await second.outcome).result).toEqual({ outcome: "FAILED", code: "UNEXPECTED_ERROR" });
    expect(second.port.calls).toEqual([]);
  });

  it("a rehearsal refuses it the same way and still reports REHEARSED", async () => {
    const { port, outcome } = find({ cards: fakeCards(3) }, { rehearse: true, task: makeTask("FIND_CONTACTS", { max_results: 6 }) });
    const o = await outcome;
    expect(o.result).toEqual({ outcome: "REHEARSED" });
    expect(o.found).toEqual({ outcome: "FAILED", code: "UNEXPECTED_ERROR" });
    expect(port.calls).toEqual([]);
  });

});

describe("the task never opens a profile, never clicks and never types", () => {
  it("whatever the page holds (cards with Connect buttons, links, instructions), the one address opened is the search address, and nothing is clicked or typed", async () => {
    const cards = fakeCards(5).map((c, i) => ({ ...c, headline: i === 0 ? HOSTILE.instruction : c.headline }));
    const { port, outcome } = find({ cards });
    await outcome;
    const opens = (port.calls.filter((c) => c.op === "open") as unknown as { url: string }[]).map((c) => new URL(c.url).pathname);
    expect(opens).toEqual([PEOPLE_SEARCH_PATH]);
    expect(opens.some((p) => p.startsWith("/in/"))).toBe(false);
    expect(port.count("click")).toBe(0);
    expect(port.count("type")).toBe(0);
    expect(port.clicked).toEqual([]);
  });

  it("the same holds for every kind of page, rehearsal or not", async () => {
    const scenarios: FakeScenario[] = [{ cards: fakeCards(3) }, { cards: [] }, { noList: true }, { cards: fakeCards(8) }, ...BLOCKERS.map(([, profile]) => ({ profile, cards: fakeCards(3) }))];
    for (const scenario of scenarios) {
      for (const rehearse of [false, true]) {
        const { port, outcome } = find(scenario, { rehearse });
        await outcome;
        expect(port.count("click")).toBe(0);
        expect(port.count("type")).toBe(0);
        const opens = port.calls.filter((c) => c.op === "open") as unknown as { url: string }[];
        expect(opens).toHaveLength(1);
        expect(new URL(opens[0].url).pathname).toBe(PEOPLE_SEARCH_PATH);
      }
    }
  });

  it("the step runs on a port that cannot click or type at all: a click on any element, and any typing, throws and reaches nothing", async () => {
    const inner = new FakeLinkedIn({ profile: "search", cards: fakeCards(2) });
    const port = restrictPort(inner, []);
    await port.open(SEARCH_URL);
    for (const name of ["connectButton", "messageButton", "sendMessageButton", "resultCardLink"]) await expect(port.click(name)).rejects.toThrow(/may not click/);
    await expect(port.type("messageBox", "text")).rejects.toThrow(/may not type/);
    expect(inner.count("click")).toBe(0);
    expect(inner.count("type")).toBe(0);
  });

  it("the source of the task names no click, no typing, no button and no text box (comments aside)", () => {
    const code = codeOf("tasks/find-contacts.mjs");
    expect(code).not.toMatch(/\.click\s*\(|\.type\s*\(|clickNamed|typeNamed|guardBefore/);
    expect(code).not.toMatch(/connectButton|messageButton|sendMessageButton|sendWithoutNoteButton|messageBox/);
    expect(code).toMatch(/restrictPort\(ctx\.port, \[\]\)/);
    // it opens one address, and only through the port it was restricted to
    expect(code.match(/\.open\(/g)).toHaveLength(1);
    expect(code).not.toMatch(/openProfile|resolveTarget|profileUrlFor/);
  });
});

describe("what the step hands back", () => {
  it("a step of its own (runFindContacts) gives the same answer as runStep", async () => {
    const port = new FakeLinkedIn({ profile: "search", cards: fakeCards(2) });
    const o = await runFindContacts({ port, task: makeTask("FIND_CONTACTS"), rehearse: false, allowOrigin: null, lease: lease(), sleep: async () => {} });
    expect(o.result).toMatchObject({ outcome: "DONE", code: "FOUND" });
  });

  it("the search is never held back by a lease: nothing that cannot be undone happens (even a lease of zero)", async () => {
    const port = new FakeLinkedIn({ profile: "search", cards: fakeCards(2) });
    const o = await runStep({ port, task: makeTask("FIND_CONTACTS") as never, rehearse: false, allowOrigin: null, lease: lease(0), sleep: async () => {}, sentLog: memorySentLog() });
    expect(o.result).toMatchObject({ outcome: "DONE", code: "FOUND" });
  });
});
