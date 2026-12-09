import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { LandingPage } from "./LandingPage";
import { HERO_SAMPLE_SENTENCE, HeroSample } from "./HeroSample";

vi.mock("next/navigation", () => ({
  usePathname: () => "/",
  useRouter: () => ({ replace() {}, push() {}, refresh() {}, prefetch() {} }),
}));

/** The words of a page: tags removed, the entities React writes for quotes put back. */
function words(html: string): string {
  return html
    .replace(/<[^>]*>/g, " ")
    .replace(/&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .replace(/\s+([.,])/g, "$1");
}

const page = renderToStaticMarkup(<LandingPage />);
const text = words(page);

describe("landing page copy (design-direction P-15; the words did not change in CR-012)", () => {
  it.each([
    "Know every prospect before you reach out",
    "StoolGTM turns your ideal customer profile and your own company lists into source-linked research, fit scores for each criterion and message drafts your team approves.",
    "Nothing sends automatically",
    "Every finding has a source",
    "Why most prospect lists go cold",
    "Research eats the week",
    "Claims nobody can check",
    "Messages that sound automated",
    "From profile to approved message in three steps",
    "Define your ICP",
    "Add & research companies",
    "Review & approve",
    "Built for teams that care how outreach is done",
    "Company sites only",
    "Polite crawling",
    "One at a time",
    "Questions, answered",
    "Start prospecting with evidence, not guesswork",
    "Set up your first ICP in minutes and see researched, scored companies the same day.",
  ])("keeps %s", (s) => {
    expect(text).toContain(s);
  });

  it("keeps the five rules, in order", () => {
    const rules = ["Source on every claim", "Own-domain research", "Respects robots.txt", "No email guessing", "Human approval"];
    const at = rules.map((r) => text.indexOf(r));
    expect(at.every((i) => i >= 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
  });

  it("keeps the five FAQ questions with their answers, the first one open, as one exclusive group", () => {
    const questions = [
      "Does StoolGTM send emails for me?",
      "Where does the research come from?",
      "How is the fit score calculated?",
      "Can I use my own company lists?",
      "Can my team work together?",
    ];
    for (const q of questions) expect(text).toContain(q);
    expect(text).toContain("No. It prepares and validates drafts. A person on your team approves each one, and nothing is ever sent automatically.");
    expect(text).toContain("Yes. Invite members to your workspace as researchers or reviewers: researchers prepare, reviewers approve.");
    expect(page.match(/<details[^>]*name="faq"/g)).toHaveLength(5);
    expect(page.match(/<details[^>]*open=""/g)).toHaveLength(1);
    expect(page.indexOf("<details")).toBe(page.search(/<details[^>]*open=""/));
  });
});

describe("hero sample (landing choices H1, Q1, P-16)", () => {
  const hero = renderToStaticMarkup(<HeroSample />);

  it("is labelled 'Sample data', read out as one sentence, and nothing inside it can be reached", () => {
    expect(hero).toContain("Sample data");
    expect(hero).toContain('role="img"');
    expect(hero).toContain(`aria-label="${HERO_SAMPLE_SENTENCE.replace(/"/g, "&quot;")}"`);
    expect(hero).toContain("inert");
  });

  it("is plain markup: no button, link or field", () => {
    expect(hero).not.toMatch(/<(button|a|input|select|textarea)[\s>]/);
  });

  it("shows the three Home cards with the shared sample numbers", () => {
    const w = words(hero);
    for (const s of ["Researched", "812", "Insights", "12", "companies need resolution", "Latest search", "Search results", "Company websites", "Shortlisted", "22"]) {
      expect(w).toContain(s);
    }
  });
});

describe("landing bar", () => {
  it("has the four section links, the two account pills and a Menu with its own Sign in and Get started", () => {
    for (const href of ["#how", "#features", "#guardrails", "#faq"]) expect(page).toContain(`href="${href}"`);
    expect(page).toContain("<dialog");
    expect(page).toContain("Close menu");
    expect(page.match(/href="\/sign-in"/g)!.length).toBeGreaterThanOrEqual(3);
    expect(page.match(/href="\/sign-up"/g)!.length).toBeGreaterThanOrEqual(5);
  });
});

describe("landing samples", () => {
  it("label every product sample 'Sample data' and keep the invented names, with no 0-100 score (choices N1, F1)", () => {
    expect((page.match(/Sample data/g) ?? []).length).toBeGreaterThanOrEqual(8);
    expect(text).toContain("Fernhollow Foods");
    expect(text).toContain("3 of 4 criteria met");
    expect(text).not.toMatch(/\/100|Strong fit|Northwind/);
  });

  it("marks the two draft samples 'Coming soon' (choice D1)", () => {
    expect((page.match(/Coming soon/g) ?? []).length).toBeGreaterThanOrEqual(2);
    expect(text).toContain("Privacy (coming soon)");
  });
});

describe("footer watermark (the axe color-contrast finding)", () => {
  it("is generated content on an aria-hidden, empty element, so there is no giant low-contrast text node", () => {
    const m = page.match(/<p aria-hidden="true"[^>]*after:content-\[(?:'|&#x27;)StoolGTM(?:'|&#x27;)\][^>]*><\/p>/);
    expect(m).not.toBeNull();
  });
});
