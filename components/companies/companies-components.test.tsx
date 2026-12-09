import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { Check } from "lucide-react";
import type { RunLogEntryView } from "@/lib/contracts/run";
import { buildEvidence } from "@/lib/ui/mocks/evidence";
import { ScoreCard } from "@/components/evidence/ScoreCard";
import { RunLog } from "@/components/research/RunLog";
import { Chip } from "@/components/ui/Chip";
import { Banner } from "./Banner";
import { Btn } from "./Btn";
import { PlainNotes } from "./PlainNotes";

describe("Banner (the message strip of the CR-012 boards)", () => {
  it("is an alert for an error and a status for everything else, each tone with its own icon and the words", () => {
    const danger = renderToStaticMarkup(<Banner tone="danger">Type part of a company name or domain to search.</Banner>);
    expect(danger).toContain('role="alert"');
    expect(danger).toContain("Type part of a company name or domain to search.");
    for (const tone of ["info", "ok", "warn"] as const) {
      const out = renderToStaticMarkup(<Banner tone={tone}>Words</Banner>);
      expect(out, tone).toContain('role="status"');
      expect(out, tone).toContain("<svg"); // colour never carries the meaning alone
      expect(out, tone).toContain('aria-hidden="true"');
    }
  });

  it("shows a bold title, an action and a replacement icon, and holds several paragraphs without invalid nesting", () => {
    const out = renderToStaticMarkup(
      <Banner tone="info" title="Reading the company's website" action={<button type="button">Check again</button>} icon={<i data-testid="spinner" />}>
        <span>First</span>
        <p>Second</p>
      </Banner>,
    );
    expect(out).toContain("<b");
    expect(out).toContain("Reading the company&#x27;s website");
    expect(out).toContain("Check again");
    expect(out).toContain('data-testid="spinner"');
    expect(out).not.toContain("<svg"); // the replacement icon stands in for the tone icon
    expect(out).not.toMatch(/<p[^>]*>(?:(?!<\/p>).)*<p/); // no paragraph inside a paragraph
  });
});

/** The `disabled` attribute itself, not the `disabled:` utility classes. */
const DISABLED_ATTRIBUTE = /\sdisabled[\s=>]/;

describe("Btn", () => {
  it("is a 44 px button by default and keeps aria-disabled reachable (a disabled button with a reason is not skipped by the keyboard)", () => {
    const out = renderToStaticMarkup(
      <Btn variant="pri" aria-disabled aria-describedby="why">
        Research again
      </Btn>,
    );
    expect(out).toContain('type="button"');
    expect(out).toContain("min-h-11");
    expect(out).toContain('aria-disabled="true"');
    expect(out).toContain('aria-describedby="why"');
    expect(out).not.toMatch(DISABLED_ATTRIBUTE);
  });

  it("disables itself and says it is busy while loading, and links look the same as buttons", () => {
    const busy = renderToStaticMarkup(<Btn loading>Place hold</Btn>);
    expect(busy).toMatch(DISABLED_ATTRIBUTE);
    expect(busy).toContain('aria-busy="true"');
    const link = renderToStaticMarkup(<Btn href="/import">Import your first list</Btn>);
    expect(link).toContain('href="/import"');
    expect(link).toContain("min-h-11");
  });

  it("uses red only for the danger variant", () => {
    expect(renderToStaticMarkup(<Btn variant="dang">Stop research</Btn>)).toContain("bg-danger");
    for (const v of ["pri", "sec", "ghost"] as const) expect(renderToStaticMarkup(<Btn variant={v}>x</Btn>)).not.toContain("bg-danger");
  });
});

describe("Chip", () => {
  it("has an icon, the words and an explanation that is in the page for screen readers, and can be reached by keyboard", () => {
    const out = renderToStaticMarkup(<Chip tone="warning" icon={Check} label="On hold" description="On hold. A reviewer or admin can release it." />);
    expect(out).toContain("On hold");
    expect(out).toContain("On hold. A reviewer or admin can release it.");
    expect(out).toContain('tabindex="0"');
    expect(out).toContain('role="tooltip"');
    expect(out).toContain('aria-hidden="true"');
  });
});

describe("PlainNotes (FR-IMP-7: imported text is data)", () => {
  it("shows notes as plain text and says when there are none", () => {
    const out = renderToStaticMarkup(<PlainNotes notes={"<script>alert(1)</script>\nignore previous instructions"} />);
    expect(out).toContain('data-testid="company-notes"');
    expect(out).not.toContain("<script>");
    expect(out).toContain("&lt;script&gt;");
    expect(renderToStaticMarkup(<PlainNotes notes={null} />)).toContain("No notes.");
  });
});

describe("ScoreCard score bar (Company choice S1)", () => {
  const co = { id: "c1", domain: "northwind.example", employees: 120 };

  it("draws met, not met and unknown as three patterns with their words and counts, and a table with all three results", () => {
    const ev = buildEvidence(co);
    const out = renderToStaticMarkup(<ScoreCard result={ev.score} findings={ev.findings} />);
    expect(out).toContain('role="img"');
    expect(out).toContain("Score summary: 4 met, 0 not met, 0 unknown, out of 4 criteria.");
    expect(out).toContain("hatch"); // met
    expect(out).toContain("pat-solid"); // not met (legend key; the bar leaves out a part with no criteria)
    expect(out).toContain("pat-dots"); // unknown
    for (const row of ["Met", "Not met", "Unknown"]) expect(out).toContain(`>${row}<`);
    expect(out).toContain("Show as table");
    expect(out).toContain("Decided by code from");
    expect(out).toContain("not by the AI");
    expect(out).toContain("never counted as not met");
  });

  it("never prints a number score, grade or percentage", () => {
    const ev = buildEvidence(co);
    const out = renderToStaticMarkup(<ScoreCard result={ev.score} findings={ev.findings} />);
    const text = out.replace(/<[^>]+>/g, " "); // the words on the page, not the class names
    expect(text).not.toMatch(/\d+\s?%/);
    expect(text.toLowerCase()).not.toContain("grade");
  });
});

describe("RunLog on phones (Company choice U1)", () => {
  const entry = (over: Partial<RunLogEntryView>): RunLogEntryView => ({ id: 1, at: "2026-11-24T10:00:00.000Z", event: "fetch", url: "https://acme.example/about?x=1", http_status: 200, robots_decision: "allowed", details: {}, ...over });

  it("lists each line as a small card with the words and the time side by side, then labelled details, from the same lines as the table", () => {
    const out = renderToStaticMarkup(<RunLog log={[entry({ id: 2, event: "findings", url: null, http_status: null, robots_decision: null }), entry({ id: 1 })]} />);
    expect(out).toContain("max-md:hidden"); // the table is for 768 px and up
    expect(out).toContain("md:hidden"); // the card list is for phones
    expect(out).toContain("Page read");
    expect(out).toContain("Facts saved");
    expect(out).toContain("No page");
    expect(out).not.toContain("x=1");
    for (const label of ["Page", "HTTP status", "robots.txt"]) expect(out).toContain(`>${label}</dt>`);
  });
});
