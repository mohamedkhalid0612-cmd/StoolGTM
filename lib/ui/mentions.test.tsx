import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { MentionList, MENTIONS_NOTICE, type Mention } from "@/lib/contracts/mentions";
import type { CompanyDetail } from "@/lib/contracts/company";
import { MentionGroups, SocialLinks } from "@/components/research/PublicSourcesPanel";
import { buildMentions, mentionsScenarioFor } from "./mocks/mentions";
import { displayUrl, groupMentions, hostOf, orderSocialLinks, platformLabel, safeHref, viewFor } from "./mentions";

function m(id: string, platform: Mention["platform"], over: Partial<Mention> = {}): Mention {
  return { id, company_id: "c1", run_id: "r1", platform, source_url: "https://example.test/x", title: "T", snippet: "S", retrieved_at: "2026-11-25T09:30:00.000Z", ...over };
}

describe("safeHref (scheme check)", () => {
  it("accepts http and https only", () => {
    expect(safeHref("https://linkedin.com/company/acme")).toBe("https://linkedin.com/company/acme");
    expect(safeHref("http://acme.test/")).toBe("http://acme.test/");
    for (const bad of ["javascript:alert(1)", "JaVaScRiPt:alert(1)", "data:text/html,<b>x</b>", "vbscript:x", "file:///etc/passwd", "//evil.test", "/relative", "not a url", "", "ftp://x.test"]) {
      expect(safeHref(bad), bad).toBeNull();
    }
  });
  it("trims whitespace but not a hidden scheme", () => {
    expect(safeHref("  https://a.test/ ")).toBe("https://a.test/");
    expect(safeHref("\tjavascript:alert(1)")).toBeNull();
  });
});

describe("hostOf and displayUrl", () => {
  it("shows host and path without query, fragment or www", () => {
    expect(hostOf("https://www.example-news.test/a/b?token=1#x")).toBe("example-news.test");
    expect(displayUrl("https://www.linkedin.com/company/acme/?token=1#x")).toBe("linkedin.com/company/acme");
    expect(hostOf("javascript:alert(1)")).toBeNull();
    expect(displayUrl("data:text/plain,hi")).toBeNull();
  });
});

describe("groupMentions", () => {
  it("orders groups LinkedIn, Instagram, X, Facebook, YouTube, News, Web, keeps server order inside, drops empty groups", () => {
    const groups = groupMentions([m("1", "WEB"), m("2", "NEWS"), m("3", "X"), m("4", "LINKEDIN"), m("5", "NEWS"), m("6", "LINKEDIN")]);
    expect(groups.map((g) => g.label)).toEqual(["LinkedIn", "X", "News", "Web"]);
    expect(groups[0]!.mentions.map((x) => x.id)).toEqual(["4", "6"]);
    expect(groups[2]!.mentions.map((x) => x.id)).toEqual(["2", "5"]);
    expect(groupMentions([])).toEqual([]);
  });
  it("has a label for every platform", () => {
    expect(platformLabel("YOUTUBE")).toBe("YouTube");
    expect(platformLabel("X")).toBe("X");
  });
});

describe("orderSocialLinks", () => {
  it("orders by platform and marks an unsafe link as not clickable", () => {
    const out = orderSocialLinks([
      { platform: "YOUTUBE", url: "https://youtube.com/@a", found_on: "https://a.test/" },
      { platform: "LINKEDIN", url: "javascript:alert(1)", found_on: "https://a.test/" },
      { platform: "X", url: "https://x.com/a", found_on: "https://a.test/" },
    ]);
    expect(out.map((l) => l.label)).toEqual(["LinkedIn", "X", "YouTube"]);
    expect(out[0]!.href).toBeNull();
    expect(out[1]!.href).toBe("https://x.com/a");
  });
});

describe("viewFor", () => {
  const none = { social_links: [], mentions: [] };
  it("skipped when not searched and empty, empty when searched and empty, content otherwise", () => {
    expect(viewFor({ searched: false, ...none })).toBe("skipped");
    expect(viewFor({ searched: true, ...none })).toBe("empty");
    expect(viewFor({ searched: true, social_links: [{}], mentions: [] })).toBe("content");
    expect(viewFor({ searched: false, social_links: [{}], mentions: [] })).toBe("content");
  });
});

describe("rendering untrusted text", () => {
  it("renders titles and snippets as text, links with rel and target, and never an unsafe href", () => {
    const out = renderToStaticMarkup(
      <>
        <MentionGroups
          mentions={[
            m("1", "NEWS", { title: "<img src=x onerror=alert(1)>", snippet: "<script>alert(1)</script> hi", source_url: "https://news.test/a?b=1" }),
            m("2", "WEB", { source_url: "javascript:alert(1)" }),
          ]}
        />
        <SocialLinks links={[{ platform: "LINKEDIN", url: "javascript:alert(2)", found_on: "https://a.test/" }, { platform: "X", url: "https://x.com/a", found_on: "https://a.test/" }]} />
      </>,
    );
    expect(out).not.toContain("<script>");
    expect(out).not.toContain("<img");
    expect(out).toContain("&lt;script&gt;");
    expect(out).not.toContain('href="javascript');
    expect(out).toContain('href="https://news.test/a?b=1"');
    expect(out).toContain('rel="noopener noreferrer"');
    expect(out).toContain('target="_blank"');
    expect(out).toContain(MENTIONS_NOTICE);
    expect(out).toContain("<h3");
    expect(out).toContain("<ul");
    expect(out.toLowerCase()).not.toContain("scrap");
  });
});

describe("mock backend", () => {
  const company = { id: "c1", name: "Acme", domain: "acme.test" } as CompanyDetail;
  it("returns a valid MentionList for every scenario", () => {
    for (const domain of ["acme.test", "empty.test", "skipped.test", "failed.test", "linksonly.test"]) {
      expect(MentionList.safeParse(buildMentions({ ...company, domain })).success, domain).toBe(true);
    }
    expect(mentionsScenarioFor("skipped.test")).toBe("skipped");
    expect(buildMentions(company).mentions.length).toBeGreaterThan(3);
  });
});
