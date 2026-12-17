/**
 * The companion cannot import the TypeScript contract at run time, so it keeps a copy of the constants it needs. This file fails when the copy and the contract drift apart, and it tests the
 * profile-link rule and the origin rule (the only addresses the program ever opens).
 */
import { describe, expect, it } from "vitest";
import {
  CHECK_RESULT_CODES as C_CHECK,
  COMPANION_STATES as C_STATES,
  CONNECT_RESULT_CODES as C_CONNECT,
  ClaimedTask,
  DEVICE_LABEL_MAX as C_LABEL_MAX,
  DEVICE_TOKEN_RE as C_TOKEN_RE,
  DONE_CODES_BY_KIND as C_DONE_BY_KIND,
  FAILURE_CODES as C_FAILURE,
  FIND_RESULT_CODES as C_FIND,
  LINKEDIN_API_VERSION,
  LINKEDIN_CONTACT_NAME_MAX,
  LINKEDIN_FIND_MAX_CANDIDATES,
  LINKEDIN_FIND_MAX_TITLES,
  LINKEDIN_FIND_TITLE_MAX_CHARS,
  LINKEDIN_LEASE_SECONDS,
  LINKEDIN_MESSAGE_MAX_CHARS,
  LINKEDIN_POLL_MIN_SECONDS,
  LINKEDIN_PROFILE_SLUG_FORBIDDEN_RE,
  LINKEDIN_PROFILE_URL_RE,
  LINKEDIN_REPLY_MAX_MESSAGES,
  LINKEDIN_REPLY_TEXT_MAX_CHARS,
  MESSAGE_RESULT_CODES as C_MESSAGE,
  NEEDS_PERSON_CODES as C_NEEDS,
  NO_TASK_REASONS as C_REASONS,
  PAIRING_CODE_RE as C_PAIRING_RE,
  PersonCard,
  REPLY_RESULT_CODES as C_REPLY,
  TASK_KINDS as C_KINDS,
  doneShapeFitsKind as contractDoneShapeFitsKind,
  normalizeLinkedInProfileUrl,
} from "../../lib/contracts/linkedin";
import * as P from "../src/protocol.mjs";
import { PERSON_NEEDED_TEXT, NO_TASK_TEXT } from "../src/messages.mjs";
import { CARDS, ELEMENTS, ELEMENT_NAMES } from "../src/selectors.mjs";
import {
  PEOPLE_SEARCH_PATH,
  PROFILE_SLUG_FORBIDDEN_RE,
  PROFILE_URL_RE,
  allowedOrigins,
  buildPeopleSearchQuery,
  buildPeopleSearchUrl,
  isAllowedOrigin,
  isPeopleSearchPage,
  isProfilePage,
  isProfileUrl,
  normalizeProfileLink,
  parseAllowOrigin,
  profilePathOf,
  profileUrlFor,
  resolveTarget,
} from "../src/linkedin-urls.mjs";
import { HOSTILE, LINKEDIN_HOST, LINKEDIN_ORIGIN, lookalikeLinks, pastedForm } from "./mock-linkedin/fixtures.mjs";

