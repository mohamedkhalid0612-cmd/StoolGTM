/**
 * AC51: Confidence, missing information and validation (CR-007 decisions 7 and 8). Plan: T-M4c-A51.
 * Confidence is computed by code with its inputs shown; a thin site is LOW and a rich one higher; missing items carry questions;
 * validation recommendations follow what is missing.
 *
 * Live, route level. Needs the thin mock fixture (WS-AI; domain `M4C_SITES.thin`, override with M4C_THIN_DOMAIN) and BrightPath.
 *
 * Test name -> requirement / test ID
 *   "AC51: the confidence score is the kickoff formula applied to the version"        AC51  decision 7
 *   "AC51: the inputs are shown and consistent with the version"                       AC51
 *   "AC51: a thin site is LOW, a rich site scores higher"                              AC51
 *   "AC51: every missing section has a plain question, critical gaps are flagged"      AC51  decision 8
 *   "AC51: validation recommendations are fixed text and follow what is missing"       AC51
 *   "AC51: the confidence is recomputed when a section is edited"                      AC51
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { announceSkip, appBase, live, skipReason } from "../support/env";
import { makeWorkspace } from "../support/m2";
import { ALL_SECTIONS, CRITICAL_SECTIONS, M4C_SITES, editOf, expectedConfidence, filledSections, generateIcp, levelRank, saveIcpVersion } from "../support/m4c";
import { createHarness, type Harness } from "../support/supabase";
import type { IcpVersion } from "../../lib/contracts/icp";

const skip = skipReason(true);
announceSkip("AC51", skip);

describe.skipIf(!!skip)("AC51: confidence, missing information and validation", () => {
  let h: Harness;
  let rich: IcpVersion;
  let thin: IcpVersion;
  let richWs: Awaited<ReturnType<typeof makeWorkspace>>;

  beforeAll(async () => {
    h = createHarness(live!, { appBase });
    richWs = await makeWorkspace(h, "ac51r");
    const thinWs = await makeWorkspace(h, "ac51t");
    rich = (await generateIcp(richWs.admin, { website_url: M4C_SITES.rich })).icp;
    thin = (await generateIcp(thinWs.admin, { website_url: M4C_SITES.thin })).icp;
  }, 180_000);
  afterAll(async () => { await h?.cleanup(); }, 120_000);

  it("AC51: the confidence score is the kickoff formula applied to the version", async () => {
    for (const [name, v] of [["rich", rich], ["thin", thin]] as const) {
      const want = expectedConfidence(v);
      const got = v.analysis!.confidence;
      expect(got.score, `${name}: score (expected ${want.score} from critical ${want.filledCritical}/3, other ${want.filledOther}/10, verified share ${want.verifiedShare.toFixed(2)})`).toBeGreaterThanOrEqual(want.score - 1);
      expect(got.score).toBeLessThanOrEqual(want.score + 1);
      // M4c-I7: HIGH needs a score of 75 AND enough detail sections filled; a high score with too few is MEDIUM and the explanation says so
      expect(got.level, `${name}: level follows the score and the detail rule`).toBe(want.level);
      if (got.score >= 75 && want.level !== "HIGH") expect(got.explanation, `${name}: says why it is not HIGH`).toMatch(/Shown as MEDIUM, not HIGH/);
      expect(got.explanation.length).toBeGreaterThan(0);
    }
  });

  it("AC51: the inputs are shown and consistent with the version", async () => {
    for (const v of [rich, thin]) {
      const i = v.analysis!.confidence.inputs;
      expect(i.sections_total).toBe(ALL_SECTIONS.length);
      expect(i.sections_missing, "missing = sections without an item or value").toBe(ALL_SECTIONS.length - filledSections(v).length);
      expect(i.sections_verified + i.sections_from_you + i.sections_missing).toBeLessThanOrEqual(i.sections_total);
      expect(i.items_verified + i.items_from_you).toBeGreaterThanOrEqual(0);
    }
    expect(rich.analysis!.confidence.inputs.items_verified, "a rich site has verified items").toBeGreaterThan(0);
  });

  it("AC51: a thin site is LOW, a rich site scores higher", async () => {
    expect(thin.analysis!.confidence.level).toBe("LOW");
    expect(rich.analysis!.confidence.score).toBeGreaterThan(thin.analysis!.confidence.score);
    expect(levelRank(rich.analysis!.confidence.level)).toBeGreaterThan(levelRank(thin.analysis!.confidence.level));
  });

  it("AC51: every missing section has a plain question, critical gaps are flagged", async () => {
    const missing = thin.analysis!.missing;
    const empty = ALL_SECTIONS.filter((s) => !filledSections(thin).includes(s));
    for (const s of CRITICAL_SECTIONS.filter((c) => empty.includes(c))) {
      const m = missing.find((x) => x.section === s);
      expect(m, `a critical gap (${s}) is listed`).toBeDefined();
      expect(m?.critical, `${s} is critical`).toBe(true);
      expect(m?.question.trim().length, `${s} has a question`).toBeGreaterThan(10);
    }
    for (const m of missing) {
      expect(m.question.trim().length, `${m.section} has a question`).toBeGreaterThan(0);
      expect(m.critical, `${m.section}: critical only for industries, countries and offering`).toBe((CRITICAL_SECTIONS as readonly string[]).includes(m.section));
    }
    expect(missing.map((m) => m.section).filter((s) => filledSections(thin).includes(s)), "nothing is listed as missing when it is filled").toEqual([]);
  });

  it("AC51: validation recommendations are fixed text and follow what is missing", async () => {
    const t = thin.analysis!.validation;
    const r = rich.analysis!.validation;
    expect(t.length, "a thin ICP gets recommendations").toBeGreaterThan(0);
    expect(t.length).toBeGreaterThanOrEqual(r.length);
    for (const v of [...t, ...r]) {
      expect(v.id.length).toBeGreaterThan(0);
      expect(v.text).not.toMatch(/AI[ _-]?(guess|hypothesis)|inferred/i);
    }
    expect(new Set(t.map((x) => x.id)).size, "ids are unique").toBe(t.length);
    // Same input gives the same text (fixed templates): ids shared by rich and thin carry identical text.
    for (const a of t) { const b = r.find((x) => x.id === a.id); if (b) expect(b.text).toBe(a.text); }
  });

  it("AC51: the confidence is recomputed when a section is edited", async () => {
    const edited = await saveIcpVersion(richWs.admin, editOf(rich, (d) => {
      d.profile.pain_points = [{ text: "Slow lead follow-up", label: "FROM_YOU" }];
      d.profile.desired_outcomes = [{ text: "More qualified leads", label: "FROM_YOU" }];
    }));
    const want = expectedConfidence(edited);
    expect(Math.abs(edited.analysis!.confidence.score - want.score)).toBeLessThanOrEqual(1);
    expect(edited.analysis!.confidence.inputs.items_from_you, "the two new items are counted as From you").toBeGreaterThanOrEqual(rich.analysis!.confidence.inputs.items_from_you + 2);
  });
});
