import { describe, expect, it } from "vitest";
import { MAX_MENTIONS_PER_COMPANY, Mention, MentionList, PLATFORM_HOSTS, SocialLink } from "./mentions";

const mention = { id: "m1", company_id: "c1", run_id: "r1", platform: "LINKEDIN", source_url: "https://www.linkedin.com/company/acme", title: "Acme | LinkedIn", snippet: "Acme builds CRM software.", retrieved_at: "2026-12-01T10:00:00.000Z" };

describe("mentions contract (CR-008 Phase 1)", () => {
  it("a mention has a platform, a source and a short snippet", () => {
    expect(Mention.safeParse(mention).success).toBe(true);
    expect(Mention.safeParse({ ...mention, platform: "TIKTOK" }).success).toBe(false);
    expect(Mention.safeParse({ ...mention, snippet: "x".repeat(301) }).success).toBe(false);
  });
  it("social links name only the five platforms; the list is capped", () => {
    expect(SocialLink.safeParse({ platform: "X", url: "https://x.com/acme", found_on: "https://acme.example/" }).success).toBe(true);
    expect(SocialLink.safeParse({ platform: "NEWS", url: "https://x.example", found_on: "https://acme.example/" }).success).toBe(false);
    const many = Array.from({ length: MAX_MENTIONS_PER_COMPANY + 1 }, (_, i) => ({ ...mention, id: `m${i}` }));
    expect(MentionList.safeParse({ run_id: "r1", searched: true, social_links: [], mentions: many, message: null }).success).toBe(false);
  });
  it("platform hosts are registrable domains", () => {
    for (const hosts of Object.values(PLATFORM_HOSTS)) for (const h of hosts) expect(h).toMatch(/^[a-z0-9.-]+\.[a-z]{2,}$/);
  });
});