describe("the copy of the contract constants", () => {
  it("matches the contract", () => {
    expect(P.API_VERSION).toBe(LINKEDIN_API_VERSION);
    expect(P.TASK_KINDS).toEqual([...C_KINDS]);
    expect(P.NO_TASK_REASONS).toEqual([...C_REASONS]);
    expect(P.COMPANION_STATES).toEqual([...C_STATES]);
    expect(P.CONNECT_RESULT_CODES).toEqual([...C_CONNECT]);
    expect(P.CHECK_RESULT_CODES).toEqual([...C_CHECK]);
    expect(P.MESSAGE_RESULT_CODES).toEqual([...C_MESSAGE]);
    expect(P.FIND_RESULT_CODES).toEqual([...C_FIND]);
    expect(P.REPLY_RESULT_CODES).toEqual([...C_REPLY]);
    expect(P.DONE_CODES_BY_KIND).toEqual(Object.fromEntries(Object.entries(C_DONE_BY_KIND).map(([k, v]) => [k, [...v]])));
    expect(P.NEEDS_PERSON_CODES).toEqual([...C_NEEDS]);
    expect(P.FAILURE_CODES).toEqual([...C_FAILURE]);
    expect(P.LEASE_SECONDS).toBe(LINKEDIN_LEASE_SECONDS);
    expect(P.MESSAGE_MAX_CHARS).toBe(LINKEDIN_MESSAGE_MAX_CHARS);
    expect(P.POLL_MIN_SECONDS).toBe(LINKEDIN_POLL_MIN_SECONDS);
    expect(P.DEVICE_LABEL_MAX).toBe(C_LABEL_MAX);
    // CR-018: the numbers of the two new kinds
    expect(P.FIND_MAX_CANDIDATES).toBe(LINKEDIN_FIND_MAX_CANDIDATES);
    expect(P.FIND_MAX_TITLES).toBe(LINKEDIN_FIND_MAX_TITLES);
    expect(P.FIND_TITLE_MAX_CHARS).toBe(LINKEDIN_FIND_TITLE_MAX_CHARS);
    expect(P.REPLY_MAX_MESSAGES).toBe(LINKEDIN_REPLY_MAX_MESSAGES);
    expect(P.REPLY_TEXT_MAX_CHARS).toBe(LINKEDIN_REPLY_TEXT_MAX_CHARS);
    expect(P.CARD_NAME_MAX_CHARS).toBe(LINKEDIN_CONTACT_NAME_MAX);
    expect(P.PAIRING_CODE_RE.source).toBe(C_PAIRING_RE.source);
    expect(P.DEVICE_TOKEN_RE.source).toBe(C_TOKEN_RE.source);
  });

  it("has a plain sentence for every NEEDS_PERSON code and every reason for no task", () => {
    for (const code of C_NEEDS) expect(PERSON_NEEDED_TEXT[code as keyof typeof PERSON_NEEDED_TEXT], code).toMatch(/^A person is needed: /);
    for (const reason of C_REASONS) expect(NO_TASK_TEXT[reason as keyof typeof NO_TASK_TEXT], reason).toBeTruthy();
  });

  it("builds the route paths of the contract", () => {
    expect(P.ROUTES.pair).toBe("/api/companion/pair");
    expect(P.ROUTES.heartbeat).toBe("/api/companion/heartbeat");
    expect(P.ROUTES.claim).toBe("/api/companion/claim");
    expect(P.ROUTES.result("0b1c-2d")).toBe("/api/companion/tasks/0b1c-2d/result");
    expect(P.ROUTES.result("a/b")).toBe("/api/companion/tasks/a%2Fb/result");
  });
});

describe("the profile-link rule", () => {
  it("is the contract's own pattern", () => {
    expect(PROFILE_URL_RE.source).toBe(LINKEDIN_PROFILE_URL_RE.source);
    expect(PROFILE_URL_RE.flags).toBe(LINKEDIN_PROFILE_URL_RE.flags);
  });

  it("refuses a slug with an encoded dot, slash or backslash, with the contract's own pattern", () => {
    expect(PROFILE_SLUG_FORBIDDEN_RE.source).toBe(LINKEDIN_PROFILE_SLUG_FORBIDDEN_RE.source);
    expect(PROFILE_SLUG_FORBIDDEN_RE.flags).toBe(LINKEDIN_PROFILE_SLUG_FORBIDDEN_RE.flags);
    for (const slug of ["%2e%2e", "%2E%2E", "a%2fb", "a%2Fb", "a%5cb", "a%5Cb", "abc%2e"]) {
      expect(isProfileUrl(profileUrlFor(slug)), slug).toBe(false);
      expect(resolveTarget(profileUrlFor(slug), null), slug).toBeNull();
      expect(resolveTarget(profileUrlFor(slug), "http://127.0.0.1:4010"), slug).toBeNull();
    }
  });

  it("the browser reads the path of an accepted link as exactly /in/<slug>", () => {
    for (const slug of ["abc", "a-b_c%20d", "quentin-7731", "x".repeat(100)]) {
      expect(new URL(profileUrlFor(slug)).pathname).toBe(`/in/${slug}`);
      expect(profilePathOf(profileUrlFor(slug))).toBe(`/in/${slug}`);
    }
    expect(profilePathOf(profileUrlFor("%2e%2e"))).toBeNull();
    expect(profilePathOf("https://evil.example/in/abc")).toBeNull();
  });

  it("accepts what the server hands out, which is what the contract's normalizer produces", () => {
    const stored = normalizeLinkedInProfileUrl(pastedForm("Some-Person-123"));
    expect(stored).not.toBeNull();
    expect(isProfileUrl(stored)).toBe(true);
    expect(isProfileUrl(profileUrlFor("abc"))).toBe(true);
    expect(isProfileUrl(profileUrlFor("a-b_c%20d"))).toBe(true);
  });

  const good = profileUrlFor("quentin-7731");
  it.each([
    ...lookalikeLinks("quentin-7731"),
    ["another host", "https://evil.example/in/quentin-7731"],
    ["a slug that is too short", profileUrlFor("ab")],
    ["a slug that is too long", profileUrlFor("a".repeat(101))],
    ["an empty string", ""],
    ["something that is not a string", undefined],
    ["a number", 42],
  ])("refuses %s", (_label, value) => {
    expect(isProfileUrl(value)).toBe(false);
    expect(resolveTarget(value as string, null)).toBeNull();
    expect(resolveTarget(value as string, "http://127.0.0.1:4010")).toBeNull();
  });

  it("opens the profile link itself, and with a local stand-in origin only the path moves", () => {
    expect(resolveTarget(good, null)).toBe(good);
    expect(resolveTarget(good, "http://127.0.0.1:4010")).toBe("http://127.0.0.1:4010/in/quentin-7731");
  });
});

