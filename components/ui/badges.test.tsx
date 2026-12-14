import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { CompanyStatus, DraftState, ProvenanceLabel } from "@/lib/contracts/status";
import { StatusBadge, STATUS_INFO, type StatusKey } from "./StatusBadge";
import { ProvenanceBadge, PROVENANCE_INFO } from "./ProvenanceBadge";

function html(node: React.ReactElement): string {
  return renderToStaticMarkup(node);
}

describe("StatusBadge (NFR-A11Y-3)", () => {
  const keys = [...CompanyStatus.options, ...DraftState.options];

  it("has a label and an explanation for every company status and draft state in the contract", () => {
    for (const key of keys) {
      expect(STATUS_INFO[key as StatusKey], `missing STATUS_INFO for ${key}`).toBeDefined();
      expect(STATUS_INFO[key as StatusKey].label.length).toBeGreaterThan(0);
      expect(STATUS_INFO[key as StatusKey].description.length).toBeGreaterThan(10);
    }
  });

  it("renders visible text, a decorative icon and a tooltip linked with aria-describedby", () => {
    for (const key of keys) {
      const out = html(<StatusBadge status={key as StatusKey} />);
      const info = STATUS_INFO[key as StatusKey];
      expect(out).toContain(info.label);
      expect(out).toContain('aria-hidden="true"'); // icon is decorative; meaning is in the text
      expect(out).toContain('role="tooltip"');
      expect(out).toContain(info.description.replace(/'/g, "&#x27;"));
      const described = /aria-describedby="([^"]+)"/.exec(out)?.[1];
      expect(described).toBeTruthy();
      expect(out).toContain(`id="${described}"`);
      expect(out).toContain('tabindex="0"'); // keyboard users can reach the explanation
    }
  });

  it("keeps the tooltip text available to screen readers while hidden", () => {
    expect(html(<StatusBadge status="NO_EVIDENCE" />)).toMatch(/class="sr-only"[^>]*>We found fewer than two facts/);
  });

  it("uses the PRD 6.7 wording for the statuses it quotes", () => {
    // M3: RESEARCHED only means pages were read (extraction arrives in M4), so the PRD wording "enough cited facts" would be untrue today.
    expect(STATUS_INFO.RESEARCHED.description).toBe("Pages on the company's own website were read. The facts we found and the score are on the company page.");
    expect(STATUS_INFO.SUPPRESSED.description).toContain("do-not-contact list");
    // W2 and Holds choice 12: no draft and no message exists yet, and admins can release holds too.
    expect(STATUS_INFO.NO_EVIDENCE.description).toBe("We found fewer than two facts we can cite.");
    expect(STATUS_INFO.ON_HOLD.description).toBe("On hold. A reviewer or admin can release it. Nothing runs until it is released.");
    expect(STATUS_INFO.SUPPRESSED.description).not.toContain("message");
    expect(STATUS_INFO.BLOCKED_EXISTING_CLIENT.description).not.toContain("message");
    expect(STATUS_INFO.CAP_REACHED.description).toContain("this month's limit");
  });

  it("EDITED is a replaced version (after an edit or Write again), never 'a reviewer changed the text' or 'being checked'", () => {
    expect(STATUS_INFO.EDITED.label).toBe("Replaced");
    expect(STATUS_INFO.EDITED.description).toBe("A newer version replaced this one, after an edit or Write again. It stays here as history.");
    expect(STATUS_INFO.EDITED.description).not.toMatch(/reviewer changed|being checked|being edited/i);
  });
});

describe("ProvenanceBadge (PRD 13.3, NFR-A11Y-3)", () => {
  it("covers every provenance label in the contract", () => {
    for (const label of ProvenanceLabel.options) {
      expect(PROVENANCE_INFO[label], `missing PROVENANCE_INFO for ${label}`).toBeDefined();
      const out = html(<ProvenanceBadge label={label} />);
      expect(out).toContain(PROVENANCE_INFO[label].label);
      expect(out).toContain('role="tooltip"');
    }
  });

  it('shows the AI hypothesis as "AI guess, not verified" and says it is not a fact', () => {
    const out = html(<ProvenanceBadge label="AI_HYPOTHESIS" />);
    expect(out).toContain("AI guess, not verified");
    expect(out).toContain("not a fact");
  });

  it("links a verified source safely and announces that it opens in a new tab", () => {
    const out = html(<ProvenanceBadge label="VERIFIED_SOURCE" sourceUrl="https://northwind.example/news/leeds" />);
    expect(out).toContain('href="https://northwind.example/news/leeds"');
    expect(out).toContain('rel="noopener noreferrer"');
    expect(out).toContain("(opens in a new tab)");
  });

  it("never links non-http addresses, nor sources on labels that are not citable", () => {
    expect(html(<ProvenanceBadge label="VERIFIED_SOURCE" sourceUrl="javascript:alert(1)" />)).not.toContain("<a ");
    expect(html(<ProvenanceBadge label="AI_HYPOTHESIS" sourceUrl="https://example.com" />)).not.toContain("<a ");
  });
});
