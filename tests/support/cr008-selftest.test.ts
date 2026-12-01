/**
 * Offline self-test for the CR-008 helpers (WS-QA). No network, no credentials, no backend code. Always runs (part of `npm run check`).
 * Test IDs: QA-SELF-30 (contract shapes), QA-SELF-31 (URL rules), QA-SELF-32 (name rule, list and link oracle), QA-SELF-33 (counts, leaks, switches).
 * The point: the oracle the live suites use must flag bad data and pass good data, otherwise a live pass would prove nothing.
 */
import { describe, expect, it } from "vitest";
import { MentionCounts, MentionList, type Mention } from "../../lib/contracts/mentions";
import {
  FIXTURE, cr008SkipReason, countsProblems, fixtureHints, isCompanyPageUrl, isDirectoryUrl, isPersonalProfileUrl, listProblems, mentionLeaks, namesCompany, normalizeUrl,
  readCounts, socialLinkProblems, socialPlatformOf, socialHostsInLog,
} from "./cr008";

const AT = "2026-12-01T10:00:00.000Z";
const CTX = { name: "Northwind Logistics", domain: "northwind.example" };
const mention = (over: Partial<Mention> = {}): Mention => ({
  id: "m1", company_id: "c1", run_id: "r1", platform: "NEWS", source_url: "https://freightnews.example/northwind-opens-depot", title: "Northwind Logistics opens a depot",
  snippet: "Northwind Logistics, the Leeds freight firm, opened a new depot.", retrieved_at: AT, ...over,
});
const list = (mentions: Mention[], links: MentionList["social_links"] = []): MentionList => ({ run_id: "r1", searched: true, social_links: links, mentions, message: null });

describe("QA-SELF-30 contract shapes the CR-008 suites rely on", () => {
  it("MentionList, counts and the limits", () => {
    expect(MentionList.safeParse(list([mention()])).success).toBe(true);
    expect(MentionList.safeParse(list([mention({ snippet: "x".repeat(301) })])).success, "a snippet over 300 characters is not a mention").toBe(false);
    expect(MentionList.safeParse(list(Array.from({ length: 13 }, (_, i) => mention({ id: `m${i}` })))).success, "more than 12 mentions").toBe(false);
    expect(MentionList.safeParse({ run_id: null, searched: false, social_links: [], mentions: [], message: "Public search is not set up yet" }).success).toBe(true);
    expect(MentionCounts.safeParse({ searches: 3, raw: 12, personal_removed: 2, not_about_company: 1, duplicates: 1, kept: 5, social_links: 3 }).success).toBe(true);
    expect(MentionCounts.safeParse({ searches: 4, raw: 12, personal_removed: 0, not_about_company: 0, duplicates: 0, kept: 0, social_links: 0 }).success, "a fourth search").toBe(false);
  });
  it("the fixtures and the optional mock hint do not fail", async () => {
    expect(FIXTURE.name.length).toBeGreaterThan(2);
    expect(FIXTURE.failName).not.toBe(FIXTURE.emptyName);
    expect(typeof (await fixtureHints()).found).toBe("boolean");
  });
});

describe("QA-SELF-31 URL rules (kickoff decision 4)", () => {
  it("personal profiles and posts are recognised", () => {
    for (const u of [
      "https://www.linkedin.com/in/jane-doe", "https://uk.linkedin.com/in/jane-doe-123", "https://linkedin.com/pub/jane/1/2/3", "https://linkedin.com/posts/jane_x-123", "https://linkedin.com/feed/update/urn:li:activity:1",
      "https://linkedin.com/pulse/our-year", "https://linkedin.com/groups/12345", "https://x.com/jane/status/123", "https://twitter.com/jane/status/9", "https://instagram.com/p/Cabc/", "https://instagram.com/reel/Cabc/",
      "https://instagram.com/stories/jane/1", "https://instagram.com/tv/Cabc", "https://facebook.com/people/Jane-Doe/100", "https://facebook.com/profile.php?id=1", "https://facebook.com/groups/club",
      "https://youtube.com/watch?v=abc", "https://youtube.com/shorts/abc", "https://youtube.com/user/jane",
    ]) expect(isPersonalProfileUrl(u), u).toBe(true);
  });
  it("company pages are not personal and are recognised as company pages", () => {
    for (const u of [
      "https://www.linkedin.com/company/northwind-logistics", "https://linkedin.com/school/northwind-academy/", "https://instagram.com/northwindlogistics/", "https://x.com/northwind", "https://twitter.com/northwind",
      "https://facebook.com/northwindlogistics", "https://youtube.com/@northwind", "https://youtube.com/channel/UC123",
    ]) {
      expect(isPersonalProfileUrl(u), u).toBe(false);
      expect(isCompanyPageUrl(u), u).toBe(true);
    }
    for (const u of ["https://linkedin.com/company", "https://x.com/northwind/status/1", "https://x.com/home", "https://instagram.com/p/Cabc/", "https://facebook.com/sharer.php", "https://youtube.com/watch?v=1", "https://news.example/company/x"]) expect(isCompanyPageUrl(u), u).toBe(false);
  });
  it("platform by registrable domain, directories, and URL normalisation", () => {
    expect(socialPlatformOf("https://uk.linkedin.com/company/x")).toBe("LINKEDIN");
    expect(socialPlatformOf("https://twitter.com/x")).toBe("X");
    expect(socialPlatformOf("https://linkedin.com.evil.example/company/x"), "a lookalike host is not LinkedIn").toBeNull();
    expect(socialPlatformOf("https://notlinkedin.com/company/x")).toBeNull();
    expect(isDirectoryUrl("https://www.crunchbase.com/organization/northwind")).toBe(true);
    expect(isDirectoryUrl("https://uk.indeed.com/cmp/northwind")).toBe(true);
    expect(isDirectoryUrl("https://freightnews.example/a")).toBe(false);
    expect(normalizeUrl("https://WWW.News.example/A/?utm=1#x")).toBe(normalizeUrl("http://news.example/a"));
  });
});