describe("the profile page rule (the page the browser must be on)", () => {
  const link = profileUrlFor("quentin-7731");
  const at = (origin: string, path: string) => ({ origin, path });

  it("accepts exactly /in/<slug> on LinkedIn's origin, with or without one trailing slash", () => {
    expect(isProfilePage(at(LINKEDIN_ORIGIN, "/in/quentin-7731"), link, null)).toBe(true);
    expect(isProfilePage(at(LINKEDIN_ORIGIN, "/in/quentin-7731/"), link, null)).toBe(true);
  });

  it.each([
    ["the feed", "/feed/"],
    ["the start page", "/"],
    ["a path below", "/in/quentin-7731/details/experience"],
    ["another person", "/in/someone-else"],
    ["a name that only starts the same", "/in/quentin-77311"],
    ["upper case", "/in/QUENTIN-7731"],
    ["two trailing slashes", "/in/quentin-7731//"],
    ["an empty path", ""],
  ])("refuses %s", (_label, path) => {
    expect(isProfilePage(at(LINKEDIN_ORIGIN, path), link, null)).toBe(false);
  });

  it("the origin must be the one that was opened: LinkedIn's, or only the stand-in page named by --allow-origin", () => {
    expect(isProfilePage(at("https://elsewhere.example", "/in/quentin-7731"), link, null)).toBe(false);
    expect(isProfilePage(at("http://127.0.0.1:4010", "/in/quentin-7731"), link, null)).toBe(false);
    expect(isProfilePage(at("http://127.0.0.1:4010", "/in/quentin-7731"), link, "http://127.0.0.1:4010")).toBe(true);
    expect(isProfilePage(at(LINKEDIN_ORIGIN, "/in/quentin-7731"), link, "http://127.0.0.1:4010")).toBe(false);
  });

  it("refuses anything when the task's link is not a profile link, or the location is not an object", () => {
    expect(isProfilePage(at(LINKEDIN_ORIGIN, "/in/quentin-7731"), "https://evil.example/in/quentin-7731", null)).toBe(false);
    expect(isProfilePage(at(LINKEDIN_ORIGIN, "/in/%2e%2e"), profileUrlFor("%2e%2e"), null)).toBe(false);
    expect(isProfilePage(undefined, link, null)).toBe(false);
    expect(isProfilePage({ origin: 1, path: 2 } as never, link, null)).toBe(false);
  });
});

describe("the allowed origins", () => {
  it("are LinkedIn's alone unless a test names a local stand-in", () => {
    expect(allowedOrigins(null)).toEqual([LINKEDIN_ORIGIN]);
    expect(allowedOrigins(undefined)).toEqual([LINKEDIN_ORIGIN]);
    expect(isAllowedOrigin(LINKEDIN_ORIGIN, null)).toBe(true);
    expect(isAllowedOrigin("http://127.0.0.1:4010", null)).toBe(false);
    expect(isAllowedOrigin("https://elsewhere.example", null)).toBe(false);
    expect(isAllowedOrigin("http://127.0.0.1:4010", "http://127.0.0.1:4010")).toBe(true);
    expect(isAllowedOrigin("http://127.0.0.1:4011", "http://127.0.0.1:4010")).toBe(false);
    expect(isAllowedOrigin("https://elsewhere.example", "http://127.0.0.1:4010")).toBe(false);
  });

  it.each([
    ["http://127.0.0.1:4010", "http://127.0.0.1:4010"],
    ["http://localhost:4010", "http://localhost:4010"],
    ["http://[::1]:4010", "http://[::1]:4010"],
    ["http://127.0.0.1:4010/", "http://127.0.0.1:4010"],
  ])("--allow-origin accepts %s", (value, origin) => {
    expect(parseAllowOrigin(value)).toBe(origin);
  });

  it.each([
    "https://127.0.0.1:4010",
    "http://127.0.0.1",
    "http://192.168.1.5:4010",
    "http://example.com:4010",
    "http://user@127.0.0.1:4010",
    "http://127.0.0.1:4010/path",
    "http://127.0.0.1:4010/?a=1",
    LINKEDIN_ORIGIN,
    "127.0.0.1:4010",
    "",
    undefined,
  ])("--allow-origin refuses %s", (value) => {
    expect(parseAllowOrigin(value as string)).toBeNull();
  });
});

