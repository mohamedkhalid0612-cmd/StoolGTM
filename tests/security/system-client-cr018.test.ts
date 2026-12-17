/**
 * CR-018 (found by the live pipeline test, 2026-12-16): the Autopilot has no signed-in person, so a store method that reads through the person's session got database error 42501 and the draft
 * step never wrote a draft. `userClient()` now answers with the service role while the system acts. That is safe only while EVERY method that reads through it filters by the verified organization
 * id itself, so this test pins both halves in the source: the switch, and the organization filter next to every call.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (f: string): string => readFileSync(`${process.cwd()}/lib/server/${f}`, "utf8").replace(/\r\n/g, "\n");

describe("the system's database client (CR-018)", () => {
  const store = read("supabase-store.ts");

  it("userClient answers with the service role while the Autopilot acts, before it reads any cookie", () => {
    const start = store.indexOf("async function userClient()");
    expect(start).toBeGreaterThan(-1);
    const body = store.slice(start, store.indexOf("\n}\n", start));
    const gate = body.indexOf("autopilotActive()");
    const cookie = body.indexOf("await cookies()");
    expect(gate, "the switch exists").toBeGreaterThan(-1);
    expect(cookie, "cookies are read after it").toBeGreaterThan(gate);
    expect(body.slice(gate, cookie)).toContain("serviceClient()");
  });

  it("every method that reads through the person's client names the organization in its query (the one exception: the auth check itself, which the system never calls)", () => {
    const lines = store.split("\n");
    const unfiltered: string[] = [];
    lines.forEach((line, i) => {
      if (!line.includes("userClient()") || line.includes("function userClient")) return;
      const block = lines.slice(i, i + 12).join("\n");
      const filtered = block.includes("org_id") || /\.eq\("id",\s*orgId\)/.test(block);
      if (!filtered) unfiltered.push(line.trim().slice(0, 90));
    });
    expect(unfiltered.sort()).toEqual([
      "const { data, error } = await (await userClient()).auth.getUser(); // validates the JWT wi", // currentUser
      "const db = await userClient();", // insertCompanies: its rows carry the organization id
    ].sort());
  });

  it("the other two stores that take the client from this file filter by the organization too", () => {
    for (const f of ["held-list-store.ts", "insights-store.ts"]) {
      const text = read(f);
      expect(text, f).toMatch(/org_id/);
    }
  });
});
