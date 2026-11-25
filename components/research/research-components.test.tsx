import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { CompanyStatus } from "@/lib/contracts/status";
import type { RunLogEntryView } from "@/lib/contracts/run";
import { RESEARCH_INFO, ResearchBadge } from "./ResearchBadge";
import { RunLog } from "./RunLog";

function entry(over: Partial<RunLogEntryView>): RunLogEntryView {
  return { id: 1, at: "2026-11-24T10:00:00.000Z", event: "Page read", url: null, http_status: null, robots_decision: null, details: {}, ...over };
}

describe("ResearchBadge (status never by colour alone)", () => {
  it("has a label and explanation for every company status", () => {
    for (const s of CompanyStatus.options) {
      expect(RESEARCH_INFO[s], s).toBeDefined();
      const out = renderToStaticMarkup(<ResearchBadge status={s} />);
      expect(out).toContain(RESEARCH_INFO[s].label);
      expect(out).toContain('aria-hidden="true"'); // decorative icon, the words carry the meaning
      expect(out).toContain('role="tooltip"');
      expect(out).toContain('tabindex="0"');
    }
  });
  it("says Researched and points to the company page for RESEARCHED", () => {
    expect(RESEARCH_INFO.RESEARCHED.label).toBe("Researched");
    expect(RESEARCH_INFO.RESEARCHED.description).toMatch(/score are on the company page/);
  });
});

describe("RunLog", () => {
  it("renders the five columns with host and path split, and an empty message with no table", () => {
    const out = renderToStaticMarkup(
      <RunLog log={[entry({ id: 2, url: "https://acme.example/about?secret=1", http_status: 200, robots_decision: "allowed" }), entry({ id: 1, event: "robots.txt read", robots_decision: "unavailable" })]} />,
    );
    for (const h of ["Time", "What happened", "Page", "HTTP status", "robots.txt"]) expect(out).toContain(h);
    expect(out).toContain("acme.example");
    expect(out).toContain("/about");
    expect(out).not.toContain("secret=1");
    expect(out).toContain("Allowed");
    expect(out).toContain("No robots.txt");
    expect(renderToStaticMarkup(<RunLog log={[]} />)).not.toContain("<table");
    expect(renderToStaticMarkup(<RunLog log={[]} />)).toContain("Nothing has been logged yet");
  });
  it("never renders the free-form details, so page text cannot appear", () => {
    const out = renderToStaticMarkup(<RunLog log={[entry({ details: { snippet: "PAGE TEXT SHOULD NEVER SHOW", markdown: "# secret" } })]} />);
    expect(out).not.toContain("PAGE TEXT");
    expect(out).not.toContain("secret");
  });
  it("is a keyboard-reachable scroll region with a table caption", () => {
    const out = renderToStaticMarkup(<RunLog log={[entry({})]} />);
    expect(out).toContain('tabindex="0"');
    expect(out).toContain('role="region"');
    expect(out).toContain("<caption");
  });
  it("orders lines by time", () => {
    const out = renderToStaticMarkup(<RunLog log={[entry({ id: 2, at: "2026-11-24T10:00:05.000Z", event: "Second" }), entry({ id: 1, at: "2026-11-24T10:00:01.000Z", event: "First" })]} />);
    expect(out.indexOf("First")).toBeLessThan(out.indexOf("Second"));
  });
});
