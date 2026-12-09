import { describe, expect, it } from "vitest";
import { House, Pause } from "lucide-react";
import type { CompanySummary } from "@/lib/contracts/company";
import { navFor } from "@/components/shell/nav";
import {
  buildOptionGroups,
  companyHref,
  isSearchShortcut,
  matchPages,
  moveActive,
  noMatchTitle,
  normalizeQuery,
  resultsSummary,
  SEARCH_COMPANY_LIMIT,
  SEARCH_DEBOUNCE_MS,
  SEARCH_MIN_CHARS,
  SEARCH_WORDS,
  searchPhase,
} from "./shell-search";

const company = (id: string, name: string, domain: string, status: CompanySummary["status"] = "RESEARCHED"): CompanySummary => ({
  id,
  name,
  domain,
  country: "GB",
  employees: null,
  status,
  hold_reason: null,
  possible_duplicate_of: null,
  created_at: "2026-12-01T09:00:00.000Z",
});

describe("search rules (CR-012 App frame board rows 6 and 7)", () => {
  it("waits for 2 letters and a 250 ms pause", () => {
    expect(SEARCH_MIN_CHARS).toBe(2);
    expect(SEARCH_DEBOUNCE_MS).toBe(250);
    expect(SEARCH_COMPANY_LIMIT).toBe(5);
    expect(searchPhase("")).toBe("idle");
    expect(searchPhase("   ")).toBe("idle");
    expect(searchPhase("l")).toBe("short");
    expect(searchPhase(" l ")).toBe("short");
    expect(searchPhase("la")).toBe("ready");
    expect(searchPhase("hol")).toBe("ready");
  });

  it("searches the trimmed text with single spaces", () => {
    expect(normalizeQuery("  cold   chain ")).toBe("cold chain");
  });

  it("says each state in the board's words", () => {
    expect(SEARCH_WORDS.idle).toBe("Type part of a company name or website address, or a page name.");
    expect(SEARCH_WORDS.short).toBe("Type at least 2 letters to search.");
    expect(SEARCH_WORDS.searching).toBe("Searching…");
    expect(SEARCH_WORDS.failed).toBe("The search did not work. Please try again.");
    expect(noMatchTitle("zeta")).toBe("No companies match “zeta”");
    expect(SEARCH_WORDS.emptyHint).toBe("Try part of a company name or website address.");
  });

  it("counts results in words", () => {
    expect(resultsSummary(2, 1)).toBe("2 companies and 1 page");
    expect(resultsSummary(1, 0)).toBe("1 company");
    expect(resultsSummary(0, 1)).toBe("1 page");
    expect(resultsSummary(0, 3)).toBe("3 pages");
    expect(resultsSummary(5, 2)).toBe("5 companies and 2 pages");
    expect(resultsSummary(0, 0)).toBe("No results");
  });
});

describe("page shortcuts: matched in the browser, only pages the role can open", () => {
  const admin = navFor(["admin"]);
  const researcher = navFor(["researcher"]);

  it("'hol' finds Holds (Go to Holds)", () => {
    expect(matchPages(admin, "hol").map((p) => p.label)).toEqual(["Holds"]);
    expect(matchPages(admin, "HOLD").map((p) => p.href)).toEqual(["/holds"]);
  });

  it("matches inside the name, in the bar's order, with nothing for one letter", () => {
    expect(matchPages(admin, "o").length).toBe(0); // one letter: nothing is searched
    expect(matchPages(admin, "co").map((p) => p.label)).toEqual(["Discover", "Companies"]);
    expect(matchPages(admin, "zeta")).toEqual([]);
  });

  it("Members is a shortcut for admins only", () => {
    expect(matchPages(admin, "memb").map((p) => p.label)).toEqual(["Members"]);
    expect(matchPages(researcher, "memb")).toEqual([]);
    expect(matchPages(navFor(["reviewer"]), "memb")).toEqual([]);
  });

  it("uses the bar's names, so Discover stays Discover (page choice N1)", () => {
    expect(matchPages(admin, "disc").map((p) => p.label)).toEqual(["Discover"]);
  });
});

describe("option groups", () => {
  const pages = [
    { href: "/holds", label: "Holds", icon: Pause },
    { href: "/dashboard", label: "Home", icon: House },
  ];

  it("lists companies first, then pages, with stable ids, links and 'Go to' labels", () => {
    const g = buildOptionGroups([company("c1", "Fernhollow Foods", "fernhollowfoods.example"), company("c2", "Holtby Cold Chain", "holtbycoldchain.example", "ON_HOLD")], pages.slice(0, 1));
    expect(g.companies.map((o) => [o.name, o.domain, o.status, o.href])).toEqual([
      ["Fernhollow Foods", "fernhollowfoods.example", "RESEARCHED", "/companies/c1"],
      ["Holtby Cold Chain", "holtbycoldchain.example", "ON_HOLD", "/companies/c2"],
    ]);
    expect(g.pages.map((o) => [o.label, o.href])).toEqual([["Go to Holds", "/holds"]]);
    expect(g.options.map((o) => o.id)).toEqual(["company-c1", "company-c2", "page-holds"]);
  });

  it("keeps at most 5 companies and escapes ids in links", () => {
    const many = Array.from({ length: 8 }, (_, i) => company(`id/${i}`, `Co ${i}`, `co${i}.example`));
    const g = buildOptionGroups(many, []);
    expect(g.companies).toHaveLength(5);
    expect(companyHref("a b/c")).toBe("/companies/a%20b%2Fc");
    expect(g.companies[0].href).toBe("/companies/id%2F0");
  });

  it("builds nothing when there is nothing", () => {
    expect(buildOptionGroups([], []).options).toEqual([]);
  });
});

describe("keyboard", () => {
  it("moves through the options and wraps at both ends", () => {
    expect(moveActive(0, 1, 3)).toBe(1);
    expect(moveActive(2, 1, 3)).toBe(0);
    expect(moveActive(0, -1, 3)).toBe(2);
    expect(moveActive(1, -1, 3)).toBe(0);
    expect(moveActive(-1, 1, 3)).toBe(0);
    expect(moveActive(-1, -1, 3)).toBe(2);
    expect(moveActive(0, 1, 0)).toBe(-1);
  });

  it("Ctrl + K and ⌘ K open search; nothing else does", () => {
    const base = { key: "k", ctrlKey: false, metaKey: false, altKey: false, shiftKey: false };
    expect(isSearchShortcut({ ...base, ctrlKey: true })).toBe(true);
    expect(isSearchShortcut({ ...base, metaKey: true })).toBe(true);
    expect(isSearchShortcut({ ...base, key: "K", ctrlKey: true })).toBe(true);
    expect(isSearchShortcut(base)).toBe(false);
    expect(isSearchShortcut({ ...base, ctrlKey: true, key: "j" })).toBe(false);
    expect(isSearchShortcut({ ...base, ctrlKey: true, shiftKey: true })).toBe(false);
    expect(isSearchShortcut({ ...base, ctrlKey: true, altKey: true })).toBe(false);
    expect(isSearchShortcut({ ...base, ctrlKey: true, repeat: true })).toBe(false);
  });
});
