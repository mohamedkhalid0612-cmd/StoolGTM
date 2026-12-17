import { describe, expect, it } from "vitest";
import {
  APPROVED_VIA,
  AUTOPILOT_AUDIT_ACTIONS,
  AUTOPILOT_CONFIRMATION_PHRASE,
  AUTOPILOT_DEFAULTS,
  AUTOPILOT_HOLD_REASONS,
  AUTOPILOT_HOLD_WORDS,
  AUTOPILOT_FOLLOW_UPS_WAIT_NOTE,
  AUTOPILOT_LIMIT_CEILINGS,
  AUTOPILOT_OWN_DRAFTS_NOTE,
  AUTOPILOT_REPLY_CHECK_READY,
  AutopilotHeldItem,
  AutopilotSettingsInput,
  AutopilotSettingsView,
  AutopilotStatus,
  AutopilotDayNumbers,
} from "./autopilot";
import { PERSONA_BAND_THRESHOLDS } from "./persona-score";

const input = { enabled: false, min_band: "HIGH", discovery_runs_per_day: 1, companies_per_day: 3, follow_up_after_days: 5 };

describe("Autopilot settings (CR-018 phase F1)", () => {
  it("is off by default and the defaults are the first-week numbers inside the ceilings", () => {
    expect(AUTOPILOT_DEFAULTS.enabled).toBe(false);
    expect(AUTOPILOT_DEFAULTS.min_band).toBe("HIGH");
    expect(AUTOPILOT_DEFAULTS.companies_per_day).toBeLessThanOrEqual(AUTOPILOT_LIMIT_CEILINGS.companies_per_day);
    expect(AUTOPILOT_DEFAULTS.discovery_runs_per_day).toBeLessThanOrEqual(AUTOPILOT_LIMIT_CEILINGS.discovery_runs_per_day);
    expect(AutopilotSettingsInput.safeParse({ ...AUTOPILOT_DEFAULTS }).success).toBe(true);
  });
  it("refuses a number above its ceiling, a band that is not allowed, a follow-up delay outside 2 to 30 days and any extra key", () => {
    expect(AutopilotSettingsInput.safeParse(input).success).toBe(true);
    expect(AutopilotSettingsInput.safeParse({ ...input, companies_per_day: 26 }).success).toBe(false);
    expect(AutopilotSettingsInput.safeParse({ ...input, discovery_runs_per_day: 6 }).success).toBe(false);
    expect(AutopilotSettingsInput.safeParse({ ...input, min_band: "LOW" }).success).toBe(false);
    expect(AutopilotSettingsInput.safeParse({ ...input, follow_up_after_days: 1 }).success).toBe(false);
    expect(AutopilotSettingsInput.safeParse({ ...input, follow_up_after_days: 31 }).success).toBe(false);
    expect(AutopilotSettingsInput.safeParse({ ...input, approved_by: "x" }).success).toBe(false);
    expect(AutopilotSettingsInput.safeParse({ ...input, enabled: true, confirmation: AUTOPILOT_CONFIRMATION_PHRASE }).success).toBe(true);
  });
  it("the view carries the ceilings as literals so a screen never hard-codes them", () => {
    const view = { ...input, paused: false, pause_reason: null, paused_at: null, updated_at: null, ceilings: { discovery_runs_per_day: 5, companies_per_day: 25 } };
    expect(AutopilotSettingsView.safeParse(view).success).toBe(true);
    expect(AutopilotSettingsView.safeParse({ ...view, ceilings: { discovery_runs_per_day: 6, companies_per_day: 25 } }).success).toBe(false);
  });
});

describe("the automatic gate's words and records", () => {
  it("every hold reason has a plain sentence and the words never name a person", () => {
    for (const reason of AUTOPILOT_HOLD_REASONS) {
      const words = AUTOPILOT_HOLD_WORDS[reason];
      expect(words.length, reason).toBeGreaterThan(10);
      expect(words, reason).not.toMatch(/\b(send|sends)\b.*\bwithout\b/i);
    }
    expect(Object.keys(AUTOPILOT_HOLD_WORDS).sort()).toEqual([...AUTOPILOT_HOLD_REASONS].sort());
  });
  it("automatic follow-ups depend on the reply check (phase F3): the code exists, the setting decides, and the notes say so", () => {
    // The companion's reply check exists since F3. A follow-up must never reach someone who answered or asked to stop: the server also needs the `read_replies` setting and a clean recent read.
    expect(AUTOPILOT_REPLY_CHECK_READY).toBe(true);
    expect(AUTOPILOT_FOLLOW_UPS_WAIT_NOTE).toMatch(/Read replies/);
    expect(AUTOPILOT_OWN_DRAFTS_NOTE).toMatch(/asked for itself/);
    expect(AUTOPILOT_HOLD_REASONS).toContain("RESEARCH_NEEDS_LOOK");
    expect(AUTOPILOT_HOLD_REASONS).toHaveLength(13); // 11 in F1, plus NO_BOOKING_LINK and REPLY_TURN_LIMIT in F4
  });
  it("a held item has at least one reason and holds no text, name or link field", () => {
    const item = { draft_id: "d1", company: { id: "c1", name: "Acme" }, draft_kind: "FIRST", held_at: "2026-12-16T09:00:00Z", reasons: ["BAND_TOO_LOW"], band: "MEDIUM", overall: 70 };
    expect(AutopilotHeldItem.safeParse(item).success).toBe(true);
    expect(AutopilotHeldItem.safeParse({ ...item, reasons: [] }).success).toBe(false);
    expect(Object.keys(AutopilotHeldItem.shape).sort()).toEqual(["band", "company", "draft_id", "draft_kind", "held_at", "overall", "reasons"]);
  });
  it("the minimum band HIGH is overall 75 and lowest reader 60 (the CR-014 thresholds the gate relies on)", () => {
    expect(PERSONA_BAND_THRESHOLDS.HIGH).toEqual({ overall: 75, lowest: 60 });
  });
  it("audit actions are their own list, all prefixed AUTOPILOT_, and never name a send", () => {
    expect(AUTOPILOT_AUDIT_ACTIONS.every((a) => a.startsWith("AUTOPILOT_"))).toBe(true);
    expect(AUTOPILOT_AUDIT_ACTIONS.some((a) => /SEND|SENT|DELIVER|APPROV/.test(a))).toBe(false);
    expect([...APPROVED_VIA]).toEqual(["person", "autopilot"]);
  });
  it("the status and the day numbers hold counts and a state, nothing personal", () => {
    const numbers = { discovery_runs: 1, companies_started: 3, drafts_written: 3, released: 2, held: 1, queued: 2, follow_ups_requested: 0 };
    expect(AutopilotDayNumbers.safeParse(numbers).success).toBe(true);
    const status = { state: "RUNNING", blocked_by: [], today: numbers, held_total: 1, waiting_for_contact: 2, last_tick_at: null };
    expect(AutopilotStatus.safeParse(status).success).toBe(true);
    expect(AutopilotStatus.safeParse({ ...status, state: "SENDING" }).success).toBe(false);
  });
});
