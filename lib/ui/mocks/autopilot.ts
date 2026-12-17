/**
 * Mock Autopilot routes (CR-018 phase F1), following lib/contracts/autopilot.ts and project-docs/cr018-kickoff.md:
 *   GET  /api/autopilot/settings     PUT  /api/autopilot/settings     POST /api/autopilot/control
 *   GET  /api/autopilot/status       GET  /api/autopilot/held         GET  /api/autopilot/summary
 * The tick route (`/api/autopilot/tick`) is for the scheduler with a shared secret, not for a person: the mock does not have it.
 *
 * The real rules live in lib/server (WS-BE). This mock imitates their SHAPE so every screen can be seen without the server: every role reads the settings, the status and the summary;
 * only an Admin writes the settings and uses the control; the held list is for a Reviewer or Admin (a Researcher gets 403, because it names companies). Turning Autopilot ON (off to on)
 * needs the typed phrase, otherwise 409. A number above its ceiling, a band that is not allowed or a follow-up delay outside 2 to 30 days is a 400 with the contract's field errors.
 * Resume is refused (409) while Autopilot is off. The state is worked out as the server does: OFF, then PAUSED, then BLOCKED (the LinkedIn companion cannot send now: its own switch
 * is off, the kill switch is on, it is paused, or no computer is paired), otherwise RUNNING.
 *
 * The mock never runs the loop, never releases a message and never talks to LinkedIn: the numbers and the held list only change when a sample set puts them there.
 *
 * Sample sets: `?mock-seed=autopilot`, `autopilot-off`, `autopilot-paused`, `autopilot-blocked`, `autopilot-empty`, and (CR-018 F2 to F4) `autopilot-people`, `autopilot-reading` (see mocks/autopilot-seed.ts).
 */
import { http, HttpResponse } from "msw";
import {
  AUTOPILOT_CONFIRMATION_PHRASE,
  AUTOPILOT_DEFAULTS,
  AUTOPILOT_LIMIT_CEILINGS,
  AutopilotControlInput,
  AutopilotHeldQuery,
  AutopilotSettingsInput,
  AutopilotSummaryQuery,
  type AutopilotBlockedBy,
  type AutopilotDayNumbers,
  type AutopilotDaySummary,
  type AutopilotHeldList,
  type AutopilotSettingsView,
  type AutopilotState,
  type AutopilotStatus,
} from "@/lib/contracts/autopilot";
import { BOOKING_LINK_MESSAGE, normalizeBookingLink } from "@/lib/contracts/meetings";
import type { ApiErrorCode } from "@/lib/contracts/org";
import type { Role } from "@/lib/contracts/status";
import { localToday, viewerTimeZone } from "../date-range";
import { linkedinState } from "./linkedin";
import { saveMockDb, type MockAutopilot, type MockDb } from "./state";

function fail(status: number, code: ApiErrorCode, message: string, fields?: Record<string, string>) {
  return HttpResponse.json({ error: { code, message, ...(fields ? { fields } : {}) } }, { status });
}

/** The server refuses to switch Autopilot on without the typed phrase (409). */
export const AUTOPILOT_CONFIRMATION_MESSAGE = `Type ${AUTOPILOT_CONFIRMATION_PHRASE} to switch Autopilot on. Nothing was changed.`;
/** Resume while Autopilot is off (409). */
export const AUTOPILOT_RESUME_OFF_MESSAGE = "Autopilot is off. Switch it on before you resume it.";

/** The sentences the server answers (400, on the field) when answering is switched on without reading or without a link (the same words as lib/server/autopilot-settings-service.ts). */
export const ANSWER_NEEDS_READ_MESSAGE = "Turn on reading replies first. Autopilot can only answer what it has read.";
export const ANSWER_NEEDS_LINK_MESSAGE = "Add your booking link first. Autopilot shares it in its answers.";

export const zeroNumbers = (): AutopilotDayNumbers => ({ discovery_runs: 0, companies_started: 0, drafts_written: 0, released: 0, held: 0, queued: 0, follow_ups_requested: 0 });

export const emptyAutopilot = (): MockAutopilot => ({
  settings: { enabled: AUTOPILOT_DEFAULTS.enabled, min_band: AUTOPILOT_DEFAULTS.min_band, discovery_runs_per_day: AUTOPILOT_DEFAULTS.discovery_runs_per_day, companies_per_day: AUTOPILOT_DEFAULTS.companies_per_day, follow_up_after_days: AUTOPILOT_DEFAULTS.follow_up_after_days, find_contacts: false, read_replies: false, answer_replies: false, booking_link: null },
  paused: false,
  pause_reason: null,
  paused_at: null,
  updated_at: null,
  today: zeroNumbers(),
  days: {},
  waiting_for_contact: 0,
  last_tick_at: null,
  held: [],
});

