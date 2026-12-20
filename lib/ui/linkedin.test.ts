/**
 * The pure rules of the LinkedIn companion screens (CR-016 phase E2): who sees what, the words of every state and code, the settings form, the pairing code, the Home figures and
 * the approval card. No browser needed. Owner: WS-FE.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  CONNECTION_STATE_LABEL,
  ConnectionState,
  LINKEDIN_COMPANY_BLOCKED_MESSAGE,
  LINKEDIN_CONNECTION_BUSY_MESSAGE,
  LINKEDIN_DISABLED_MESSAGE,
  LINKEDIN_KILLED_MESSAGE,
  LINKEDIN_LIMIT_CEILINGS,
  LINKEDIN_NOT_CONNECTED_MESSAGE,
  LINKEDIN_PAUSED_MESSAGE,
  LINKEDIN_REREQUEST_BLOCKED_MESSAGE,
  LINKEDIN_SETTINGS_DEFAULTS,
  LINKEDIN_TIMEZONE_MESSAGE,
  NEEDS_PERSON_CODES,
  PERSON_CONNECTION_TARGETS,
  type ContactView,
  type LinkedinHomeNumbers,
  type LinkedinSettingsView,
  type TaskView,
} from "@/lib/contracts/linkedin";
import { LINKEDIN_DELIVERY_UNKNOWN_MESSAGE } from "@/lib/domain/linkedin-codes";
import { contrastRatio, parsePalette, TEXT_MIN } from "./contrast";
import {
  acceptanceRate,
  acceptanceText,
  activeTaskOf,
  canCancelTask,
  checkNumber,
  checkSettingsForm,
  companionStatus,
  companyBlockReason,
  CONNECTION_INFO,
  connectGate,
  correctionChoices,
  DONE_WORDS,
  FAILURE_WORDS,
  formChanged,
  formFromSettings,
  hidePairing,
  homeBadge,
  homeFigures,
  isActiveTask,
  isSafeLink,
  LIMIT_FIELDS,
  linkedinCompanyHref,
  linkedinContactsHref,
  linkedinDraftHref,
  linkedinQueueHref,
  linkText,
  messagePlan,
  nextAllowedWords,
  noPairing,
  NEEDS_PERSON_WORDS,
  pairCommand,
  pairingAddress,
  PAIRING_ADDRESS_PLACEHOLDER,
  PAIRING_README_NOTE,
  PAIRING_REHEARSE_STEP,
  PAIRING_RUN_NEXT_STEP,
  REHEARSE_COMMAND,
  RUN_COMMAND,
  pairingExpiryWords,
  PAIRING_STEPS,
  parseQueueFilter,
  PAUSE_REASON_WORDS,
  queueBlockReason,
  queuedByWords,
  sendCardModel,
  sendPlanWords,
  sendTaskWords,
  serverFieldErrors,
  showPairing,
  taskLine,
  taskOfDraft,
  taskReason,
  TASK_STATE_INFO,
  usageRows,
  WAIT_FIELDS,
} from "./linkedin";

const NOW = new Date("2026-12-16T12:00:00.000Z");
const DAY = 86_400_000;
const ago = (ms: number) => new Date(NOW.getTime() - ms).toISOString();
const uuid = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;

const settings = (over: Partial<LinkedinSettingsView> = {}): LinkedinSettingsView => ({
  ...LINKEDIN_SETTINGS_DEFAULTS,
  limits: { ...LINKEDIN_SETTINGS_DEFAULTS.limits },
  enabled: true,
  paused: false,
  pause_reason: null,
  paused_at: null,
  kill_switch: false,
  ceilings: { ...LINKEDIN_LIMIT_CEILINGS, min_gap_floor: 2 },
  devices: 1,
  updated_at: null,
  ...over,
});

const contact = (over: Partial<ContactView> = {}): ContactView => ({
  id: uuid(1),
  company_id: uuid(100),
  name: "Maya Okafor",
  profile_url: "https://example.invalid/profile/maya",
  connection_state: "NOT_CONNECTED",
  connection_changed_at: null,
  connection_checked_at: null,
  last_request_at: null,
  added_by: "u_1",
  created_at: ago(DAY),
  ...over,
});

const task = (over: Partial<TaskView> = {}): TaskView => ({
  id: uuid(50),
  kind: "MESSAGE",
  state: "QUEUED",
  company_id: uuid(100),
  company_name: "Brightfield Packaging",
  contact_id: uuid(1),
  contact_name: "Maya Okafor",
  draft_id: uuid(7),
  draft_version: 1,
  queued_by: "u_1",
  queued_at: ago(60_000),
  run_after: null,
  claimed_at: null,
  finished_at: null,
  attempts: 0,
  result_code: null,
  needs_person_code: null,
  outreach_id: null,
  ...over,
});

describe("the state of the companion as a whole (the server's order: off, kill switch, paused)", () => {
  it("is Off by default, and Off wins over everything else", () => {
    expect(companionStatus(settings({ enabled: false }))).toMatchObject({ key: "OFF", label: "Off", text: LINKEDIN_DISABLED_MESSAGE });
    expect(companionStatus(settings({ enabled: false, kill_switch: true, paused: true }))).toMatchObject({ key: "OFF" });
  });
  it("the kill switch wins over a pause, and uses the contract's own sentence", () => {
    expect(companionStatus(settings({ kill_switch: true, paused: true, pause_reason: "MANUAL" }))).toMatchObject({ key: "STOPPED", label: "Stopped", tone: "danger", text: LINKEDIN_KILLED_MESSAGE });
  });
  it("a pause says why: by an Admin, for a person, or after three failures", () => {
    for (const reason of ["MANUAL", "NEEDS_PERSON", "REPEATED_FAILURES"] as const) {
      const s = companionStatus(settings({ paused: true, pause_reason: reason }));
      expect(s.key).toBe("PAUSED");
      expect(s.text).toBe(`${LINKEDIN_PAUSED_MESSAGE} ${PAUSE_REASON_WORDS[reason]}`);
    }
    expect(companionStatus(settings({ paused: true })).text).toBe(LINKEDIN_PAUSED_MESSAGE);
  });
  it("is On otherwise", () => {
    expect(companionStatus(settings())).toMatchObject({ key: "ON", label: "On", tone: "success" });
  });
  it("what blocks a queue button: the three fixed sentences in order, or nothing", () => {
    expect(queueBlockReason(null)).toBeNull();
    expect(queueBlockReason(settings({ enabled: false, kill_switch: true, paused: true }))).toBe(LINKEDIN_DISABLED_MESSAGE);
    expect(queueBlockReason(settings({ kill_switch: true, paused: true }))).toBe(LINKEDIN_KILLED_MESSAGE);
    expect(queueBlockReason(settings({ paused: true }))).toBe(LINKEDIN_PAUSED_MESSAGE);
    expect(queueBlockReason(settings())).toBeNull();
  });
  it("a company that is on hold, suppressed, an existing client or a duplicate blocks it with the contract's sentence", () => {
    for (const status of ["ON_HOLD", "SUPPRESSED", "BLOCKED_EXISTING_CLIENT", "DUPLICATE"]) expect(companyBlockReason(status)).toBe(LINKEDIN_COMPANY_BLOCKED_MESSAGE);
    for (const status of ["RESEARCHED", "NEW", "QUEUED", null, undefined]) expect(companyBlockReason(status)).toBeNull();
  });
});

describe("connection states in words (K1)", () => {
  it("every state has a label from the contract, a tone and a sentence of what it means", () => {
    for (const state of ConnectionState.options) {
      expect(CONNECTION_INFO[state].label).toBe(CONNECTION_STATE_LABEL[state]);
      expect(CONNECTION_INFO[state].description.length).toBeGreaterThan(20);
    }
  });
  it("a person may correct only to Connected or Not connected, never to the state it already has", () => {
    expect(PERSON_CONNECTION_TARGETS).toEqual(["CONNECTED", "NOT_CONNECTED"]);
    expect(correctionChoices("NOT_CONNECTED").map((c) => c.value)).toEqual(["", "CONNECTED"]);
    expect(correctionChoices("CONNECTED").map((c) => c.value)).toEqual(["", "NOT_CONNECTED"]);
    expect(correctionChoices("REQUEST_PENDING").map((c) => c.value)).toEqual(["", "CONNECTED", "NOT_CONNECTED"]);
  });
  it("Send connection request: ready from Not connected, never while queued, pending or connected", () => {
    expect(connectGate(contact({ connection_state: "NOT_CONNECTED" }), NOW)).toEqual({ kind: "ready" });
    for (const state of ["REQUEST_QUEUED", "REQUEST_PENDING", "CONNECTED"] as const) expect(connectGate(contact({ connection_state: state }), NOW)).toEqual({ kind: "none" });
  });
  it("after Not accepted or Unknown it waits 90 days from the last request (K4), with the contract's sentence", () => {
    for (const state of ["NOT_ACCEPTED", "UNKNOWN"] as const) {
      expect(connectGate(contact({ connection_state: state, last_request_at: ago(30 * DAY) }), NOW)).toEqual({ kind: "blocked", reason: LINKEDIN_REREQUEST_BLOCKED_MESSAGE });
      expect(connectGate(contact({ connection_state: state, last_request_at: ago(89 * DAY) }), NOW).kind).toBe("blocked");
      expect(connectGate(contact({ connection_state: state, last_request_at: ago(90 * DAY) }), NOW)).toEqual({ kind: "ready" });
      expect(connectGate(contact({ connection_state: state, last_request_at: null }), NOW)).toEqual({ kind: "ready" });
    }
  });
  it("a message for a contact who has not accepted waits; one for a stranger is refused", () => {
    expect(messagePlan("CONNECTED")).toBe("now");
    expect(messagePlan("REQUEST_QUEUED")).toBe("waits");
    expect(messagePlan("REQUEST_PENDING")).toBe("waits");
    for (const state of ["NOT_CONNECTED", "NOT_ACCEPTED", "UNKNOWN"] as const) expect(messagePlan(state)).toBe("refused");
  });
  it("the busy sentence of the contract is the one the screen shows for a queued request", () => {
    expect(LINKEDIN_CONNECTION_BUSY_MESSAGE).toMatch(/waiting for the companion/);
  });
});

describe("the profile link is a plain link that opens in the person's own browser", () => {
  it("only https becomes a link; everything else stays text", () => {
    expect(isSafeLink("https://example.invalid/profile/maya")).toBe(true);
    for (const bad of ["javascript:alert(1)", "http://example.invalid/x", "data:text/html,x", "//example.invalid/x", "https://exa mple.invalid", "ftp://example.invalid/x", ""]) expect(isSafeLink(bad)).toBe(false);
    expect(linkText("https://example.invalid/profile/maya")).toBe("example.invalid/profile/maya");
  });
});

describe("tasks in words", () => {
  it("every state has a label, a tone and a sentence", () => {
    for (const [state, info] of Object.entries(TASK_STATE_INFO)) {
      expect(info.label.length, state).toBeGreaterThan(3);
      expect(info.description.length, state).toBeGreaterThan(20);
    }
    expect(TASK_STATE_INFO.NEEDS_PERSON.label).toBe("A person is needed");
    expect(TASK_STATE_INFO.WAITING_FOR_CONNECTION.label).toBe("Waiting for them to accept");
  });
  it("only a queued or waiting task can be cancelled; a claimed one is still active but cannot be", () => {
    expect(canCancelTask({ state: "QUEUED" })).toBe(true);
    expect(canCancelTask({ state: "WAITING_FOR_CONNECTION" })).toBe(true);
    for (const state of ["CLAIMED", "COMPLETED", "FAILED", "CANCELLED", "NEEDS_PERSON"] as const) expect(canCancelTask({ state })).toBe(false);
    expect(isActiveTask({ state: "CLAIMED" })).toBe(true);
    expect(isActiveTask({ state: "NEEDS_PERSON" })).toBe(false);
  });
  it("every one of the eight codes of a stop has words for the chip, the bell and the queue", () => {
    expect(Object.keys(NEEDS_PERSON_WORDS).sort()).toEqual([...NEEDS_PERSON_CODES].sort());
    for (const code of NEEDS_PERSON_CODES) {
      const w = NEEDS_PERSON_WORDS[code];
      expect(w.short.length).toBeGreaterThan(5);
      expect(w.bell.length).toBeGreaterThan(20);
      expect(w.long.length).toBeGreaterThan(40);
    }
  });
  it("a delivery that is not certain says so in plain words and tells the person to mark it by hand", () => {
    expect(NEEDS_PERSON_WORDS.DELIVERY_UNKNOWN.bell).toMatch(/^Delivery unknown: the message may or may not have gone out/);
    expect(NEEDS_PERSON_WORDS.DELIVERY_UNKNOWN.bell).toMatch(/mark the draft as sent by hand/);
    expect(NEEDS_PERSON_WORDS.DELIVERY_UNKNOWN.long).toMatch(/will not send it again/);
    expect(LINKEDIN_DELIVERY_UNKNOWN_MESSAGE.length).toBeGreaterThan(20);
  });
  it("the reason of a task that needs a person, was cancelled or failed is in plain words", () => {
    expect(taskReason(task({ state: "NEEDS_PERSON", needs_person_code: "LOGIN_NEEDED" }))).toEqual({ tone: "warning", text: NEEDS_PERSON_WORDS.LOGIN_NEEDED.long });
    expect(taskReason(task({ state: "NEEDS_PERSON", needs_person_code: null }))?.text).toMatch(/A person must look at LinkedIn first/);
    expect(taskReason(task({ state: "CANCELLED", result_code: "COMPANY_BLOCKED" }))?.text).toMatch(/./);
    expect(taskReason(task({ state: "CANCELLED", result_code: "SOMETHING_NEW" }))?.text).toBe("This task was cancelled and did not run.");
    expect(taskReason(task({ state: "FAILED", result_code: "TIMEOUT" }))?.text).toBe(FAILURE_WORDS.TIMEOUT);
    expect(taskReason(task({ state: "FAILED", result_code: null }))?.text).toBe("The task failed. Nothing was done on LinkedIn.");
    expect(taskReason(task({ state: "COMPLETED", result_code: "DELIVERED" }))?.text).toBe(DONE_WORDS.DELIVERED);
    expect(taskReason(task({ state: "COMPLETED", result_code: "NOT_A_CODE" }))).toBeNull();
    expect(taskReason(task({ state: "WAITING_FOR_CONNECTION" }))?.text).toBe(TASK_STATE_INFO.WAITING_FOR_CONNECTION.description);
    expect(taskReason(task({ state: "QUEUED" }))).toBeNull();
  });
  it("no sentence of a reason names a person or builds a link", () => {
    const all = [...Object.values(NEEDS_PERSON_WORDS).flatMap((w) => [w.short, w.bell, w.long]), ...Object.values(DONE_WORDS), ...Object.values(FAILURE_WORDS)].join(" ");
    expect(all).not.toMatch(/https?:|www\./i);
    expect(all).not.toMatch(/[—–]/); // no em or en dash in the new words
  });
  it("the newest unfinished task of a contact is the one shown next to it", () => {
    const tasks = [
      task({ id: uuid(60), contact_id: uuid(1), state: "COMPLETED", queued_at: ago(5 * DAY) }),
      task({ id: uuid(61), contact_id: uuid(1), kind: "CONNECT", state: "QUEUED", queued_at: ago(2 * DAY) }),
      task({ id: uuid(62), contact_id: uuid(1), state: "WAITING_FOR_CONNECTION", queued_at: ago(DAY) }),
      task({ id: uuid(63), contact_id: uuid(2), state: "QUEUED", queued_at: ago(1000) }),
    ];
    expect(activeTaskOf(uuid(1), tasks)?.id).toBe(uuid(62));
    expect(activeTaskOf(uuid(3), tasks)).toBeNull();
    expect(taskLine({ kind: "CONNECT", state: "QUEUED" })).toBe("Connection request: waiting for the companion");
    expect(taskLine({ kind: "MESSAGE", state: "WAITING_FOR_CONNECTION" })).toBe("Message: waiting for them to accept");
  });
  it("the newest message task of a draft, and nothing for a connection request", () => {
    const tasks = [task({ id: uuid(70), draft_id: uuid(7), queued_at: ago(DAY), state: "CANCELLED" }), task({ id: uuid(71), draft_id: uuid(7), queued_at: ago(1000), state: "QUEUED" }), task({ id: uuid(72), draft_id: null, kind: "CONNECT" })];
    expect(taskOfDraft(uuid(7), tasks)?.id).toBe(uuid(71));
    expect(taskOfDraft(uuid(8), tasks)).toBeNull();
  });
  it("the queue shows who queued it as 'you' or 'a teammate', never a name", () => {
    expect(queuedByWords("u_1", "u_1")).toBe("you");
    expect(queuedByWords("u_2", "u_1")).toBe("a teammate");
    expect(queuedByWords("u_1", null)).toBe("a teammate");
    expect(queuedByWords(null, "u_1")).toBe("Autopilot");
    expect(queuedByWords(null, null)).toBe("Autopilot");
    expect(queuedByWords(null, "u_1", "MESSAGE")).toBe("Autopilot");
    expect(queuedByWords(null, "u_1", "CONNECT")).toBe("Autopilot");
    expect(queuedByWords(null, "u_1", "CHECK_CONNECTION")).toBe("the system");
    expect(queuedByWords("u_1", "u_1", "CHECK_CONNECTION")).toBe("you");
  });
  it("the filters follow the contract's three values and fall back to all", () => {
    expect(parseQueueFilter("active")).toBe("active");
    expect(parseQueueFilter("finished")).toBe("finished");
    expect(parseQueueFilter("all")).toBe("all");
    for (const bad of [null, undefined, "", "queued", "ALL", "<script>"]) expect(parseQueueFilter(bad)).toBe("all");
  });
  it("the pages and anchors", () => {
    expect(linkedinQueueHref()).toBe("/linkedin");
    expect(linkedinQueueHref("finished")).toBe("/linkedin?state=finished");
    expect(linkedinContactsHref("co 1")).toBe("/companies/co%201#linkedin-contacts");
    expect(linkedinCompanyHref("co_1")).toBe("/companies/co_1");
    expect(linkedinDraftHref("d/1")).toBe("/approvals/d%2F1");
  });
});

describe("the Home figures", () => {
  const numbers = (over: Partial<LinkedinHomeNumbers> = {}): LinkedinHomeNumbers => ({ enabled: true, paused: false, kill_switch: false, requested_companies: 7, connected_companies: 2, waiting_tasks: 3, needs_person_tasks: 0, delivered_today: 1, ...over });
  it("the acceptance rate is connected over requested, one decimal at most, and n/a when nothing was requested", () => {
    expect(acceptanceRate({ requested_companies: 7, connected_companies: 2 })).toBe(28.6);
    expect(acceptanceRate({ requested_companies: 4, connected_companies: 4 })).toBe(100);
    expect(acceptanceRate({ requested_companies: 5, connected_companies: 0 })).toBe(0);
    expect(acceptanceRate({ requested_companies: 0, connected_companies: 0 })).toBeNull();
    expect(acceptanceText(null)).toBe("n/a");
    expect(acceptanceText(28.6)).toBe("28.6%");
    expect(acceptanceText(0)).toBe("0%");
  });
  it("the badge is Off, Paused or On; Off wins over a pause", () => {
    expect(homeBadge(numbers({ enabled: false, paused: true }))).toEqual({ label: "Off", tone: "neutral" });
    expect(homeBadge(numbers({ kill_switch: true }))).toEqual({ label: "Stopped", tone: "danger" });
    expect(homeBadge(numbers({ kill_switch: true, paused: true }))).toEqual({ label: "Stopped", tone: "danger" });
    expect(homeBadge(numbers({ paused: true }))).toEqual({ label: "Paused", tone: "warning" });
    expect(homeBadge(numbers())).toEqual({ label: "On", tone: "success" });
  });
  it("six figures in reading order, with n/a and its reason when nothing was requested, and attention only when a person is needed", () => {
    expect(homeFigures(numbers()).map((f) => [f.key, f.value])).toEqual([
      ["requested", "7"],
      ["connected", "2"],
      ["rate", "28.6%"],
      ["waiting", "3"],
      ["needs_person", "0"],
      ["delivered", "1"],
    ]);
    const none = homeFigures(numbers({ requested_companies: 0, connected_companies: 0 }));
    expect(none.find((f) => f.key === "rate")).toMatchObject({ value: "n/a", note: "no request has gone out yet" });
    expect(none.some((f) => f.attention)).toBe(false);
    expect(homeFigures(numbers({ needs_person_tasks: 2 })).find((f) => f.key === "needs_person")).toMatchObject({ value: "2", attention: true });
  });
});

describe("the settings form", () => {
  const form = () => formFromSettings(settings());
  it("starts from the saved settings and says when something changed", () => {
    expect(form().numbers.message_daily).toBe(String(LINKEDIN_SETTINGS_DEFAULTS.limits.message_daily));
    expect(formChanged(form(), settings())).toBe(false);
    expect(formChanged({ ...form(), weekdays_only: !form().weekdays_only }, settings())).toBe(true);
    expect(formChanged({ ...form(), numbers: { ...form().numbers, message_daily: "1" } }, settings())).toBe(true);
  });
  it("every limit shows its ceiling, and the ceilings are the contract's", () => {
    for (const f of LIMIT_FIELDS) {
      if (f.key !== "min_gap_minutes") expect(f.max, f.key).toBe(LINKEDIN_LIMIT_CEILINGS[f.key]);
    }
    expect(LIMIT_FIELDS.find((f) => f.key === "min_gap_minutes")).toMatchObject({ min: 2, max: LINKEDIN_LIMIT_CEILINGS.min_gap_minutes });
    expect(LIMIT_FIELDS).toHaveLength(10); // the seven of CR-016 and the three of CR-018: people searches per day and per hour, reply reads per day
    expect(WAIT_FIELDS.map((f) => [f.key, f.min, f.max])).toEqual([
      ["request_expiry_days", 7, 60],
      ["message_wait_days_after_accept", 0, 14],
    ]);
  });
  it("a number box says what is allowed, in plain words", () => {
    expect(checkNumber("10", 0, 40)).toBeNull();
    expect(checkNumber(" 0 ", 0, 40)).toBeNull();
    expect(checkNumber("41", 0, 40)).toBe("The most allowed is 40.");
    expect(checkNumber("1", 2, 60)).toBe("The least allowed is 2.");
    for (const bad of ["", "abc", "-1", "1.5", "1e2", "12345"]) expect(checkNumber(bad, 0, 40)).toBe("Use a whole number from 0 to 40.");
  });
  it("a limit above its ceiling is refused before anything is sent, on the right box", () => {
    const f = form();
    const r = checkSettingsForm({ ...f, numbers: { ...f.numbers, message_daily: String(LINKEDIN_LIMIT_CEILINGS.message_daily + 1), connect_hourly: "6" } });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.errors.message_daily).toBe(`The most allowed is ${LINKEDIN_LIMIT_CEILINGS.message_daily}.`);
      expect(r.errors.connect_hourly).toBe(`The most allowed is ${LINKEDIN_LIMIT_CEILINGS.connect_hourly}.`);
    }
  });
  it("a window that ends before it starts and a time zone nobody knows use the contract's own sentences, even while a number box is also wrong", () => {
    const f = form();
    const r = checkSettingsForm({ ...f, window_start: "18:00", window_end: "08:00", timezone: "Mars/Olympus", numbers: { ...f.numbers, check_daily: "999" } });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.errors.timezone).toBe(LINKEDIN_TIMEZONE_MESSAGE);
      expect(r.errors.window_end).toMatch(/after/i);
      expect(r.errors.check_daily).toBe(`The most allowed is ${LINKEDIN_LIMIT_CEILINGS.check_daily}.`);
    }
  });
  it("a good form becomes the contract's input, with whole numbers", () => {
    const f = form();
    const r = checkSettingsForm({ ...f, enabled: true, timezone: " Europe/London ", numbers: { ...f.numbers, message_daily: "12", message_wait_days_after_accept: "2" } });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.input.enabled).toBe(true);
      expect(r.input.timezone).toBe("Europe/London");
      expect(r.input.limits.message_daily).toBe(12);
      expect(r.input.message_wait_days_after_accept).toBe(2);
    }
  });
  it("the server's own refusal lands on the box it names, by the last part of the path", () => {
    expect(serverFieldErrors({ "limits.message_daily": "Too big", timezone: "Nope", _: "x" })).toEqual({ message_daily: "Too big", timezone: "Nope", _: "x" });
  });
});

describe("the pairing code is shown once", () => {
  const created = { code: "ABCDEFGH", expires_at: new Date(NOW.getTime() + 10 * 60_000).toISOString() };
  it("shows the command with the code and the dashboard address in it, as text", () => {
    expect(pairCommand("ABCDEFGH", "https://dashboard.example.com")).toBe("node companion/src/cli.mjs pair ABCDEFGH --api https://dashboard.example.com");
    const steps = PAIRING_STEPS("ABCDEFGH", 10, "https://dashboard.example.com").join(" ");
    expect(steps).toContain("node companion/src/cli.mjs pair ABCDEFGH --api https://dashboard.example.com");
    expect(steps).toMatch(/We will not show it again/);
  });
  it("the address is the origin the person has open: scheme, host and port, never a path, a query or the page's own text", () => {
    expect(pairingAddress("https://app.example.com")).toEqual({ api: "https://app.example.com", thisComputerOnly: false });
    expect(pairingAddress("https://app.example.com:8443")).toEqual({ api: "https://app.example.com:8443", thisComputerOnly: false });
    expect(pairingAddress("https://app.example.com/settings/linkedin?x=1#y")?.api).toBe("https://app.example.com");
    expect(pairCommand("ABCDEFGH", "https://app.example.com/settings?code=ZZZZZZZZ")).not.toContain("ZZZZZZZZ");
  });
  it("a test on this computer (http on localhost, 127.0.0.1 or [::1]) gets the extra flag the companion needs", () => {
    for (const origin of ["http://localhost:3201", "http://127.0.0.1:3000", "http://localhost", "http://[::1]:3000"]) {
      expect(pairingAddress(origin), origin).toMatchObject({ thisComputerOnly: true });
      const cmd = pairCommand("ABCDEFGH", origin);
      expect(cmd, origin).toBe(`node companion/src/cli.mjs pair ABCDEFGH --api ${new URL(origin).origin} --insecure-localhost`);
    }
    expect(pairCommand("ABCDEFGH", "https://app.example.com")).not.toContain("--insecure-localhost");
    expect(pairCommand("ABCDEFGH", "https://localhost:3201")).not.toContain("--insecure-localhost"); // https needs no flag
  });
  it("an address the companion would refuse gets a placeholder, never the refused address and never the flag", () => {
    for (const origin of ["http://192.168.1.20:3000", "http://app.example.com", "http://localhost.evil.example", "ftp://x", "not an address", "", null, undefined]) {
      expect(pairingAddress(origin), String(origin)).toBeNull();
      const cmd = pairCommand("ABCDEFGH", origin);
      expect(cmd).toBe(`node companion/src/cli.mjs pair ABCDEFGH --api ${PAIRING_ADDRESS_PLACEHOLDER}`);
      expect(cmd).not.toContain("--insecure-localhost");
    }
  });
  it("agrees with the companion's own address check (companion/src/api.mjs is read as text and run, never edited)", async () => {
    const { validateApiUrl } = (await import(/* @vite-ignore */ new URL("../../companion/src/api.mjs", import.meta.url).href)) as {
      validateApiUrl: (v: string, o?: { insecureLocalhost?: boolean }) => { ok: boolean };
    };
    for (const origin of ["https://app.example.com", "https://app.example.com:8443", "http://localhost:3201", "http://127.0.0.1:3000", "http://[::1]:3000", "http://192.168.1.20:3000", "http://app.example.com", "http://localhost.evil.example"]) {
      const address = pairingAddress(origin);
      const flagged = address?.thisComputerOnly === true;
      // what the person would type is accepted by the companion exactly when this screen offers a real address
      expect(validateApiUrl(address ? address.api : origin, { insecureLocalhost: flagged }).ok, origin).toBe(address !== null);
    }
    // without the flag the companion refuses plain http even on this computer: the command must carry it
    expect(validateApiUrl("http://localhost:3201").ok).toBe(false);
  });
  it("says what to do after pairing: from the main project folder, rehearse first, then run and keep the window open", () => {
    const steps = PAIRING_STEPS("ABCDEFGH", 10, "https://app.example.com");
    expect(steps[0]).toContain("main project folder");
    const text = steps.join("\n");
    expect(text.indexOf(REHEARSE_COMMAND)).toBeGreaterThan(text.indexOf("pair ABCDEFGH"));
    expect(text.indexOf(RUN_COMMAND)).toBeGreaterThan(text.indexOf(REHEARSE_COMMAND));
    expect(PAIRING_REHEARSE_STEP).toMatch(/After signing in/);
    expect(text.indexOf("cli.mjs account")).toBeGreaterThan(text.indexOf("pair ABCDEFGH"));
    expect(text.indexOf(REHEARSE_COMMAND)).toBeGreaterThan(text.indexOf("cli.mjs account"));
    expect(PAIRING_RUN_NEXT_STEP).toMatch(/keep that terminal window open/);
    expect(REHEARSE_COMMAND).toBe("node companion/src/cli.mjs rehearse");
    expect(PAIRING_README_NOTE).toContain("companion/README.md");
    expect(text).not.toMatch(/[\u2014\u2013]/);
  });
  it("is kept only while it is shown: hiding it drops the code", () => {
    const shown = showPairing(created);
    expect(shown.shown?.code).toBe("ABCDEFGH");
    const hidden = hidePairing();
    expect(hidden).toBe(noPairing);
    expect(JSON.stringify(hidden)).not.toContain("ABCDEFGH");
  });
  it("says how long it still works, and that it expired", () => {
    expect(pairingExpiryWords(created.expires_at, NOW)).toBe("This code works for 10 more minutes, and only once.");
    expect(pairingExpiryWords(new Date(NOW.getTime() + 30_000).toISOString(), NOW)).toBe("This code works for 1 more minute, and only once.");
    expect(pairingExpiryWords(new Date(NOW.getTime() - 1).toISOString(), NOW)).toBe("This code has expired. Create a new one.");
    expect(pairingExpiryWords("nonsense", NOW)).toBe("This code has expired. Create a new one.");
  });
});