describe("the element names", () => {
  it("are all CSS selectors, and only the four text elements may be read as text", () => {
    expect(ELEMENT_NAMES.length).toBeGreaterThan(5);
    for (const name of ELEMENT_NAMES) expect(ELEMENTS[name as keyof typeof ELEMENTS].css.length, name).toBeGreaterThan(3);
    // CR-018 added `theirMessage` (the contact's own messages, read by CHECK_REPLY only). The result cards are read through CARDS, not through a text element.
    expect(ELEMENT_NAMES.filter((n) => "text" in ELEMENTS[n as keyof typeof ELEMENTS]).sort()).toEqual(["messageBox", "noticeText", "ownMessage", "theirMessage"]);
  });

  it("theirMessage is the only element that names how many texts it returns, and it is five", () => {
    const withLast = ELEMENT_NAMES.filter((n) => "last" in ELEMENTS[n as keyof typeof ELEMENTS]);
    expect(withLast).toEqual(["theirMessage"]);
    expect((ELEMENTS.theirMessage as { last: number }).last).toBe(LINKEDIN_REPLY_MAX_MESSAGES);
  });

  it("holds the new selectors of CR-018 in this one file (the guessed ones the owner must check in the first rehearsal)", () => {
    for (const name of ["threadList", "theirMessage", "closeConversationButton", "resultList", "resultEmpty", "resultCard", "resultCardName", "resultCardHeadline", "resultCardLink"]) {
      expect(ELEMENT_NAMES, name).toContain(name);
    }
    expect(CARDS.item).toBe(ELEMENTS.resultCard.css);
    expect(ELEMENTS.resultCardName.css).toBe(`${CARDS.item} ${CARDS.name}`);
    expect(ELEMENTS.resultCardLink.css).toBe(`${CARDS.item} ${CARDS.link}`);
    expect(ELEMENTS.closeConversationButton).toMatchObject({ single: true });
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// CR-018 phases F2 and F3
// ---------------------------------------------------------------------------------------------------------------------

describe("the claims of the two new kinds against the contract", () => {
  const lease = new Date(Date.now() + 300_000).toISOString();
  const find = (over: Record<string, unknown> = {}) => ({ task_id: "t-1", kind: "FIND_CONTACTS", lease_expires_at: lease, company_name: "Fakeplace Test Clinics", title_keywords: ["head of people", "hr director"], max_results: 5, ...over });
  const reply = (over: Record<string, unknown> = {}) => ({ task_id: "t-2", kind: "CHECK_REPLY", profile_url: profileUrlFor("fake-person-101"), lease_expires_at: lease, max_messages: 5, ...over });

  const CASES: [string, Record<string, unknown>][] = [
    ["a good search", find()],
    ["a search with one phrase", find({ title_keywords: ["ceo"] })],
    ["a search with six phrases", find({ title_keywords: ["aa", "bb", "cc", "dd", "ee", "ff"] })],
    ["a search with seven phrases", find({ title_keywords: ["aa", "bb", "cc", "dd", "ee", "ff", "gg"] })],
    ["a search with no phrase", find({ title_keywords: [] })],
    ["a phrase of one character", find({ title_keywords: ["a"] })],
    ["a phrase of 60 characters", find({ title_keywords: ["a".repeat(60)] })],
    ["a phrase of 61 characters", find({ title_keywords: ["a".repeat(61)] })],
    ["a phrase that is not a string", find({ title_keywords: [42] })],
    ["phrases that are not a list", find({ title_keywords: "head of people" })],
    ["a company name of 200 characters", find({ company_name: "c".repeat(200) })],
    ["a company name of 201 characters", find({ company_name: "c".repeat(201) })],
    ["an empty company name", find({ company_name: "" })],
    ["a company name of spaces", find({ company_name: "   " })],
    ["no company name", find({ company_name: undefined })],
    ["max_results 4", find({ max_results: 4 })],
    ["max_results 6", find({ max_results: 6 })],
    ["max_results as text", find({ max_results: "5" })],
    ["no max_results", find({ max_results: undefined })],
    ["a good conversation check", reply()],
    ["max_messages 4", reply({ max_messages: 4 })],
    ["max_messages 6", reply({ max_messages: 6 })],
    ["no max_messages", reply({ max_messages: undefined })],
  ];

  it.each(CASES)("%s: the program and the contract agree on whether it fits", (_label, task) => {
    expect(P.claimShapeFits(task)).toBe(ClaimedTask.safeParse(task).success);
  });

  it("the other kinds always fit here (their own steps check the profile link, the text and the hash)", () => {
    for (const kind of ["CONNECT", "CHECK_CONNECTION", "MESSAGE"]) expect(P.claimShapeFits({ kind })).toBe(true);
    expect(P.claimShapeFits(undefined)).toBe(true);
  });

  it("only FIND_CONTACTS has no profile link", () => {
    for (const kind of C_KINDS) expect(P.kindHasProfileLink(kind), kind).toBe(kind !== "FIND_CONTACTS");
  });
});

describe("the shape of a DONE result against the contract", () => {
  const card = { name: "Fake Person 1", headline: "Head of People", profile_url: profileUrlFor("fake-person-101") };
  const bodies: [string, string, { code: string; candidates?: unknown[]; messages?: unknown[] }][] = [
    ["FIND_CONTACTS", "FOUND with one card", { code: "FOUND", candidates: [card] }],
    ["FIND_CONTACTS", "FOUND with five cards", { code: "FOUND", candidates: Array(5).fill(card) }],
    ["FIND_CONTACTS", "FOUND with six cards", { code: "FOUND", candidates: Array(6).fill(card) }],
    ["FIND_CONTACTS", "FOUND with none", { code: "FOUND" }],
    ["FIND_CONTACTS", "FOUND with none in a list", { code: "FOUND", candidates: [] }],
    ["FIND_CONTACTS", "NONE_FOUND with none", { code: "NONE_FOUND" }],
    ["FIND_CONTACTS", "NONE_FOUND with a card", { code: "NONE_FOUND", candidates: [card] }],
    ["FIND_CONTACTS", "FOUND with a message", { code: "FOUND", candidates: [card], messages: [{ text: "x" }] }],
    ["CHECK_REPLY", "NEW_MESSAGES with one", { code: "NEW_MESSAGES", messages: [{ text: "x" }] }],
    ["CHECK_REPLY", "NEW_MESSAGES with five", { code: "NEW_MESSAGES", messages: Array(5).fill({ text: "x" }) }],
    ["CHECK_REPLY", "NEW_MESSAGES with six", { code: "NEW_MESSAGES", messages: Array(6).fill({ text: "x" }) }],
    ["CHECK_REPLY", "NEW_MESSAGES with none", { code: "NEW_MESSAGES" }],
    ["CHECK_REPLY", "NO_NEW_MESSAGES with none", { code: "NO_NEW_MESSAGES" }],
    ["CHECK_REPLY", "NO_NEW_MESSAGES with a message", { code: "NO_NEW_MESSAGES", messages: [{ text: "x" }] }],
    ["CHECK_REPLY", "NO_THREAD with none", { code: "NO_THREAD" }],
    ["CHECK_REPLY", "NEW_MESSAGES with a card", { code: "NEW_MESSAGES", messages: [{ text: "x" }], candidates: [card] }],
    ["CONNECT", "REQUESTED with a card", { code: "REQUESTED", candidates: [card] }],
    ["MESSAGE", "DELIVERED with a message", { code: "DELIVERED", messages: [{ text: "x" }] }],
    ["CHECK_CONNECTION", "ACCEPTED with none", { code: "ACCEPTED" }],
  ];
  it.each(bodies)("%s: %s", (kind, _label, body) => {
    expect(P.doneShapeFitsKind(kind, body)).toBe(contractDoneShapeFitsKind(kind as never, body));
  });

  it("the codes of the five kinds are all different, and a code knows its kind", () => {
    const all = P.ALL_DONE_CODES;
    expect(new Set(all).size).toBe(all.length);
    for (const [kind, codes] of Object.entries(P.DONE_CODES_BY_KIND)) for (const code of codes) expect([P.kindOfDoneCode(code), P.doneCodeFitsKind(kind, code)], code).toEqual([kind, true]);
    expect(P.doneCodeFitsKind("FIND_CONTACTS", "NEW_MESSAGES")).toBe(false);
    expect(P.doneCodeFitsKind("NOT_A_KIND", "FOUND")).toBe(false);
    expect(P.kindOfDoneCode("SOMETHING")).toBeNull();
  });
});

describe("the people-search address", () => {
  const COMPANY = "Fakeplace Test Clinics";
  const TITLES = ["head of people", "hr director"];

  it("is the company in quotes and the phrases in quotes joined with OR, as one encoded query value on the people-search path", () => {
    expect(buildPeopleSearchQuery(COMPANY, TITLES)).toBe('"Fakeplace Test Clinics" ("head of people" OR "hr director")');
    expect(buildPeopleSearchQuery(COMPANY, ["ceo"])).toBe('"Fakeplace Test Clinics" "ceo"');
    const url = buildPeopleSearchUrl(COMPANY, TITLES) as string;
    expect(url.startsWith(`${LINKEDIN_ORIGIN}${PEOPLE_SEARCH_PATH}?keywords=`)).toBe(true);
    const parsed = new URL(url);
    expect(parsed.origin).toBe(LINKEDIN_ORIGIN);
    expect(parsed.pathname).toBe(PEOPLE_SEARCH_PATH);
    expect([...parsed.searchParams.keys()]).toEqual(["keywords"]);
    expect(parsed.searchParams.get("keywords")).toBe(buildPeopleSearchQuery(COMPANY, TITLES));
    expect(url).not.toMatch(/[ "]/); // spaces and quotes are percent-encoded
  });

  it("encodes anything that could add a parameter, change the path or end the query", () => {
    const url = buildPeopleSearchUrl("Acme & Sons?x=1#frag/../../in/evil", ["head & chief", "a/b?c=d#e"]) as string;
    const parsed = new URL(url);
    expect(parsed.pathname).toBe(PEOPLE_SEARCH_PATH);
    expect(parsed.hash).toBe("");
    expect([...parsed.searchParams.keys()]).toEqual(["keywords"]);
    expect(parsed.searchParams.get("keywords")).toContain("Acme & Sons?x=1#frag/../../in/evil");
    expect(url).not.toMatch(/[&#](?!.*keywords)/); // no raw & or # outside the one encoded value
    expect((url.match(/\?/g) ?? []).length).toBe(1);
    expect((url.match(/&/g) ?? []).length).toBe(0);
  });

  it("takes quotes, backslashes, control and direction characters out of the words (a quote would end the phrase early)", () => {
    expect(buildPeopleSearchQuery('Acme "Best" \\ Ltd', ['"head" of\npeople', "\u201chr\u201d director"])).toBe('"Acme Best Ltd" ("head of people" OR "hr director")');
    expect(buildPeopleSearchQuery(HOSTILE.invisible, ["ok title"])).toBe('"Zero width, right-to-left and a bell and a null inside" "ok title"');
  });

  it("uses a phrase once, whatever its case", () => {
    expect(buildPeopleSearchQuery(COMPANY, ["HR Director", "hr director", "ceo"])).toBe('"Fakeplace Test Clinics" ("HR Director" OR "ceo")');
  });

  it("with a local stand-in origin only the origin changes", () => {
    const local = buildPeopleSearchUrl(COMPANY, TITLES, "http://127.0.0.1:4010") as string;
    expect(local.startsWith(`http://127.0.0.1:4010${PEOPLE_SEARCH_PATH}?keywords=`)).toBe(true);
    expect(local.slice(local.indexOf("?"))).toBe((buildPeopleSearchUrl(COMPANY, TITLES) as string).slice((buildPeopleSearchUrl(COMPANY, TITLES) as string).indexOf("?")));
  });

  it.each<[string, unknown, unknown]>([
    ["an empty company name", "", TITLES],
    ["a company name of spaces", "   ", TITLES],
    ["a company name of quotes only", '"" ""', TITLES],
    ["a company name that is not text", 42, TITLES],
    ["a company name of 201 characters", "c".repeat(201), TITLES],
    ["no phrases", COMPANY, []],
    ["phrases that are not a list", COMPANY, "head of people"],
    ["seven phrases", COMPANY, ["aa", "bb", "cc", "dd", "ee", "ff", "gg"]],
    ["an empty phrase", COMPANY, ["head of people", ""]],
    ["a phrase of one character", COMPANY, ["a"]],
    ["a phrase that is only quotes", COMPANY, ['""']],
    ["a phrase of 61 characters", COMPANY, ["a".repeat(61)]],
    ["a phrase that is not text", COMPANY, ["ok", null]],
    ["a missing company name", undefined, TITLES],
    ["missing phrases", COMPANY, undefined],
  ])("refuses %s (nothing is built)", (_label, company, titles) => {
    expect(buildPeopleSearchQuery(company, titles)).toBeNull();
    expect(buildPeopleSearchUrl(company, titles)).toBeNull();
    expect(buildPeopleSearchUrl(company, titles, "http://127.0.0.1:4010")).toBeNull();
  });

  it("takes the longest allowed input and stays within the length limits of the address", () => {
    const url = buildPeopleSearchUrl("c".repeat(200), Array.from({ length: 6 }, (_, i) => String(i).repeat(60)));
    expect(url).not.toBeNull();
    expect((url as string).length).toBeLessThan(4000);
    // the longest company name in characters that need the most encoding still fits the address limit or is refused, never cut
    const wide = buildPeopleSearchUrl("\u4e2d".repeat(200), Array.from({ length: 6 }, () => "\u4e2d".repeat(60)));
    expect(wide === null || (wide as string).length <= 4000).toBe(true);
  });

  it("recognizes the people-search page: that path on the origin that was opened, with or without the trailing slash", () => {
    expect(isPeopleSearchPage({ origin: LINKEDIN_ORIGIN, path: PEOPLE_SEARCH_PATH }, null)).toBe(true);
    expect(isPeopleSearchPage({ origin: LINKEDIN_ORIGIN, path: "/search/results/people" }, null)).toBe(true);
    for (const path of ["/search/results/all/", "/search/results/people/extra", "/feed/", "/in/someone-else", "/", "", "/search/results/people//"]) {
      expect(isPeopleSearchPage({ origin: LINKEDIN_ORIGIN, path }, null), path).toBe(false);
    }
    expect(isPeopleSearchPage({ origin: "https://elsewhere.example", path: PEOPLE_SEARCH_PATH }, null)).toBe(false);
    expect(isPeopleSearchPage({ origin: "http://127.0.0.1:4010", path: PEOPLE_SEARCH_PATH }, null)).toBe(false);
    expect(isPeopleSearchPage({ origin: "http://127.0.0.1:4010", path: PEOPLE_SEARCH_PATH }, "http://127.0.0.1:4010")).toBe(true);
    expect(isPeopleSearchPage({ origin: LINKEDIN_ORIGIN, path: PEOPLE_SEARCH_PATH }, "http://127.0.0.1:4010")).toBe(false);
    expect(isPeopleSearchPage(undefined as never, null)).toBe(false);
  });
});

describe("the profile link of a result card", () => {
  const slug = "fake-person-101";
  const stored = profileUrlFor(slug);

  it("accepts a personal profile link in every form the contract's normalizer accepts, and gives its stored form", () => {
    for (const input of [
      stored,
      `${stored}/`,
      `${stored}?miniProfileUrn=urn%3Ali%3Afs_miniProfile%3AFAKE1`,
      `${stored}/?trk=search`,
      `https://${LINKEDIN_HOST}/in/${slug}`,
      `https://${LINKEDIN_HOST.replace("www.", "")}/in/${slug}`,
      `http://${LINKEDIN_HOST}/in/${slug}`,
      stored.replace(slug, slug.toUpperCase()),
      `https://${LINKEDIN_HOST}/in/${slug}#top`,
      profileUrlFor("quentin-7731"),
      profileUrlFor("a-b_c%20d"),
    ]) {
      expect(normalizeProfileLink(input), input).toBe(normalizeLinkedInProfileUrl(input));
      expect(normalizeProfileLink(input), input).not.toBeNull();
      expect(isProfileUrl(normalizeProfileLink(input)), input).toBe(true);
    }
  });

  it("gives the same answer as the contract's normalizer for every look-alike address of the fixtures (accepted or refused, and the same stored form)", () => {
    for (const [label, link] of lookalikeLinks(slug)) expect(normalizeProfileLink(link), label).toBe(normalizeLinkedInProfileUrl(link) ?? null);
  });

  it("agrees with the contract's normalizer on every address that is NOT a personal profile link (it returns null for all of them)", () => {
    const bad = [
      ...lookalikeLinks(slug).map(([, link]) => link).filter((l) => !normalizeLinkedInProfileUrl(l)),
      `https://${LINKEDIN_HOST}/company/fakeplace-test-clinics/`,
      `https://${LINKEDIN_HOST}/in/`,
      `https://${LINKEDIN_HOST}/in/ab`,
      `https://${LINKEDIN_HOST}/in/${"a".repeat(101)}`,
      `https://${LINKEDIN_HOST}/feed/`,
      `https://${LINKEDIN_HOST}/search/results/people/?keywords=x`,
      `https://${LINKEDIN_HOST}/in/${slug}/details/experience/`,
      `https://evil.example/in/${slug}`,
      `https://${LINKEDIN_HOST}.evil.example/in/${slug}`,
      `https://user@${LINKEDIN_HOST}/in/${slug}`,
      `https://${LINKEDIN_HOST}:8443/in/${slug}`,
      `javascript:alert(1)`,
      `mailto:someone@example.com`,
      `data:text/html,<b>x</b>`,
      "",
      "   ",
      "x".repeat(301),
    ];
    for (const input of bad) {
      expect(normalizeLinkedInProfileUrl(input) ?? null, input).toBeNull();
      expect(normalizeProfileLink(input), input).toBeNull();
    }
    for (const notText of [undefined, null, 42, {}, []]) expect(normalizeProfileLink(notText as never)).toBeNull();
  });

  it("reads a path of the same site against LinkedIn's origin (a card may hold /in/<name> without a host)", () => {
    expect(normalizeProfileLink(`/in/${slug}?miniProfileUrn=x`)).toBe(stored);
    expect(normalizeProfileLink(`/in/${slug}/`)).toBe(stored);
    expect(normalizeProfileLink("/company/fakeplace/")).toBeNull();
    expect(normalizeProfileLink("/in/%2e%2e")).toBeNull();
    expect(normalizeProfileLink("//evil.example/in/abcdef")).toBeNull();
  });

  it("with a local stand-in origin, a path and that origin's own addresses are read, and still only LinkedIn's host besides", () => {
    const local = "http://127.0.0.1:4010";
    expect(normalizeProfileLink(`/in/${slug}?x=1`, local)).toBe(stored);
    expect(normalizeProfileLink(`${local}/in/${slug}`, local)).toBe(stored);
    expect(normalizeProfileLink(stored, local)).toBe(stored);
    expect(normalizeProfileLink(`http://127.0.0.1:4011/in/${slug}`, local)).toBeNull();
    expect(normalizeProfileLink(`http://user@127.0.0.1:4010/in/${slug}`, local)).toBeNull();
    expect(normalizeProfileLink(`${local}/company/x/`, local)).toBeNull();
    // without a stand-in origin the same address is refused
    expect(normalizeProfileLink(`${local}/in/${slug}`)).toBeNull();
  });

  it("a card of the result passes the contract's own PersonCard schema", () => {
    expect(PersonCard.safeParse({ name: "Fake Person 1", headline: "Head of People", profile_url: normalizeProfileLink(`/in/${slug}?x`) }).success).toBe(true);
  });
});

describe("cleaning text read from a page", () => {
  it("trims, collapses white space, and removes control, zero-width and direction characters", () => {
    expect(P.cleanText("  Fake   Person \n 1  ", 120)).toBe("Fake Person 1");
    expect(P.cleanText(HOSTILE.invisible, 120)).toBe("Zerowidth, right-to-left and a bell and a null inside");
    expect(P.cleanText("a\u0000b\u0007c\u200bd\u202ee\ufefff", 50)).toBe("abcdef");
  });

  it("cuts at the limit and never in the middle of a character", () => {
    expect(P.cleanText("abcdef", 3)).toBe("abc");
    const cut = P.cleanText(HOSTILE.splitEmoji, 120);
    expect(cut).toBe("x".repeat(119));
    expect(cut.length).toBeLessThanOrEqual(120);
    expect(P.cleanText("x".repeat(118) + "\u{1F600}", 120)).toBe("x".repeat(118) + "\u{1F600}");
    expect(P.cleanText(HOSTILE.huge, 2000).length).toBe(2000);
  });

  it("can keep the line breaks of a message (at most one empty line in a row)", () => {
    expect(P.cleanText(HOSTILE.lines, 2000, { keepLines: true })).toBe("First line\n\nSecond line with spaces tabs\nthird line");
    expect(P.cleanText(HOSTILE.lines, 2000)).toBe("First line Second line with spaces tabs third line");
  });

  it("gives an empty text for anything that is not text, or nothing but characters that are removed", () => {
    for (const v of [undefined, null, 42, {}, [], "", "   ", "\u200b\u200b", "\u0000"]) expect(P.cleanText(v, 50), String(v)).toBe("");
  });

  it("treats script tags and instructions as plain text: they come out unchanged", () => {
    expect(P.cleanText(HOSTILE.script, 500)).toBe(HOSTILE.script);
    expect(P.cleanText(HOSTILE.instruction, 500)).toBe(HOSTILE.instruction);
  });
});
