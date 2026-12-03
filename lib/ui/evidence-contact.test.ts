import { describe, expect, it } from "vitest";
import type { FindingView } from "@/lib/contracts/evidence";
import { contactDetails, contactValue, isContactFinding } from "./evidence";

const f = (field: string, claim: string, label = "VERIFIED_SOURCE") => ({ id: field + claim, field, claim, label, source_url: "https://a.example/" }) as unknown as FindingView;

describe("contact findings in the UI", () => {
  it("recognises contact fields and reads the value after the label", () => {
    expect(isContactFinding(f("contact_email", "Company email: info@a.example"))).toBe(true);
    expect(isContactFinding(f("industry", "x"))).toBe(false);
    expect(contactValue(f("contact_email", "Company email: info@a.example"))).toBe("info@a.example");
  });
  it("groups verified contact findings only", () => {
    const d = contactDetails([f("contact_email", "Company email: info@a.example"), f("contact_phone", "Company phone: +971 4 1", "UNVERIFIED"), f("contact_page", "Contact page: https://a.example/contact")]);
    expect(d.emails).toHaveLength(1);
    expect(d.phones).toHaveLength(0);
    expect(d.page?.claim).toContain("/contact");
  });
});