describe("today's numbers", () => {
  const usage = { day: { connect: 3, message: 20, check: 6, search: 5, reply_check: 12 }, hour: { connect: 1, message: 1, search: 1 }, week: { connect: 9 }, limits: settings().limits };
  it("nine counters against their limits (six from CR-016 and three for the people search and reply reading), and which ones are full", () => {
    const rows = usageRows({ ...usage, limits: { ...usage.limits, message_daily: 20 } });
    expect(rows).toHaveLength(9);
    expect(rows[0]).toMatchObject({ label: "Messages today", text: "20 of 20", full: true });
    expect(rows[2]).toMatchObject({ label: "Connection requests today", used: 3, full: false });
    expect(usageRows({ ...usage, limits: { ...usage.limits, check_daily: 0 } }).find((r) => r.key === "check_day")?.full).toBe(false); // a limit of zero is "none allowed", not "full"
  });
  it("says when the next task may start", () => {
    const clock = (iso: string) => iso.slice(11, 16);
    expect(nextAllowedWords(null, NOW, clock)).toBe("The companion may start its next task now.");
    expect(nextAllowedWords(ago(1000), NOW, clock)).toBe("The companion may start its next task now.");
    expect(nextAllowedWords(new Date(NOW.getTime() + 12 * 60_000).toISOString(), NOW, clock)).toMatch(/^The next task can start at 12:12\./);
  });
});