/** The Autopilot state of the mock organization (stored state written before phase F1 has none: Autopilot is off). */
export const autopilotState = (db: MockDb): MockAutopilot => (db.autopilot ??= emptyAutopilot());

export function settingsView(db: MockDb): AutopilotSettingsView {
  const s = autopilotState(db);
  return {
    ...s.settings,
    // CR-018 F2 to F4: stored state written before F2 has no switches and no link: everything off.
    find_contacts: s.settings.find_contacts ?? false,
    read_replies: s.settings.read_replies ?? false,
    answer_replies: s.settings.answer_replies ?? false,
    booking_link: s.settings.booking_link ?? null,
    paused: s.paused,
    pause_reason: s.pause_reason,
    paused_at: s.paused_at,
    updated_at: s.updated_at,
    ceilings: { ...AUTOPILOT_LIMIT_CEILINGS },
  };
}

/** Why the LinkedIn companion cannot send now, in the contract's codes (every one that applies, in a fixed order). */
export function blockedBy(db: MockDb): AutopilotBlockedBy[] {
  const l = linkedinState(db);
  const out: AutopilotBlockedBy[] = [];
  if (!l.settings.enabled) out.push("LINKEDIN_OFF");
  if (l.kill_switch) out.push("LINKEDIN_KILL_SWITCH");
  if (l.paused) out.push("LINKEDIN_PAUSED");
  if (l.devices.filter((d) => d.revoked_at === null).length === 0) out.push("NO_DEVICE");
  return out;
}

export function statusView(db: MockDb): AutopilotStatus {
  const s = autopilotState(db);
  const blocked = blockedBy(db);
  const state: AutopilotState = !s.settings.enabled ? "OFF" : s.paused ? "PAUSED" : blocked.length > 0 ? "BLOCKED" : "RUNNING";
  return {
    state,
    blocked_by: blocked,
    today: { ...s.today },
    held_total: s.held.length,
    waiting_for_contact: s.waiting_for_contact,
    // CR-018 F3/F4, numbers only (the server's rule): replies waiting for a person, and the companies with a meeting recorded (outreach outcome MEETING) in all time.
    replies_waiting: (db.replies ?? []).filter((r) => r.state === "HANDED_OVER").length,
    meetings_total: new Set((db.outreach ?? []).filter((r) => r.outcome === "MEETING").map((r) => r.company_id)).size,
    last_tick_at: s.last_tick_at,
  };
}

type Who = "any" | "reviewer" | "admin";