describe("QA-SELF-32 name rule and the list and link oracle", () => {
  it("the name is matched as whole words, or by domain", () => {
    expect(namesCompany("Northwind Logistics opens a depot", CTX.name, CTX.domain)).toBe(true);
    expect(namesCompany("NORTHWIND-LOGISTICS wins award", CTX.name, CTX.domain)).toBe(true);
    expect(namesCompany("North Wind Logistics Group (a different firm)", CTX.name, CTX.domain)).toBe(false);
    expect(namesCompany("Northwindlogistics-style holding", CTX.name, CTX.domain)).toBe(false);
    expect(namesCompany("see northwind.example for details", CTX.name, CTX.domain)).toBe(true);
    expect(namesCompany("AB wins", "AB", "ab-co.example"), "a name under 3 characters never matches by name").toBe(false);
    expect(namesCompany("Café Nöir opens", "Cafe Noir", "cafenoir.example"), "accents are normalised").toBe(true);
  });
  it("a good list passes", () => {
    const good = list([
      mention({ id: "a", platform: "LINKEDIN", source_url: "https://linkedin.com/company/northwind-logistics", title: "Northwind Logistics | LinkedIn", snippet: "Northwind Logistics: freight." }),
      mention(),
    ]);
    expect(listProblems(good, CTX)).toEqual([]);
  });
  it("every bad kind is flagged", () => {
    const bad = (m: Partial<Mention>) => listProblems(list([mention(m)]), CTX);
    expect(bad({ platform: "LINKEDIN", source_url: "https://linkedin.com/in/jane", snippet: "Northwind Logistics director" }).join()).toMatch(/personal/);
    expect(bad({ platform: "X", source_url: "https://x.com/jane/status/1" }).join()).toMatch(/personal/);
    expect(bad({ platform: "WEB", source_url: "https://www.crunchbase.com/organization/northwind" }).join()).toMatch(/directory/);
    expect(bad({ source_url: "https://www.northwind.example/news/1" }).join()).toMatch(/own domain/);
    expect(bad({ title: "A depot opens", snippet: "North Wind Logistics Group opened a depot." }).join()).toMatch(/names the company/);
    expect(bad({ snippet: "" }).join()).toMatch(/empty snippet/);
    expect(bad({ snippet: "Northwind Logistics ".repeat(20) }).join()).toMatch(/maximum 300/);
    expect(bad({ platform: "NEWS", source_url: "https://linkedin.com/company/northwind-logistics" }).join()).toMatch(/labelled/);
    expect(bad({ platform: "LINKEDIN" }).join()).toMatch(/not that platform/);
    expect(bad({ platform: "LINKEDIN", source_url: "https://linkedin.com/jobs/view/1" }).join()).toMatch(/not a company page/);
    expect(bad({ run_id: "r9" }).join()).toMatch(/not the listed run/);
    expect(bad({ source_url: "ftp://x.example/a" }).join()).toMatch(/web address/);
    expect(listProblems(list([mention({ id: "a" }), mention({ id: "b", source_url: "https://FreightNews.example/northwind-opens-depot/?x=1" })]), CTX).join()).toMatch(/twice/);
    expect(listProblems(list([mention(), mention({ id: "z", platform: "LINKEDIN", source_url: "https://linkedin.com/company/northwind-logistics" })]), CTX).join()).toMatch(/social pages come first/);
    expect(listProblems(list(Array.from({ length: 13 }, (_, i) => mention({ id: `m${i}`, source_url: `https://n.example/${i}` }))), CTX).join()).toMatch(/cap is 12/);
  });
  it("social links: social hosts, company pages, found_on on the own site", () => {
    const link = (url: string, platform: "LINKEDIN" | "X" | "FACEBOOK" | "INSTAGRAM" | "YOUTUBE", found_on = "https://northwind.example/contact") => ({ platform, url, found_on });
    expect(socialLinkProblems(list([], [link("https://linkedin.com/company/northwind", "LINKEDIN"), link("https://x.com/northwind", "X", "https://www.northwind.example/")]), CTX)).toEqual([]);
    expect(socialLinkProblems(list([], [link("https://partner.example/news", "LINKEDIN")]), CTX).join()).toMatch(/not a link on a social/);
    expect(socialLinkProblems(list([], [link("https://linkedin.com/in/jane", "LINKEDIN")]), CTX).join()).toMatch(/personal/);
    expect(socialLinkProblems(list([], [link("https://linkedin.com/company/northwind", "X")]), CTX).join()).toMatch(/labelled/);
    expect(socialLinkProblems(list([], [link("https://linkedin.com/company/northwind", "LINKEDIN", "https://other.example/page")]), CTX).join()).toMatch(/found_on/);
    expect(socialLinkProblems(list([], [link("https://facebook.com/northwind", "FACEBOOK"), link("https://FACEBOOK.com/northwind/", "FACEBOOK")]), CTX).join()).toMatch(/twice/);
  });
});

