/**
 * AC49: Verified-only (CR-005, CR-007, owner decision). Plan: T-M4c-A49, T-M4c-U01, T-M4c-U02.
 * Every VERIFIED_ON_SITE item has a quote that is on the named page and supports it; no AI label exists; client-sent labels are ignored;
 * an edited item becomes From you.
 *
 * Live, route level. The quote check reads the fixture pages in lib/research/__fixtures__/sites.ts (the same pages the mock reader serves).
 *
 * Test name -> requirement / test ID
 *   "AC49: every verified item and evidence entry has a quote that is on its page"       AC49  T-M4c-U01
 *   "AC49: no AI-guess label or text exists in the ICP"                                   AC49
 *   "AC49: a label the client sends is not accepted as a value (no AI label)"             AC49
 *   "AC49: client-sent labels, quotes and pages are ignored on a new item"                AC49  T-M4c-U02
 *   "AC49: an unchanged verified item keeps its quote even if the client alters it"       AC49  T-M4c-U02
 *   "AC49: an edited item becomes From you with no quote"                                 AC49
 *   "AC49: a new customer industry has no evidence, so it is shown as From you"           AC49
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { expectApiError } from "../support/assertions";
import { announceSkip, appBase, live, skipReason } from "../support/env";
import { makeWorkspace, type Workspace } from "../support/m2";
import { M4C_SITES, criteriaLabel, editOf, generateIcp, norm, profileOf, saveIcpRaw, saveIcpVersion, verifiedItems, verifiedOnlyProblems } from "../support/m4c";
import { createHarness, type Harness } from "../support/supabase";
import type { IcpVersion } from "../../lib/contracts/icp";

const skip = skipReason(true);
announceSkip("AC49", skip);

const FAKE = { snippet: "We are the number one choice for everyone", source_url: "https://evil.example/claims" };

describe.skipIf(!!skip)("AC49: only verified facts carry the verified label", () => {
  let h: Harness;
  let ws: Workspace;
  let v1: IcpVersion;
  /** The newest version: an edit starts from it (a save from an older version is refused with a conflict, M4c audit D5). */
  let cur: IcpVersion;

  beforeAll(async () => {
    h = createHarness(live!, { appBase });
    ws = await makeWorkspace(h, "ac49");
    v1 = (await generateIcp(ws.admin, { website_url: M4C_SITES.rich })).icp;
    cur = v1;
  }, 180_000);
  afterAll(async () => { await h?.cleanup(); }, 120_000);

  it("AC49: every verified item and evidence entry has a quote that is on its page", async () => {
    expect(verifiedOnlyProblems(v1)).toEqual([]);
    expect(verifiedItems(v1).length + v1.evidence.filter((e) => e.basis === "stated").length, "a rich site gives verified values").toBeGreaterThan(0);
  });

  it("AC49: no AI-guess label or text exists in the ICP", async () => {
    expect(JSON.stringify(v1)).not.toMatch(/AI[ _-]?(guess|hypothesis)|inferred/i);
    expect(v1.evidence.filter((e) => e.basis === "inferred")).toEqual([]);
  });

  it("AC49: a label the client sends is not accepted as a value (no AI label)", async () => {
    const bad = editOf(v1, (d) => { d.profile.objections = [{ text: "Price", label: "AI_HYPOTHESIS" } as never]; });
    expectApiError(await saveIcpRaw(ws.admin, bad), 400, "VALIDATION_FAILED");
  });

  it("AC49: client-sent labels, quotes and pages are ignored on a new item", async () => {
    const v2 = await saveIcpVersion(ws.admin, editOf(cur, (d) => {
      d.profile.pain_points = [{ text: "Slow lead follow-up", label: "VERIFIED_ON_SITE", ...FAKE }];
    }));
    cur = v2;
    const item = profileOf(v2).pain_points.find((i) => norm(i.text) === "slow lead follow-up");
    expect(item, "the item is saved").toBeDefined();
    expect(item?.label, "the server decides the label").toBe("FROM_YOU");
    expect(item?.snippet).toBeUndefined();
    expect(item?.source_url).toBeUndefined();
    expect(JSON.stringify(v2)).not.toContain("evil.example");
    expect(verifiedOnlyProblems(v2)).toEqual([]);
  });

  it("AC49: an unchanged verified item keeps its quote even if the client alters it", async () => {
    const original = verifiedItems(v1)[0];
    expect(original, "the rich site has at least one verified profile item").toBeDefined();
    const { section, item } = original;
    const v3 = await saveIcpVersion(ws.admin, editOf(cur, (d) => {
      const list = d.profile[section as "offering"];
      const i = list.find((x) => x.text === item.text)!;
      i.label = "FROM_YOU"; // the client tries to relabel it
      i.snippet = FAKE.snippet;
      i.source_url = FAKE.source_url;
    }));
    cur = v3;
    const kept = profileOf(v3)[section as "offering"].find((x) => x.text === item.text);
    expect(kept?.label, "unchanged text keeps its server-known label").toBe("VERIFIED_ON_SITE");
    expect(kept?.snippet).toBe(item.snippet);
    expect(kept?.source_url).toBe(item.source_url);
  });

  it("AC49: an edited item becomes From you with no quote", async () => {
    const { section, item } = verifiedItems(v1)[0];
    const v4 = await saveIcpVersion(ws.admin, editOf(cur, (d) => {
      const i = d.profile[section as "offering"].find((x) => x.text === item.text)!;
      i.text = `${item.text} (our wording)`;
    }));
    cur = v4;
    const edited = profileOf(v4)[section as "offering"].find((x) => x.text.includes("(our wording)"));
    expect(edited?.label).toBe("FROM_YOU");
    expect(edited?.snippet).toBeUndefined();
    expect(edited?.source_url).toBeUndefined();
    expect(verifiedOnlyProblems(v4)).toEqual([]);
  });

  it("AC49: a new customer industry has no evidence, so it is shown as From you; the stated ones stay verified", async () => {
    const v5 = await saveIcpVersion(ws.admin, editOf(cur, (d) => { d.criteria.industries.push("Healthcare"); }));
    cur = v5;
    expect(criteriaLabel(v5, "industries", "Healthcare")).toBe("FROM_YOU");
    expect(criteriaLabel(v5, "industries", "Logistics")).toBe("VERIFIED_ON_SITE");
    expect(verifiedOnlyProblems(v5)).toEqual([]);
  });
});