describe("the card on an approved draft", () => {
  const base = { draftState: "APPROVED", warnings: [] as string[], settings: settings(), contactCount: 2, task: null as TaskView | null };
  it("offers the button, enabled, on an approved draft with contacts and the feature on", () => {
    expect(sendCardModel(base)).toEqual({ kind: "button", reason: null, addContact: false, again: null });
  });
  it("is hidden for a draft that is not approved and has no task", () => {
    for (const draftState of ["DRAFT_READY", "REJECTED", "EXPORTED", "REVOKED", "QUEUED"]) expect(sendCardModel({ ...base, draftState })).toEqual({ kind: "hidden" });
  });
  it("keeps the button on screen and says why it is off: switched off, stopped, paused, company blocked, no contact", () => {
    expect(sendCardModel({ ...base, settings: settings({ enabled: false }) })).toMatchObject({ kind: "button", reason: LINKEDIN_DISABLED_MESSAGE });
    expect(sendCardModel({ ...base, settings: settings({ kill_switch: true }) })).toMatchObject({ kind: "button", reason: LINKEDIN_KILLED_MESSAGE });
    expect(sendCardModel({ ...base, settings: settings({ paused: true }) })).toMatchObject({ kind: "button", reason: LINKEDIN_PAUSED_MESSAGE });
    expect(sendCardModel({ ...base, warnings: ["COMPANY_ON_HOLD"] })).toMatchObject({ kind: "button", reason: LINKEDIN_COMPANY_BLOCKED_MESSAGE });
    expect(sendCardModel({ ...base, contactCount: 0 })).toMatchObject({ kind: "button", addContact: true, reason: expect.stringMatching(/no saved LinkedIn contact/) });
  });
  it("the three fixed sentences come before the company, and the company before a missing contact", () => {
    expect(sendCardModel({ ...base, settings: settings({ paused: true, kill_switch: true, enabled: false }), warnings: ["COMPANY_ON_HOLD"], contactCount: 0 })).toMatchObject({ reason: LINKEDIN_DISABLED_MESSAGE });
    expect(sendCardModel({ ...base, warnings: ["COMPANY_ON_HOLD"], contactCount: 0 })).toMatchObject({ reason: LINKEDIN_COMPANY_BLOCKED_MESSAGE });
  });
  it("while the settings are not read yet nothing blocks (the server still decides at the click)", () => {
    expect(sendCardModel({ ...base, settings: null, contactCount: null })).toMatchObject({ kind: "button", reason: null });
  });
  it("shows the task, and no button, while it is queued, waiting, being worked on or delivered", () => {
    for (const state of ["QUEUED", "WAITING_FOR_CONNECTION", "CLAIMED", "COMPLETED"] as const) {
      const t = task({ state });
      expect(sendCardModel({ ...base, task: t })).toEqual({ kind: "task", task: t });
    }
    // a delivered draft is EXPORTED: the task still shows
    expect(sendCardModel({ ...base, draftState: "EXPORTED", task: task({ state: "COMPLETED" }) })).toMatchObject({ kind: "task" });
  });
  it("a stop with an uncertain delivery shows no button: queueing again could send it twice", () => {
    const t = task({ state: "NEEDS_PERSON", needs_person_code: "DELIVERY_UNKNOWN" });
    expect(sendCardModel({ ...base, task: t })).toEqual({ kind: "task", task: t });
  });
  it("another stop, a failure or a cancel shows the task result and offers the button again", () => {
    for (const t of [task({ state: "NEEDS_PERSON", needs_person_code: "LOGIN_NEEDED" }), task({ state: "FAILED", result_code: "TIMEOUT" }), task({ state: "CANCELLED", result_code: "CANCELLED_BY_PERSON" })]) {
      expect(sendCardModel({ ...base, task: t })).toMatchObject({ kind: "button", reason: null, again: t });
    }
  });
  it("what queueing does for each state of the contact, in words", () => {
    expect(sendPlanWords("CONNECTED", "Maya", 1)).toBe("Maya is connected to you, so the message is queued for the companion now.");
    expect(sendPlanWords("REQUEST_PENDING", "Tom", 2)).toBe("Tom has not accepted your connection request yet. The message waits for the acceptance, then goes out 2 days later. You can cancel it while it waits.");
    expect(sendPlanWords("REQUEST_QUEUED", "Tom", 1)).toMatch(/goes out 1 day later/);
    expect(sendPlanWords("REQUEST_QUEUED", "Tom", 0)).toMatch(/then goes out\. You can cancel/);
    expect(sendPlanWords("NOT_CONNECTED", "Daniel", 1)).toContain(LINKEDIN_NOT_CONNECTED_MESSAGE);
  });
  it("what a task of the draft says, by state", () => {
    expect(sendTaskWords(task({ state: "QUEUED" }), "Maya", 1)).toBe("Queued for the companion. It sends this message to Maya when it is the right time, within your limits.");
    expect(sendTaskWords(task({ state: "WAITING_FOR_CONNECTION" }), "Tom", 2)).toBe("Waiting for Tom to accept your connection request. The message goes out 2 days after that.");
    expect(sendTaskWords(task({ state: "WAITING_FOR_CONNECTION" }), "Tom", 0)).toBe("Waiting for Tom to accept your connection request. Then the message goes out.");
    expect(sendTaskWords(task({ state: "CLAIMED" }), "Maya", 1)).toBe("The companion is working on this message now.");
    expect(sendTaskWords(task({ state: "COMPLETED" }), "Maya", 1)).toBe("The companion delivered this message to Maya.");
    expect(sendTaskWords(task({ state: "NEEDS_PERSON", needs_person_code: "DELIVERY_UNKNOWN" }), "Maya", 1)).toBe(NEEDS_PERSON_WORDS.DELIVERY_UNKNOWN.long);
  });
});

