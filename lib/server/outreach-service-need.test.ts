import { describe, expect, it } from "vitest";
import { findOutreachServiceNeed } from "./outreach-service-need";

const url = "https://www.linkedin.com/posts/example_business-activity-7531224628619558912-FrDf";
const offerings = ["Digital marketing", "Branding and identity", "AI agents and automation systems"];
const check = (details: string) => findOutreachServiceNeed([{ url, source: "linkedin", details }], offerings, "Acme");

describe("evidence of an external service need", () => {
  it.each([
    "We are looking for a digital marketing agency to grow our B2B product.",
    "Acme is exploring partnerships with established digital marketing agencies.",
  ])("accepts a first-party request linked to a configured offering", (details) => {
    expect(check(details)).toEqual({ offering: "Digital marketing", source: "linkedin", source_url: url });
  });

  it.each([
    "We released our product and shared the launch video.",
    "We're hiring a full-time marketing manager for our in-house team.",
    "We are no longer looking for a digital marketing agency.",
    "Our client is looking for a digital marketing agency.",
    "If you're looking for a digital marketing agency, we provide it.",
    "We are looking for an external payroll vendor.",
  ])("does not qualify an unsupported need", (details) => {
    expect(check(details)).toBeNull();
  });
});
