import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { RowFlag } from "@/lib/contracts/company";
import { EmailStatus, HoldReason, ImportRowResult } from "@/lib/contracts/status";
import type { ImportDetail } from "@/lib/contracts/company";
import { ImportSummaryView } from "@/components/imports/ImportSummaryView";
import { PlainNotes } from "@/components/companies/PlainNotes";
import { Attestation } from "@/components/imports/Attestation";
import { EMAIL_STATUS_INFO, EmailStatusBadge, HOLD_REASON_INFO, HoldReasonBadge, ROW_FLAG_INFO, ROW_RESULT_INFO, RowFlagBadge, RowResultBadge } from "./IntakeBadges";

const html = (n: React.ReactElement) => renderToStaticMarkup(n);

describe("M2 badges (NFR-A11Y-3: text + icon + explanation, never colour alone)", () => {
  it("cover every value in the contract", () => {
    for (const r of ImportRowResult.options) expect(html(<RowResultBadge result={r} />)).toContain(ROW_RESULT_INFO[r].label);
    for (const f of RowFlag.options) expect(html(<RowFlagBadge flag={f} />)).toContain(ROW_FLAG_INFO[f].label);
    for (const s of EmailStatus.options) expect(html(<EmailStatusBadge status={s} />)).toContain(EMAIL_STATUS_INFO[s].label);
    for (const h of HoldReason.options) expect(html(<HoldReasonBadge reason={h} />)).toContain(HOLD_REASON_INFO[h].label);
  });

  it("each badge has a decorative icon, a tooltip and a keyboard stop", () => {
    const out = html(<RowResultBadge result="DUPLICATE" />);
    expect(out).toContain('aria-hidden="true"');
    expect(out).toContain('role="tooltip"');
    expect(out).toContain('tabindex="0"');
  });

  it('never calls an email "verified" (FR-REC-2): the best status is "Not checked"', () => {
    for (const s of EmailStatus.options) {
      const info = EMAIL_STATUS_INFO[s];
      expect(`${info.label} ${info.description}`.toLowerCase()).not.toMatch(/\bverified\b/);
    }
    expect(EMAIL_STATUS_INFO.UNCHECKED.label).toBe("Not checked");
  });
});

describe("imported notes are plain text (FR-IMP-7)", () => {
  it("escapes HTML and keeps markdown as typed", () => {
    const out = html(<PlainNotes notes={'<img src=x onerror=alert(1)> **bold** [link](https://evil.example) <script>alert(1)</script>'} />);
    expect(out).not.toContain("<img");
    expect(out).not.toContain("<script");
    expect(out).not.toContain("<strong");
    expect(out).not.toContain("<a ");
    expect(out).toContain("&lt;img src=x onerror=alert(1)&gt;");
    expect(out).toContain("**bold** [link](https://evil.example)");
  });

  it("shows an empty message when there are no notes", () => {
    expect(html(<PlainNotes notes={null} />)).toContain("No notes.");
  });
});

describe("attestation checkbox (AC04)", () => {
  it("is unchecked by default and shows the error linked to the box", () => {
    const out = html(<Attestation id="a" subject="list" checked={false} onChange={() => {}} error="Tick the box" />);
    expect(out).not.toContain('checked=""');
    expect(out).toContain('aria-describedby="a-error"');
    expect(out).toContain("collected lawfully");
  });
});

describe("import summary", () => {
  const detail: ImportDetail = {
    id: "imp_1",
    file_name: "leads.csv",
    status: "completed",
    counts: { total: 3, accepted: 1, rejected_invalid: 1, duplicate: 1, suppressed: 0, blocked_existing_client: 0, on_hold: 0 },
    attested_at: "2026-11-24T10:00:00.000Z",
    created_at: "2026-11-24T10:00:00.000Z",
    rows: [
      { row_number: 1, result: "ACCEPTED", company_id: "co_1", flags: ["DOMAIN_MISMATCH"] },
      { row_number: 2, result: "REJECTED_INVALID", reason: "domain missing", flags: [] },
      { row_number: 3, result: "DUPLICATE", reason: "duplicate of harborsupply.example", company_id: "co_1", flags: [] },
    ],
  };

  it("shows the counts, then each row with its result, reason and flags in an accessible table", () => {
    const out = html(<ImportSummaryView detail={detail} />);
    expect(out).toContain("Rows in the file");
    expect(out).toContain("domain missing");
    expect(out).toContain("duplicate of harborsupply.example");
    expect(out).toContain("Email domain differs");
    expect(out).toContain('<th scope="col"');
    expect(out).toContain("<caption");
    expect(out).toContain('href="/companies/co_1"');
  });

  it("never renders an import's text as HTML", () => {
    const evil = { ...detail, rows: [{ row_number: 1, result: "REJECTED_INVALID" as const, reason: "<b>bold</b>", flags: [] }] };
    const out = html(<ImportSummaryView detail={evil} />);
    expect(out).not.toContain("<b>bold</b>");
    expect(out).toContain("&lt;b&gt;bold&lt;/b&gt;");
  });
});