describe("what the screens never do", () => {
  const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");
  it("no UI file imports the server side of the domain (it needs node:crypto) or a server module", () => {
    for (const file of ["./linkedin.ts", "./api-linkedin.ts", "../../components/linkedin/parts.tsx", "../../components/linkedin/SettingsForm.tsx", "../../components/linkedin/SettingsCards.tsx", "../../components/linkedin/DevicesCard.tsx", "../../components/linkedin/LinkedinContactsCard.tsx", "../../components/linkedin/LinkedinSendCard.tsx", "../../components/linkedin/LinkedinQueueView.tsx", "../../components/linkedin/LinkedinSettingsView.tsx", "../../components/dashboard/LinkedinCard.tsx"]) {
      const src = read(file);
      expect(src, file).not.toMatch(/from "@\/lib\/domain\/linkedin"/);
      expect(src, file).not.toMatch(/from "@\/lib\/server\//);
      expect(src, file).not.toMatch(/node:crypto/);
    }
  });
  it("no UI file builds an address out of a contact, writes innerHTML or opens a window by itself", () => {
    for (const file of ["../../components/linkedin/LinkedinContactsCard.tsx", "../../components/linkedin/LinkedinQueueView.tsx", "../../components/linkedin/parts.tsx", "../../components/linkedin/DevicesCard.tsx", "../../components/linkedin/LinkedinSendCard.tsx"]) {
      const src = read(file);
      expect(src, file).not.toMatch(/dangerouslySetInnerHTML|innerHTML|window\.open|document\.cookie/);
    }
  });
  it("the pairing code never goes into an address, storage or a log", () => {
    const src = read("../../components/linkedin/DevicesCard.tsx") + read("./linkedin.ts");
    expect(src).not.toMatch(/localStorage|sessionStorage|console\.(log|info|debug)|searchParams|router\.(push|replace)/);
  });
});

describe("contrast of the colours these screens use (WCAG AA, 4.5:1 for text)", () => {
  const palette = parsePalette(readFileSync(fileURLToPath(new URL("../../app/globals.css", import.meta.url)), "utf8"));
  const pairs: [string, string, string][] = [
    ["info", "info-soft", "info chips (Waiting for the companion, Pending)"],
    ["success", "success-soft", "success chips (Connected, Done, On)"],
    ["warning", "warning-soft", "warning chips (A person is needed, Paused)"],
    ["danger", "danger-soft", "danger chips and the kill-switch banner (Failed, Stopped)"],
    ["ink-muted", "surface-sunken", "neutral chips (Not connected, Cancelled, Off)"],
    ["ink", "info-soft", "the pairing code panel"],
    ["danger", "surface", "error sentences under a box"],
    ["danger", "surface-sunken", "error sentences in the Add a contact form"],
    ["success", "surface-sunken", "the saved sentence in the Add a contact form"],
    ["warning", "surface", "the Needs a person figure on Home"],
    ["ink-muted", "surface", "notes under the boxes"],
    ["link", "surface", "links in the queue and contacts"],
  ];
  for (const [fg, bg, use] of pairs) {
    it(`${fg} on ${bg}: ${use}`, () => {
      expect(contrastRatio(palette[fg], palette[bg])).toBeGreaterThanOrEqual(TEXT_MIN);
    });
  }
});