describe("QA-SELF-33 counts, leaks and switches", () => {
  const counts = (over: Partial<MentionCounts> = {}): MentionCounts => ({ searches: 2, raw: 12, personal_removed: 3, not_about_company: 2, duplicates: 1, kept: 4, social_links: 2, ...over });
  const stored = list([mention(), mention({ id: "b", source_url: "https://n.example/b" }), mention({ id: "c", source_url: "https://n.example/c" }), mention({ id: "d", source_url: "https://n.example/d" })],
    [{ platform: "X", url: "https://x.com/northwind", found_on: "https://northwind.example/" }, { platform: "FACEBOOK", url: "https://facebook.com/northwind", found_on: "https://northwind.example/" }]);
  it("counts add up", () => {
    expect(countsProblems(counts(), stored)).toEqual([]);
    expect(countsProblems(counts({ kept: 5 }), stored).join()).toMatch(/counts.kept/);
    expect(countsProblems(counts({ social_links: 1 }), stored).join()).toMatch(/social_links/);
    expect(countsProblems(counts({ raw: 5 }), stored).join()).toMatch(/smaller than kept/);
    expect(countsProblems({ ...counts(), searches: 0 }, stored).join()).toMatch(/searches/);
  });
  it("counts are read from flat or nested details, and nothing else matches", () => {
    expect(readCounts(counts())).toEqual(counts());
    expect(readCounts({ counts: counts(), run_id: "r1" })).toEqual(counts());
    expect(readCounts({ kept: 3 })).toBeNull();
    expect(readCounts(null)).toBeNull();
  });
  it("snippets, titles and full URLs in a log or audit text are found; hosts and counts are not", () => {
    const m = [mention()];
    expect(mentionLeaks({ details: { host: "freightnews.example", kept: 3 } }, m)).toEqual([]);
    expect(mentionLeaks(JSON.stringify({ note: m[0].snippet }), m).join()).toMatch(/snippet/);
    expect(mentionLeaks({ t: m[0].title }, m).join()).toMatch(/title/);
    expect(mentionLeaks({ u: m[0].source_url }, m).join()).toMatch(/full source URL/);
    expect(mentionLeaks({ u: "https://freightnews.example" }, [mention({ source_url: "https://freightnews.example" })])).toEqual([]);
  });
  it("a social host in a run log is found", () => {
    const e = (url: string | null) => ({ id: 1, at: AT, event: "FETCH", url, http_status: 200, robots_decision: null, details: {} });
    expect(socialHostsInLog([e("https://northwind.example/a"), e(null)])).toEqual([]);
    expect(socialHostsInLog([e("https://www.linkedin.com/company/northwind")])).toEqual(["www.linkedin.com"]);
  });
  it("the suites are skipped with a clear PENDING reason until CR008_READY=1", () => {
    const base = { NEXT_PUBLIC_SUPABASE_URL: "u", NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "p", SUPABASE_SECRET_KEY: "s", APP_BASE_URL: "http://localhost:3055" };
    expect(cr008SkipReason({})).toMatch(/credentials missing/);
    expect(cr008SkipReason(base)).toMatch(/^PENDING.*CR008_READY=1/);
    expect(cr008SkipReason({ ...base, CR008_READY: "1" })).toBeNull();
  });
});