export function autopilotHandlers(db: MockDb) {
  const deny = (who: Who) => {
    if (!db.signedIn) return fail(401, "UNAUTHENTICATED", "Your session has ended. Please sign in again.");
    if (!db.hasOrg) return fail(404, "ORG_NOT_FOUND", "You do not have an organization yet.");
    const allowed: Role[] = who === "any" ? ["admin", "reviewer", "researcher"] : who === "reviewer" ? ["admin", "reviewer"] : ["admin"];
    if (!db.roles.some((r) => allowed.includes(r))) return fail(403, "FORBIDDEN", "Your role does not allow this action.");
    return null;
  };
  const invalid = (issues: ReadonlyArray<{ path: ReadonlyArray<PropertyKey>; message: string }>) => {
    const fields: Record<string, string> = {};
    for (const i of issues) fields[i.path.length ? i.path.join(".") : "_"] ??= i.message;
    return fail(400, "VALIDATION_FAILED", "Some fields are missing or invalid.", fields);
  };

  return [
    // ---- settings and control ----
    http.get("*/api/autopilot/settings", () => deny("any") ?? HttpResponse.json(settingsView(db))),
    http.put("*/api/autopilot/settings", async ({ request }) => {
      const denied = deny("admin");
      if (denied) return denied;
      const parsed = AutopilotSettingsInput.safeParse(await request.json().catch(() => ({})));
      if (!parsed.success) return invalid(parsed.error.issues);
      const s = autopilotState(db);
      const { enabled, min_band, discovery_runs_per_day, companies_per_day, follow_up_after_days } = parsed.data; // the phrase is checked, never stored
      // CR-018 F2 to F4 (the rules of lib/server/autopilot-settings-service.ts): a value left out keeps the saved one; a booking link is refused with the contract's sentence when it is not a safe https
      // link; answering needs reading and a link (a 400 on the field); switching reading off switches answering off with it.
      const before = autopilotState(db).settings;
      const problems: Record<string, string> = {};
      let link: string | null = before.booking_link ?? null;
      if (parsed.data.booking_link === null) link = null;
      else if (parsed.data.booking_link !== undefined) {
        link = normalizeBookingLink(parsed.data.booking_link);
        if (link === null) problems.booking_link = BOOKING_LINK_MESSAGE;
      }
      const find = parsed.data.find_contacts ?? before.find_contacts ?? false;
      const read = parsed.data.read_replies ?? before.read_replies ?? false;
      let answer = parsed.data.answer_replies ?? before.answer_replies ?? false;
      if (!read) {
        if (parsed.data.answer_replies === true) problems.answer_replies = ANSWER_NEEDS_READ_MESSAGE;
        answer = false;
      } else if (answer && link === null && problems.booking_link === undefined) {
        problems.answer_replies = ANSWER_NEEDS_LINK_MESSAGE;
      }
      if (Object.keys(problems).length > 0) return fail(400, "VALIDATION_FAILED", "Some fields are missing or invalid.", problems);
      // Only off to on needs the phrase, and it must be exactly the contract's. The server asks for it after the fields are checked (409 AUTOPILOT_CONFIRMATION_REQUIRED, nothing is saved).
      if (!s.settings.enabled && parsed.data.enabled && parsed.data.confirmation !== AUTOPILOT_CONFIRMATION_PHRASE) return fail(409, "AUTOPILOT_CONFIRMATION_REQUIRED", AUTOPILOT_CONFIRMATION_MESSAGE);
      s.settings = { enabled, min_band, discovery_runs_per_day, companies_per_day, follow_up_after_days, find_contacts: find, read_replies: read, answer_replies: answer, booking_link: link };
      s.updated_at = new Date().toISOString();
      saveMockDb();
      return HttpResponse.json(settingsView(db));
    }),
    http.post("*/api/autopilot/control", async ({ request }) => {
      const denied = deny("admin");
      if (denied) return denied;
      const parsed = AutopilotControlInput.safeParse(await request.json().catch(() => ({})));
      if (!parsed.success) return invalid(parsed.error.issues);
      const s = autopilotState(db);
      if (parsed.data.action === "PAUSE") {
        s.paused = true;
        s.pause_reason = "MANUAL";
        s.paused_at = new Date().toISOString();
      } else {
        if (!s.settings.enabled) return fail(409, "CONFLICT", AUTOPILOT_RESUME_OFF_MESSAGE);
        s.paused = false;
        s.pause_reason = null;
        s.paused_at = null;
      }
      saveMockDb();
      return HttpResponse.json(settingsView(db));
    }),

    // ---- numbers (every role) ----
    http.get("*/api/autopilot/status", () => deny("any") ?? HttpResponse.json(statusView(db))),
    http.get("*/api/autopilot/summary", ({ request }) => {
      const denied = deny("any");
      if (denied) return denied;
      const parsed = AutopilotSummaryQuery.safeParse(Object.fromEntries(new URL(request.url).searchParams));
      if (!parsed.success) return invalid(parsed.error.issues);
      const s = autopilotState(db);
      const today = localToday(viewerTimeZone(), new Date());
      const day = parsed.data.day ?? today;
      const body: AutopilotDaySummary = { day, numbers: day === today ? { ...s.today } : { ...(s.days[day] ?? zeroNumbers()) } };
      return HttpResponse.json(body);
    }),

    // ---- the held list (Reviewer or Admin: it names companies) ----
    http.get("*/api/autopilot/held", ({ request }) => {
      const denied = deny("reviewer");
      if (denied) return denied;
      const parsed = AutopilotHeldQuery.safeParse(Object.fromEntries(new URL(request.url).searchParams));
      if (!parsed.success) return invalid(parsed.error.issues);
      const all = [...autopilotState(db).held].sort((a, b) => b.held_at.localeCompare(a.held_at));
      // The cursor is where the next page starts; anything that is not a whole number is refused.
      const start = parsed.data.cursor === undefined ? 0 : /^\d{1,6}$/.test(parsed.data.cursor) ? Number(parsed.data.cursor) : -1;
      if (start < 0) return fail(400, "VALIDATION_FAILED", "Some fields are missing or invalid.", { cursor: "That page does not exist." });
      const items = all.slice(start, start + parsed.data.limit);
      const next = start + items.length;
      const body: AutopilotHeldList = { items, next_cursor: next < all.length ? String(next) : null, total: all.length };
      return HttpResponse.json(body);
    }),
  ];
}
