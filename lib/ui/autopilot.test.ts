/**
 * The pure rules of the Autopilot screens (CR-018 phase F1): the words of every state and every hold reason, the settings form and its ceilings, the typed confirmation, Pause and Resume,
 * the held list, the Home figures and the note on a released draft. No browser needed. Owner: WS-FE.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  AUTOPILOT_BLOCKED_BY,
  AUTOPILOT_CONFIRMATION_PHRASE,
  AUTOPILOT_DEFAULTS,
  AUTOPILOT_FOLLOW_UP_DAYS,
  AUTOPILOT_FOLLOW_UPS_WAIT_NOTE,
  AUTOPILOT_HOLD_REASONS,
  AUTOPILOT_HOLD_WORDS,
  AUTOPILOT_LIMIT_CEILINGS,
  AUTOPILOT_ON_WARNING,
  AUTOPILOT_RELEASED_NOTE,
  AUTOPILOT_STATES,
  type AutopilotDayNumbers,
  type AutopilotHeldItem,
  type AutopilotSettingsView,
  type AutopilotStatus,
} from "@/lib/contracts/autopilot";
import { PERSONA_BAND_THRESHOLDS } from "@/lib/contracts/persona-score";
import { contrastRatio, parsePalette, TEXT_MIN } from "./contrast";
import {
  appendHeld,
  AUTOPILOT_ADMIN_CONTROL_NOTE,
  AUTOPILOT_BADGE_DESCRIPTION,
  AUTOPILOT_COMPANION_HREF,
  AUTOPILOT_HELD_FOR_REVIEWERS_NOTE,
  AUTOPILOT_HREF,
  AUTOPILOT_SENDS_NOTHING_NOTE,
  AUTOPILOT_STATE_INFO,
  AUTOPILOT_VIEW_ONLY_NOTE,
  autopilotCompanyHref,
  autopilotDraftHref,
  autopilotHeldHref,
  autopilotNumberFields,
  autopilotStatusModel,
  BAND_CHOICES,
  BLOCKED_WORDS,
  checkAutopilotForm,
  controlModel,
  dayNumberRows,
  FOLLOW_UP_HINT_NOT_READING,
  FOLLOW_UP_HINT_READING,
  FOLLOW_UPS_OFF_LINE,
  formChanged,
  formFromSettings,
  HELD_KIND_LABEL,
  HELD_PAGE_SIZE,
  heldReasonWords,
  heldScoreWords,
  heldSummary,
  heldTotalWords,
  homeFigures,
  howItWorksLines,
  inputFromSaved,
  lastRanWords,
  needsConfirmation,
  PAUSE_CONSEQUENCE,
  PAUSE_REASON_WORDS,
  PAUSE_WHILE_OFF,
  pausedWords,
  phraseHint,
  phraseMatches,
  releasedByAutopilot,
  releasedNote,
  RESUME_CONSEQUENCE,
  RESUME_WHILE_OFF,
  serverFieldErrors,
  startSummaryLines,
  waitingForContactWords,
} from "./autopilot";
import { timeAgo } from "./shell-notifications";

const ceilings = { discovery_runs_per_day: AUTOPILOT_LIMIT_CEILINGS.discovery_runs_per_day, companies_per_day: AUTOPILOT_LIMIT_CEILINGS.companies_per_day } as const;
const settings = (over: Partial<AutopilotSettingsView> = {}): AutopilotSettingsView => ({
  enabled: false,
  min_band: AUTOPILOT_DEFAULTS.min_band,
  discovery_runs_per_day: AUTOPILOT_DEFAULTS.discovery_runs_per_day,
  companies_per_day: AUTOPILOT_DEFAULTS.companies_per_day,
  follow_up_after_days: AUTOPILOT_DEFAULTS.follow_up_after_days,
  paused: false,
  pause_reason: null,
  paused_at: null,
  updated_at: null,
  ceilings,
  ...over,
});
const day = (over: Partial<AutopilotDayNumbers> = {}): AutopilotDayNumbers => ({ discovery_runs: 0, companies_started: 0, drafts_written: 0, released: 0, held: 0, queued: 0, follow_ups_requested: 0, ...over });
const status = (over: Partial<AutopilotStatus> = {}): AutopilotStatus => ({ state: "RUNNING", blocked_by: [], today: day(), held_total: 0, waiting_for_contact: 0, last_tick_at: null, ...over });
const held = (over: Partial<AutopilotHeldItem> = {}): AutopilotHeldItem => ({
  draft_id: "d1",
  company: { id: "c1", name: "Dunmore Cold Storage" },
  draft_kind: "FIRST",
  held_at: "2026-12-16T09:00:00.000Z",
  reasons: ["BAND_TOO_LOW"],
  band: "MEDIUM",
  overall: 66,
  ...over,
});
const NOW = new Date("2026-12-16T12:00:00.000Z");

describe("the state in words", () => {
  it("every state has a label, a tone and a sentence, and the four labels are Off, Paused, Blocked and Running", () => {
    expect(Object.keys(AUTOPILOT_STATE_INFO).sort()).toEqual([...AUTOPILOT_STATES].sort());
    expect(AUTOPILOT_STATES.map((s) => AUTOPILOT_STATE_INFO[s].label)).toEqual(["Off", "Paused", "Blocked", "Running"]);
    for (const s of AUTOPILOT_STATES) expect(AUTOPILOT_STATE_INFO[s].text.length).toBeGreaterThan(30);
  });
  it("Off says that a person still approves every message", () => {
    expect(AUTOPILOT_STATE_INFO.OFF.text).toMatch(/a person approves every message/);
  });
  it("Blocked names every reason in the server's order, one plain sentence each, and the other states name none", () => {
    const blocked = autopilotStatusModel({ state: "BLOCKED", blocked_by: ["LINKEDIN_OFF", "NO_DEVICE"] });
    expect(blocked.reasons).toEqual([BLOCKED_WORDS.LINKEDIN_OFF, BLOCKED_WORDS.NO_DEVICE]);
    expect(blocked.label).toBe("Blocked");
    for (const state of ["OFF", "PAUSED", "RUNNING"] as const) expect(autopilotStatusModel({ state, blocked_by: ["LINKEDIN_PAUSED"] }).reasons, state).toEqual([]);
  });
  it("every blocked_by code has its own sentence: off, paused, stopped, no paired computer", () => {
    expect(Object.keys(BLOCKED_WORDS).sort()).toEqual([...AUTOPILOT_BLOCKED_BY].sort());
    expect(BLOCKED_WORDS.LINKEDIN_OFF).toMatch(/companion is off/);
    expect(BLOCKED_WORDS.LINKEDIN_PAUSED).toMatch(/companion is paused/);
    expect(BLOCKED_WORDS.LINKEDIN_KILL_SWITCH).toMatch(/stopped/);
    expect(BLOCKED_WORDS.NO_DEVICE).toMatch(/no paired computer/);
  });
  it("a paused Autopilot says who paused it", () => {
    expect(pausedWords({ pause_reason: "MANUAL" })).toContain(PAUSE_REASON_WORDS.MANUAL);
    expect(pausedWords({ pause_reason: "SAFETY" })).toContain("safety reason");
    expect(pausedWords({ pause_reason: null })).toBe(AUTOPILOT_STATE_INFO.PAUSED.text);
  });
  it("the pages it links to are the companion's settings, the held list and the one draft", () => {
    expect(AUTOPILOT_HREF).toBe("/autopilot");
    expect(AUTOPILOT_COMPANION_HREF).toBe("/settings/linkedin");
    expect(autopilotHeldHref()).toBe("/autopilot#autopilot-held");
    expect(autopilotCompanyHref("c 1")).toBe("/companies/c%201");
    expect(autopilotDraftHref("d/1")).toBe("/approvals/d%2F1");
  });
});

describe("today's numbers", () => {
  it("lists the seven numbers of the contract in the order the loop runs", () => {
    const rows = dayNumberRows(day({ discovery_runs: 1, companies_started: 3, drafts_written: 4, released: 2, held: 3, queued: 2, follow_ups_requested: 1 }));
    expect(rows.map((r) => r.key)).toEqual(["discovery_runs", "companies_started", "drafts_written", "released", "held", "queued", "follow_ups_requested"]);
    expect(rows.map((r) => r.value)).toEqual([1, 3, 4, 2, 3, 2, 1]);
    expect(rows.every((r) => r.limitText === null && !r.full)).toBe(true);
  });
  it("adds 'x of y today' to the two rows a daily number limits, and says when it is used up", () => {
    const rows = dayNumberRows(day({ discovery_runs: 1, companies_started: 2 }), { discovery_runs_per_day: 1, companies_per_day: 3 });
    expect(rows[0]).toMatchObject({ limitText: "1 of 1 today", full: true });
    expect(rows[1]).toMatchObject({ limitText: "2 of 3 today", full: false });
    expect(rows[2].limitText).toBeNull();
  });
  it("a limit of 0 is never 'used up' (it means the system never starts one)", () => {
    expect(dayNumberRows(day(), { discovery_runs_per_day: 0, companies_per_day: 0 })[0]).toMatchObject({ limitText: "0 of 0 today", full: false });
  });
  it("the waiting and held sentences say what the number means", () => {
    expect(waitingForContactWords(0)).toBe("No company is waiting for a contact.");
    expect(waitingForContactWords(1)).toBe("1 company is waiting for a saved contact to write to.");
    expect(waitingForContactWords(4)).toBe("4 companies are waiting for a saved contact to write to.");
    expect(heldTotalWords(0)).toBe("Nothing is held.");
    expect(heldTotalWords(1)).toBe("1 message is held for a person.");
    expect(heldTotalWords(12)).toBe("12 messages are held for a person.");
  });
  it("says when it last ran, or that it has not run yet", () => {
    expect(lastRanWords(null, timeAgo, NOW)).toBe("Autopilot has not run yet.");
    expect(lastRanWords("2026-12-16T11:56:00.000Z", timeAgo, NOW)).toBe("Last ran 4 min ago.");
  });
  it("the Home card shows three of today's numbers and every held message, and the held one asks for attention only when something is held", () => {
    const figures = homeFigures(status({ today: day({ companies_started: 3, released: 1, queued: 2 }), held_total: 12 }));
    expect(figures.map((f) => f.key)).toEqual(["started", "released", "queued", "held"]);
    expect(figures.map((f) => f.value)).toEqual(["3", "1", "2", "12"]);
    expect(figures[3]).toMatchObject({ label: "Held for a person", attention: true });
    expect(figures[1].note).toBe("message today");
    expect(homeFigures(status({ held_total: 0 }))[3]).toMatchObject({ value: "0", attention: false, note: "nothing is held" });
  });
});

describe("Pause and Resume", () => {
  it("a running Autopilot offers Pause with the plain consequence beside it", () => {
    expect(controlModel({ enabled: true, paused: false })).toEqual({ action: "PAUSE", label: "Pause Autopilot", reason: null, consequence: PAUSE_CONSEQUENCE });
    expect(PAUSE_CONSEQUENCE).toMatch(/stops new messages from being released and queued at once/);
    expect(PAUSE_CONSEQUENCE).toMatch(/already holds is finished/);
  });
  it("a paused Autopilot offers Resume, and says what resuming lets it do", () => {
    expect(controlModel({ enabled: true, paused: true })).toEqual({ action: "RESUME", label: "Resume Autopilot", reason: null, consequence: RESUME_CONSEQUENCE });
    expect(RESUME_CONSEQUENCE).toMatch(/Messages already held stay held/);
  });
  it("while Autopilot is off the button is off, with the reason, because the server refuses to resume (409) and there is nothing to pause", () => {
    expect(controlModel({ enabled: false, paused: false })).toMatchObject({ action: "PAUSE", reason: PAUSE_WHILE_OFF });
    expect(controlModel({ enabled: false, paused: true })).toMatchObject({ action: "RESUME", reason: RESUME_WHILE_OFF });
  });
  it("who may do what is said in one sentence each", () => {
    expect(AUTOPILOT_ADMIN_CONTROL_NOTE).toMatch(/Only an Admin/);
    expect(AUTOPILOT_VIEW_ONLY_NOTE).toMatch(/Only an Admin can change them/);
    expect(AUTOPILOT_HELD_FOR_REVIEWERS_NOTE).toMatch(/Reviewers and Admins only/);
  });
});

describe("the typed confirmation", () => {
  it("only off to on needs it", () => {
    expect(needsConfirmation(false, true)).toBe(true);
    expect(needsConfirmation(true, true)).toBe(false);
    expect(needsConfirmation(true, false)).toBe(false);
    expect(needsConfirmation(false, false)).toBe(false);
  });
  it("matches the contract's phrase exactly: the capitals count, spaces around it do not", () => {
    expect(AUTOPILOT_CONFIRMATION_PHRASE).toBe("START AUTOPILOT");
    expect(phraseMatches("START AUTOPILOT")).toBe(true);
    expect(phraseMatches("  START AUTOPILOT ")).toBe(true);
    for (const wrong of ["", "start autopilot", "Start Autopilot", "START  AUTOPILOT", "STARTAUTOPILOT", "START AUTOPILOT NOW", "START", "AUTOPILOT"]) expect(phraseMatches(wrong), wrong).toBe(false);
  });
  it("hints only when the person has gone the wrong way: nothing on the way to the phrase, or when it is right", () => {
    expect(phraseHint("")).toBeNull();
    expect(phraseHint("STA")).toBeNull();
    expect(phraseHint("START AUTOPILOT")).toBeNull();
    expect(phraseHint("start autopilot")).toBe("Use capital letters, exactly as shown.");
    expect(phraseHint("GO")).toBe("That is not the phrase yet. Type it exactly as shown.");
  });
  it("the warning under the switch is the contract's sentence, and says no person approves while it is on", () => {
    expect(AUTOPILOT_ON_WARNING).toMatch(/no person approves messages/);
  });
  it("the dialog lists what will start, in numbers the person set", () => {
    const lines = startSummaryLines({ min_band: "HIGH", discovery_runs_per_day: 1, companies_per_day: 3, follow_up_after_days: 5 });
    // The follow-up line follows the Read replies SETTING (off here, so a person writes follow-ups by hand).
    expect(lines).toEqual(["Reader score: High or better is released.", "Up to 1 search for companies and 3 companies started per day.", "No follow-ups on its own while Read replies is off. A person writes follow-ups by hand."]);
    expect(startSummaryLines({ min_band: "MEDIUM", discovery_runs_per_day: 0, companies_per_day: 1, follow_up_after_days: 2 })[1]).toBe("Up to 0 searches for companies and 1 company started per day.");
  });
  it("the follow-up line follows the Read replies setting: on says one follow-up after N days without a reply, off or left out says a person writes them", () => {
    const base = { min_band: "HIGH" as const, discovery_runs_per_day: 1, companies_per_day: 3 };
    expect(startSummaryLines({ ...base, follow_up_after_days: 5, read_replies: true })[2]).toBe("One follow-up after 5 days without a reply.");
    expect(startSummaryLines({ ...base, follow_up_after_days: 1, read_replies: true })[2]).toBe("One follow-up after 1 day without a reply.");
    expect(startSummaryLines({ ...base, follow_up_after_days: 5, read_replies: false })[2]).toBe(FOLLOW_UPS_OFF_LINE);
    expect(startSummaryLines({ ...base, follow_up_after_days: 5 })[2]).toBe(FOLLOW_UPS_OFF_LINE);
    expect(FOLLOW_UPS_OFF_LINE).toMatch(/Read replies is off/);
  });
  it("the words under 'Days before a follow-up' follow the setting too", () => {
    const find = (on: boolean) => autopilotNumberFields({ ...AUTOPILOT_LIMIT_CEILINGS }, on).find((f) => f.key === "follow_up_after_days")!;
    expect(find(true).hint).toBe(FOLLOW_UP_HINT_READING);
    expect(find(false).hint).toBe(FOLLOW_UP_HINT_NOT_READING);
    expect(autopilotNumberFields({ ...AUTOPILOT_LIMIT_CEILINGS }).find((f) => f.key === "follow_up_after_days")!.hint).toBe(FOLLOW_UP_HINT_NOT_READING);
    expect(FOLLOW_UP_HINT_NOT_READING).toBe("How many days Autopilot waits before a follow-up. It asks for follow-ups on its own only while Read replies is on.");
    for (const s of [FOLLOW_UP_HINT_READING, FOLLOW_UP_HINT_NOT_READING, FOLLOW_UPS_OFF_LINE]) expect(s).not.toMatch(/[\u2013\u2014]/);
  });
  it("how it works: Read replies on says one follow-up after N days and has no note; off has the contract's note and no follow-up", () => {
    const on = howItWorksLines(true, 5).join(" ");
    expect(on).toContain("writes a first message and one follow-up after 5 days without a reply");
    expect(on).not.toContain(AUTOPILOT_FOLLOW_UPS_WAIT_NOTE);
    const off = howItWorksLines(false, 5).join(" ");
    expect(off).toContain("writes a first message, all inside the daily numbers you set");
    expect(off).not.toContain("one follow-up after");
    expect(off).toContain(AUTOPILOT_FOLLOW_UPS_WAIT_NOTE);
    expect(howItWorksLines(true, 5)).toHaveLength(5);
    expect(howItWorksLines(false, 5)).toHaveLength(6);
  });
});

describe("the settings form", () => {
  it("shows each number with the ceiling the view carries, never a number of its own", () => {
    const fields = autopilotNumberFields({ discovery_runs_per_day: 5, companies_per_day: 25 });
    expect(fields.map((f) => [f.key, f.min, f.max])).toEqual([
      ["discovery_runs_per_day", 0, 5],
      ["companies_per_day", 0, 25],
      ["follow_up_after_days", AUTOPILOT_FOLLOW_UP_DAYS.min, AUTOPILOT_FOLLOW_UP_DAYS.max],
    ]);
  });
  it("offers the two bands the contract allows, High first and recommended, with the contract's thresholds in the words", () => {
    expect(BAND_CHOICES.map((c) => c.value)).toEqual(["HIGH", "MEDIUM"]);
    expect(BAND_CHOICES[0].label).toBe("High (recommended)");
    expect(BAND_CHOICES[0].description).toContain(String(PERSONA_BAND_THRESHOLDS.HIGH.overall));
    expect(BAND_CHOICES[0].description).toContain(String(PERSONA_BAND_THRESHOLDS.HIGH.lowest));
    expect(BAND_CHOICES[1].description).toContain(String(PERSONA_BAND_THRESHOLDS.MEDIUM.overall));
  });
  it("starts from the saved settings and notices a change", () => {
    const s = settings();
    const form = formFromSettings(s);
    expect(form).toEqual({ min_band: "HIGH", discovery_runs_per_day: "1", companies_per_day: "3", follow_up_after_days: "5" });
    expect(formChanged(form, s)).toBe(false);
    expect(formChanged({ ...form, companies_per_day: "4" }, s)).toBe(true);
    expect(formChanged({ ...form, min_band: "MEDIUM" }, s)).toBe(true);
  });
  it("refuses a number above its ceiling with a sentence that names the ceiling, before anything is sent", () => {
    const form = { ...formFromSettings(settings()), discovery_runs_per_day: "6", companies_per_day: "26" };
    const check = checkAutopilotForm(form, ceilings, false, false);
    expect(check).toEqual({ ok: false, errors: { discovery_runs_per_day: "The most allowed is 5.", companies_per_day: "The most allowed is 25." } });
  });
  it("refuses a follow-up delay outside 2 to 30 days, a number that is not whole, and an empty box", () => {
    const base = formFromSettings(settings());
    expect(checkAutopilotForm({ ...base, follow_up_after_days: "1" }, ceilings, false, false)).toEqual({ ok: false, errors: { follow_up_after_days: "The least allowed is 2." } });
    expect(checkAutopilotForm({ ...base, follow_up_after_days: "31" }, ceilings, false, false)).toEqual({ ok: false, errors: { follow_up_after_days: "The most allowed is 30." } });
    expect(checkAutopilotForm({ ...base, companies_per_day: "2.5" }, ceilings, false, false)).toEqual({ ok: false, errors: { companies_per_day: "Use a whole number from 0 to 25." } });
    expect(checkAutopilotForm({ ...base, discovery_runs_per_day: "" }, ceilings, false, false)).toMatchObject({ ok: false });
  });
  it("builds the contract's request: a plain save keeps the switch where it is and carries no phrase", () => {
    const form = { ...formFromSettings(settings({ enabled: true })), companies_per_day: "5" };
    expect(checkAutopilotForm(form, ceilings, true, true, "START AUTOPILOT")).toEqual({ ok: true, input: { enabled: true, min_band: "HIGH", discovery_runs_per_day: 1, companies_per_day: 5, follow_up_after_days: 5 } });
  });
  it("carries the phrase only when the request switches Autopilot on", () => {
    const form = formFromSettings(settings());
    expect(checkAutopilotForm(form, ceilings, true, false, AUTOPILOT_CONFIRMATION_PHRASE)).toEqual({
      ok: true,
      input: { enabled: true, min_band: "HIGH", discovery_runs_per_day: 1, companies_per_day: 3, follow_up_after_days: 5, confirmation: AUTOPILOT_CONFIRMATION_PHRASE },
    });
    const noPhraseYet = checkAutopilotForm(form, ceilings, true, false);
    expect(noPhraseYet.ok && "confirmation" in noPhraseYet.input).toBe(false);
  });
  it("switching off sends the saved numbers, not numbers that are still being typed", () => {
    const saved = settings({ enabled: true, companies_per_day: 7 });
    expect(inputFromSaved(saved, false)).toEqual({ enabled: false, min_band: "HIGH", discovery_runs_per_day: 1, companies_per_day: 7, follow_up_after_days: 5 });
    expect(Object.keys(inputFromSaved(saved, false))).not.toContain("confirmation");
  });
  it("puts the server's own field errors on the boxes they belong to", () => {
    expect(serverFieldErrors({ companies_per_day: "Too big.", min_band: "Not allowed.", _: "x", unknown: "y" })).toEqual({ companies_per_day: "Too big.", min_band: "Not allowed." });
  });
});

describe("the held list", () => {
  it("every hold reason has its sentence in the contract's own words, and the screen adds none", () => {
    for (const reason of AUTOPILOT_HOLD_REASONS) expect(heldReasonWords([reason]), reason).toEqual([AUTOPILOT_HOLD_WORDS[reason]]);
    expect(heldReasonWords(["BAND_TOO_LOW", "CONTACT_NOT_ALLOWED"])).toEqual([AUTOPILOT_HOLD_WORDS.BAND_TOO_LOW, AUTOPILOT_HOLD_WORDS.CONTACT_NOT_ALLOWED]);
  });
  it("names a first message, a follow-up and (CR-018) an answer to a reply", () => {
    expect(HELD_KIND_LABEL).toEqual({ FIRST: "First message", FOLLOW_UP: "Follow-up", REPLY: "Answer to a reply" });
  });
  it("says the reader band and score when there is one, and that there is none yet when there is not", () => {
    expect(heldScoreWords(held({ band: "MEDIUM", overall: 66 }))).toBe("Reader score: Medium, 66 out of 100");
    expect(heldScoreWords(held({ band: "HIGH", overall: null }))).toBe("Reader score: High");
    expect(heldScoreWords(held({ band: null, overall: 61 }))).toBe("Reader score: 61 out of 100");
    expect(heldScoreWords(held({ band: null, overall: null }))).toBe("No reader score yet");
    expect(heldScoreWords(held({ band: "LOW", overall: 48 }))).toBe("Reader score: Low, 48 out of 100");
  });
  it("counts what is shown against the total, newest first", () => {
    expect(heldSummary(0, 0)).toBe("Nothing is held.");
    expect(heldSummary(1, 1)).toBe("1 held message, newest first");
    expect(heldSummary(12, 12)).toBe("12 held messages, newest first");
    expect(heldSummary(10, 12)).toBe("Showing 10 of 12 held messages, newest first");
    expect(HELD_PAGE_SIZE).toBeLessThanOrEqual(50);
  });
  it("adds a page to what is shown without showing a draft twice and keeps the server's order", () => {
    const a = held({ draft_id: "a" });
    const b = held({ draft_id: "b" });
    const c = held({ draft_id: "c" });
    expect(appendHeld([a, b], [b, c]).map((i) => i.draft_id)).toEqual(["a", "b", "c"]);
    expect(appendHeld([], [c, a]).map((i) => i.draft_id)).toEqual(["c", "a"]);
  });
});

describe("a draft that the system released", () => {
  it("is recognised only when the answer says the Autopilot gate approved it", () => {
    expect(releasedByAutopilot({ approved_via: "autopilot" })).toBe(true);
    const others: Parameters<typeof releasedByAutopilot>[0][] = [{ approved_via: "person" }, { approved_via: null }, {}, null, undefined];
    for (const other of others) expect(releasedByAutopilot(other), JSON.stringify(other)).toBe(false);
    // A spelling that is not in the contract (the cast says so) is no match either: only the exact word counts.
    expect(releasedByAutopilot({ approved_via: "AUTOPILOT" } as never)).toBe(false);
  });
  it("shows the contract's sentence for it and nothing for a person's approval", () => {
    expect(releasedNote({ approved_via: "autopilot" })).toBe(AUTOPILOT_RELEASED_NOTE);
    expect(releasedNote({ approved_via: "person" })).toBeNull();
    expect(releasedNote({})).toBeNull();
    expect(AUTOPILOT_BADGE_DESCRIPTION).toMatch(/not a person/);
  });
  it("says on the Autopilot page that the product's server sends nothing and the companion on the person's computer does", () => {
    expect(AUTOPILOT_SENDS_NOTHING_NOTE).toMatch(/server sends nothing/);
    expect(AUTOPILOT_SENDS_NOTHING_NOTE).toMatch(/companion on your own computer sends it/);
  });
});

describe("what the screens never do", () => {
  const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");
  /** The code of a file without its comments (the comments say what the code never does, in the very words that are banned in code). */
  const code = (rel: string) => read(rel).replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[\s;,{(])\/\/[^\n]*/gm, "$1");
  const files = [
    "./autopilot.ts",
    "./api-autopilot.ts",
    "../../components/autopilot/parts.tsx",
    "../../components/autopilot/useAutopilot.ts",
    "../../components/autopilot/PhraseDialog.tsx",
    "../../components/autopilot/SettingsCard.tsx",
    "../../components/autopilot/StatusCards.tsx",
    "../../components/autopilot/HeldCard.tsx",
    "../../components/autopilot/AutopilotView.tsx",
    "../../components/dashboard/AutopilotCard.tsx",
  ];
  it("no Autopilot file imports server code, writes innerHTML, opens a window or touches storage", () => {
    for (const file of files) {
      const src = read(file);
      expect(src, file).not.toMatch(/from "@\/lib\/server\//);
      expect(src, file).not.toMatch(/from "@\/lib\/domain\//);
      expect(src, file).not.toMatch(/dangerouslySetInnerHTML|innerHTML|window\.open|document\.cookie|localStorage|sessionStorage/);
    }
  });
  it("no Autopilot file calls the tick route (it is for the scheduler with a secret) or names an approve-many or bulk action", () => {
    for (const file of files) {
      const src = code(file);
      expect(src, file).not.toMatch(/autopilot\/tick|AUTOPILOT_TICK/);
      expect(src, file).not.toMatch(/\b(approveAll|approveMany|approveDrafts|approveSelected|bulkApprove|batchApprove|autoApprove|selectAll|toggleAll)\b/);
    }
  });
  it("the held list is a list of links: no checkbox, no select-all and no bulk wording in it", () => {
    const src = code("../../components/autopilot/HeldCard.tsx");
    expect(src).not.toMatch(/type="checkbox"|role="checkbox"|<select|select all|approve all|release all|bulk|batch|\bmass\b/i);
  });
  it("the Autopilot client has no function for the tick, and names no host", () => {
    const src = read("./api-autopilot.ts");
    expect(src).not.toMatch(/tick\s*:/);
    expect(src).not.toMatch(/https?:\/\//);
  });
});

describe("contrast of the colours these screens use (WCAG AA, 4.5:1 for text)", () => {
  const palette = parsePalette(readFileSync(fileURLToPath(new URL("../../app/globals.css", import.meta.url)), "utf8"));
  const pairs: [string, string, string][] = [
    ["success", "success-soft", "the Running badge"],
    ["warning", "warning-soft", "the Paused and Blocked badges"],
    ["ink-muted", "surface-sunken", "the Off badge, and the How it works card"],
    ["info", "info-soft", "the Autopilot badge on a draft, and the released note"],
    ["danger", "surface", "the phrase hint and the error under a box"],
    ["danger", "danger-soft", "the Not switched on banner in the dialog"],
    ["ink", "surface-sunken", "the How it works card"],
    ["warning", "surface", "the held figure on Home"],
    ["ink-muted", "surface", "notes under the boxes and the held rows"],
    ["ink", "surface", "the reasons of a held message"],
    ["link", "surface", "Open the draft and the company links"],
    ["on-brand", "brand", "Save settings and Resume"],
  ];
  for (const [fg, bg, use] of pairs) {
    it(`${fg} on ${bg}: ${use}`, () => {
      expect(contrastRatio(palette[fg], palette[bg])).toBeGreaterThanOrEqual(TEXT_MIN);
    });
  }
});
