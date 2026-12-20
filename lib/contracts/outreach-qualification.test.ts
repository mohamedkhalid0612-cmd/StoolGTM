import { describe, expect, it } from "vitest";
import { confirmedServiceNeed, outreachStatus, type OutreachQualification } from "./outreach-qualification";

const AT = new Date("2026-12-20T10:00:00Z");
const post = { url: "https://www.linkedin.com/posts/example-1", day: "2026-12-10", topics: ["hiring"] };
const need = { offering: "Digital marketing", source_url: post.url, source: "linkedin" as const };

const review = (patch: Partial<OutreachQualification> = {}, checks: Partial<NonNullable<OutreachQualification["evidence_checks"]>> = {}): OutreachQualification => ({
  company_id: "c1", contact_id: "p1", company_name: "Acme", contact_name: "A. Person",
  company_score: 0.95, combined_score: 0.96, linkedin_evidence: "post_details",
  evidence_checks: { icp_match: true, service_need: null, ...checks },
  history: "found", posts: [post],
  checked_at: "2026-12-20T09:00:00Z", expires_at: "2026-12-21T09:00:00Z", ...patch,
});

describe("outreach qualification gates", () => {
  it("qualifies on ICP match, verified history and a score above 90%, with no stated need", () => {
    expect(outreachStatus(review(), AT)).toBe("Qualified for outreach");
    expect(confirmedServiceNeed(review())).toBeNull();
  });

  it("records a stated need as a signal and still qualifies", () => {
    const withNeed = review({}, { service_need: need });
    expect(outreachStatus(withNeed, AT)).toBe("Qualified for outreach");
    expect(confirmedServiceNeed(withNeed)).toEqual(need);
  });

  it("ignores a LinkedIn need that does not point at a reviewed post", () => {
    expect(confirmedServiceNeed(review({}, { service_need: { ...need, source_url: "https://www.linkedin.com/posts/other" } }))).toBeNull();
  });

  it.each([
    ["no verified history", review({ history: "none_verified", posts: [] }), "LinkedIn history unverified"],
    ["history unavailable", review({ history: "unavailable", posts: [] }), "LinkedIn history unavailable"],
    ["no ICP match", review({}, { icp_match: false }), "ICP match unverified or outside criteria"],
    ["no combined score", review({ combined_score: null }), "Combined score unavailable"],
    ["score exactly 90%", review({ combined_score: 0.9 }), "Combined score must exceed 90%"],
    ["an expired review", review({ expires_at: "2026-12-20T09:30:00Z" }), "Recheck needed"],
  ])("still blocks on %s", (_name, value, status) => {
    expect(outreachStatus(value, AT)).toBe(status);
  });
});
