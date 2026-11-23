import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * Regression guard (coordinator review of PR #1 x PR #2): RLS only shows a user memberships of their ACTIVE
 * organization, so the caller's own-membership lookup must use the service client (scoped to the verified user id),
 * otherwise invited members can never accept an invitation. The live flow is verified against the dev project.
 */
describe("own-membership lookup and RLS", () => {
  const src = readFileSync("lib/server/supabase-store.ts", "utf8");
  const start = src.indexOf("async findOwnMembership");
  const end = src.indexOf("async activateMembership");
  const body = src.slice(start, end);

  it("reads through the service client, not the user session", () => {
    expect(body).toContain("serviceClient()");
    expect(body).not.toContain("userClient()");
  });
  it("filters by the user id and excludes removed members", () => {
    expect(body).toMatch(/\.eq\("user_id", userId\)/);
    expect(body).toMatch(/\.neq\("status", "removed"\)/);
  });
});
