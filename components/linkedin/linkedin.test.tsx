/**
 * The LinkedIn companion screens of CR-016 phase E2, drawn to static markup (react-dom/server; the project has no browser test environment): the settings page, the contacts of a company,
 * the "Send with the LinkedIn companion" card of an approved draft, the LinkedIn queue, the Home card and the navigation. They check the roles (a Researcher never sees a name or a
 * link), the reason a button is off, the words of every state, the pairing code that is shown once, and the accessibility attributes. Owner: WS-FE.
 */
import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { ReactElement } from "react";
import {
  CONNECTION_STATE_LABEL,
  ConnectionState,
  LINKEDIN_COMPANY_BLOCKED_MESSAGE,
  LINKEDIN_CONNECTION_BUSY_MESSAGE,
  LINKEDIN_CONTACT_LIMIT_MESSAGE,
  LINKEDIN_DISABLED_MESSAGE,
  LINKEDIN_KILLED_MESSAGE,
  LINKEDIN_LIMIT_CEILINGS,
  LINKEDIN_NOT_CONNECTED_MESSAGE,
  LINKEDIN_PAUSED_MESSAGE,
  LINKEDIN_PROFILE_URL_MESSAGE,
  LINKEDIN_REREQUEST_BLOCKED_MESSAGE,
  LINKEDIN_SETTINGS_DEFAULTS,
  NEEDS_PERSON_CODES,
  type ContactView,
  type DeviceView,
  type LinkedinHomeNumbers,
  type LinkedinSettingsView,
  type LinkedinUsage,
  type TaskView,
} from "@/lib/contracts/linkedin";
import type { MeResponse } from "@/lib/contracts/org";
import type { Role } from "@/lib/contracts/status";
import { ApiClientError } from "@/lib/ui/api";
import {
  CONTACTS_FOR_REVIEWERS_NOTE,
  DEVICES_FOR_ADMINS_NOTE,
  formFromSettings,
  NEEDS_PERSON_WORDS,
  PAIRING_NEEDS_HTTPS_NOTE,
  PAIRING_THIS_COMPUTER_NOTE,
  QUEUE_FOR_REVIEWERS_NOTE,
  RESUME_EXPLANATION,
  SEND_CONSEQUENCE,
  SEND_SERVER_NOTE,
  SETTINGS_VIEW_ONLY_NOTE,
  companionStatus,
} from "@/lib/ui/linkedin";
import { can } from "@/lib/ui/permissions";
import { LinkedinCard } from "@/components/dashboard/LinkedinCard";
import { SessionContext, type Session } from "@/components/shell/SessionProvider";
import { MenuSheet } from "@/components/shell/MenuSheet";
import { navFor } from "@/components/shell/nav";
import { DeviceList, DevicesCard, PairingPanel } from "./DevicesCard";
import { checkContact, ContactList, ContactRow, ContactsForReviewersCard, LinkedinContactsCard, serverContactErrors } from "./LinkedinContactsCard";
import { QueueBody, QueueCards, QueueEmpty, QueueForResearchers, QueueStatus, QueueTable, taskSubject } from "./LinkedinQueueView";
import { LinkedinSettingsPage, SettingsBody } from "./LinkedinSettingsView";
import { ConnectionsPage, LinkedinAccountCard } from "./ConnectionsPage";
import { LinkedinSendCard, SendBody, SendDialogFields, SendTaskPanel } from "./LinkedinSendCard";
import { ControlCard, KILL_CONSEQUENCES, UsageList } from "./SettingsCards";
import { SettingsFields, SettingsFormCard } from "./SettingsForm";

vi.mock("next/navigation", () => ({
  usePathname: () => "/linkedin",
  useRouter: () => ({ replace() {}, push() {}, refresh() {}, prefetch() {} }),
  useSearchParams: () => new URLSearchParams(),
}));

const NOW = new Date("2026-12-16T12:00:00.000Z");
const DAY = 86_400_000;
const ago = (ms: number) => new Date(NOW.getTime() - ms).toISOString();
const uuid = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
const noop = async () => {};
/** A button switched off but still reachable by keyboard carries the attribute (every button's class list also mentions `aria-disabled:`, so the bare word is no test). */
const DIMMED = /aria-disabled="true"/;

function session(roles: Role[]): Session {
  const me: MeResponse = { user: { id: "u_1", email: "sam@agency.example" }, org: { id: "o1", name: "Agency" }, roles };
  return { state: { status: "ready", me }, me, isAdmin: can(roles, "admin"), refresh: async () => {} };
}
/** Markup with the quote characters React escapes turned back into text, so a sentence can be searched as the person reads it. Angle brackets stay escaped. */
const plain = (markup: string) => markup.replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&");
const as = (roles: Role[], node: ReactElement) => plain(renderToStaticMarkup(<SessionContext.Provider value={session(roles)}>{node}</SessionContext.Provider>));
const html = (node: ReactElement) => plain(renderToStaticMarkup(node));
const count = (haystack: string, needle: string) => haystack.split(needle).length - 1;

const settings = (over: Partial<LinkedinSettingsView> = {}): LinkedinSettingsView => ({
  ...LINKEDIN_SETTINGS_DEFAULTS,
  limits: { ...LINKEDIN_SETTINGS_DEFAULTS.limits },
  enabled: true,
  paused: false,
  pause_reason: null,
  paused_at: null,
  kill_switch: false,
  ceilings: { ...LINKEDIN_LIMIT_CEILINGS, min_gap_floor: 2 },
  devices: 2,
  updated_at: null,
  ...over,
});

const contact = (over: Partial<ContactView> = {}): ContactView => ({
  id: uuid(1),
  company_id: uuid(100),
  name: "Maya Okafor",
  profile_url: "https://www.linkedin.com/in/maya-okafor-7a1",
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

const device = (over: Partial<DeviceView> = {}): DeviceView => ({ id: uuid(200), label: "Work laptop", paired_by: "u_1", created_at: ago(20 * DAY), last_seen_at: ago(3 * 60_000), revoked_at: null, ...over });

const usage: LinkedinUsage = {
  day: { connect: 3, message: 4, check: 6, search: 5, reply_check: 12 },
  hour: { connect: 1, message: 1, search: 1 },
  week: { connect: 9 },
  limits: { ...LINKEDIN_SETTINGS_DEFAULTS.limits },
  next_allowed_at: new Date(NOW.getTime() + 12 * 60_000).toISOString(),
  tasks: { queued: 1, waiting: 1, claimed: 0, needs_person: 1 },
  contacts: { total: 11, connected: 3, pending: 2 },
};

// ---------------------------------------------------------------------------------------------------------------------
// 1. The settings page
// ---------------------------------------------------------------------------------------------------------------------

describe("the settings fields", () => {
  const form = formFromSettings(settings({ enabled: false }));
  const draw = (over: Partial<Parameters<typeof SettingsFields>[0]> = {}) => html(<SettingsFields form={form} errors={{}} disabled={false} zones={["Europe/London", "Asia/Kolkata"]} onChange={() => {}} {...over} />);

  it("a switch that is off by default, and what 'on' means", () => {
    const out = draw();
    expect(out).toContain('role="switch"');
    expect(out).not.toMatch(/role="switch"[^>]*checked/);
    expect(out).toContain("Use the LinkedIn companion");
    expect(out).toContain("When this is on, the companion on your computer can send the messages you approved");
    expect(out).toContain("When it is off, which is how every organization starts, it does nothing.");
  });

  it("every one of the ten limits (seven of CR-016, three of CR-018) has a labelled box and its ceiling in words next to it", () => {
    const out = draw();
    for (const label of ["Messages per day", "Messages per hour", "Connection requests per day", "Connection requests per hour", "Connection requests per week", "Connection checks per day", "Minutes between two tasks", "People searches per day", "People searches per hour", "Reply reads per day"]) expect(out).toContain(label);
    expect(out).toContain(`Highest allowed: ${LINKEDIN_LIMIT_CEILINGS.search_daily}.`);
    expect(out).toContain(`Highest allowed: ${LINKEDIN_LIMIT_CEILINGS.reply_check_daily}.`);
    expect(out).toContain(`Highest allowed: ${LINKEDIN_LIMIT_CEILINGS.message_daily}.`);
    expect(out).toContain(`Highest allowed: ${LINKEDIN_LIMIT_CEILINGS.connect_weekly}.`);
    expect(out).toContain(`Highest allowed: ${LINKEDIN_LIMIT_CEILINGS.min_gap_minutes}.`);
    expect(out).toContain("Lowest allowed: 2.");
    expect(count(out, "<label")).toBeGreaterThanOrEqual(16); // every box has its own label
    expect(count(out, 'inputMode="numeric"')).toBe(12); // ten limits and the two waiting times
  });

  it("the sending window, the time zone with suggestions, weekdays only and the two waiting times", () => {
    const out = draw();
    expect(out).toContain("Starts at");
    expect(out).toContain("Ends at");
    expect(out).toContain('type="time"');
    expect(out).toContain("Time zone");
    expect(out).toContain('<option value="Europe/London"');
    expect(out).toContain("Weekdays only (Monday to Friday)");
    expect(out).toContain("Days to wait for a request to be accepted");
    expect(out).toContain("Days to wait after acceptance before the message goes");
    expect(out).toContain("Highest allowed: 60.");
    expect(out).toContain("Highest allowed: 14.");
  });

  it("a refusal shows the sentence on its box: marked invalid, tied to the box, announced", () => {
    const out = draw({ errors: { message_daily: `The most allowed is ${LINKEDIN_LIMIT_CEILINGS.message_daily}.`, window_end: "The window must end after it starts", timezone: "Choose a time zone from the list." } });
    expect(out).toContain(`The most allowed is ${LINKEDIN_LIMIT_CEILINGS.message_daily}.`);
    expect(out).toContain('aria-invalid="true"');
    expect(count(out, 'aria-invalid="true"')).toBe(3);
    expect(out).toMatch(/role="alert"[^>]*>The most allowed is 40\./);
    expect(out).toContain("The window must end after it starts");
  });

  it("a person who may not change settings sees the same boxes switched off", () => {
    const out = draw({ disabled: true });
    expect(count(out, "disabled=")).toBeGreaterThanOrEqual(13);
  });
});

describe("the settings card", () => {
  const draw = (canEdit: boolean) => html(<SettingsFormCard settings={settings()} canEdit={canEdit} onSaved={() => {}} />);
  it("an Admin sees Save settings and that nothing changed yet", () => {
    const out = draw(true);
    expect(out).toContain("Save settings");
    expect(out).toContain("No changes yet.");
    expect(out).not.toContain(SETTINGS_VIEW_ONLY_NOTE);
  });
  it("a Reviewer or Researcher reads the settings with one sentence and no Save button", () => {
    const out = draw(false);
    expect(out).toContain("View only");
    expect(out).toContain(SETTINGS_VIEW_ONLY_NOTE);
    expect(out).not.toContain("Save settings");
    expect(out).not.toContain("Discard changes");
  });
});

describe("status and controls", () => {
  const draw = (s: LinkedinSettingsView, canEdit: boolean) => html(<ControlCard settings={s} canEdit={canEdit} onChanged={() => {}} />);
  it("an Admin can pause and use the kill switch, and the kill switch says what it does before it is used", () => {
    const out = draw(settings(), true);
    expect(out).toContain("Pause the companion");
    expect(out).toContain("Use the kill switch");
    expect(out).toContain('title="Use the kill switch?"'.replace('title="', "").replace('"', "")); // the dialog heading
    for (const line of KILL_CONSEQUENCES) expect(out).toContain(line);
    expect(out).toContain("Stop everything now");
    expect(out).toContain('aria-labelledby'); // the native dialog is named by its heading
    expect(out).not.toContain("Resume the companion");
  });
  it("paused for a person: Resume with the explanation that a person must look at LinkedIn first", () => {
    const out = draw(settings({ paused: true, pause_reason: "NEEDS_PERSON" }), true);
    expect(out).toContain("Resume the companion");
    expect(out).toContain(RESUME_EXPLANATION);
    expect(out).not.toContain("Pause the companion");
  });
  it("paused by an Admin: Resume without that explanation", () => {
    const out = draw(settings({ paused: true, pause_reason: "MANUAL" }), true);
    expect(out).toContain("Resume the companion");
    expect(out).not.toContain(RESUME_EXPLANATION);
  });
  it("the kill switch on: Clear the kill switch, Resume off until it is cleared", () => {
    const out = draw(settings({ kill_switch: true, paused: true, pause_reason: "MANUAL" }), true);
    expect(out).toContain("Clear the kill switch");
    expect(out).toContain(LINKEDIN_KILLED_MESSAGE);
    expect(out).toContain("Clear the kill switch first.");
    expect(out).not.toContain("Use the kill switch</");
  });
  it("off: says so in the contract's words", () => {
    expect(draw(settings({ enabled: false }), true)).toContain(LINKEDIN_DISABLED_MESSAGE);
  });
  it("a Reviewer or Researcher sees the state and no button", () => {
    const out = draw(settings({ paused: true, pause_reason: "REPEATED_FAILURES" }), false);
    expect(out).toContain("Paused");
    expect(out).toContain("It stopped after three tasks in a row failed.");
    expect(out).toContain("Only an Admin can pause, resume or stop the companion.");
    expect(out).not.toContain("Resume the companion");
    expect(out).not.toContain("Use the kill switch</");
  });
});

describe("today's numbers", () => {
  it("six counters against the limits, the next start time, and the task and contact counts; numbers only", () => {
    const out = html(<UsageList usage={usage} now={NOW} timezone="Europe/London" />);
    expect(out).toContain("Messages today");
    expect(out).toContain("4 of 20");
    expect(out).toContain("Connection requests this week");
    expect(out).toContain("9 of 50");
    expect(out).toContain("The next task can start at 12:12.");
    expect(out).toContain("3 of 11");
    expect(out).not.toMatch(/https?:|@/);
  });
  it("a counter at its limit says so in words, not by colour alone", () => {
    const out = html(<UsageList usage={{ ...usage, day: { ...usage.day, message: usage.limits.message_daily } }} now={NOW} timezone="UTC" />);
    expect(out).toContain("(limit reached)");
  });
});

describe("the computers and the pairing code", () => {
  it("lists label, last seen, paired date and status; Remove device only for an active computer, named for the one it removes", () => {
    const out = html(<DeviceList devices={[device(), device({ id: uuid(201), label: "Old laptop", last_seen_at: ago(30 * DAY), revoked_at: ago(25 * DAY) })]} now={NOW} onRemove={() => {}} />);
    expect(out).toContain("Work laptop");
    expect(out).toContain("Last seen 3 min ago");
    expect(out).toContain("Active");
    expect(out).toContain("Removed");
    expect(out).toContain("Removed 25 days ago");
    expect(count(out, "Remove device")).toBe(2); // the visible words and the label of the one button
    expect(out).toContain('aria-label="Remove device Work laptop"');
    expect(out).not.toContain('aria-label="Remove device Old laptop"');
  });
  it("a computer that was paired and never called says so, and an empty list explains what to do", () => {
    expect(html(<DeviceList devices={[device({ last_seen_at: null })]} now={NOW} onRemove={() => {}} />)).toContain("Not seen yet");
    expect(html(<DeviceList devices={[]} now={NOW} onRemove={() => {}} />)).toContain("No computer is paired yet. Create a pairing code");
  });
  const panel = (origin: string | null) => html(<PairingPanel code="ABCDEFGH" expiresAt={new Date(NOW.getTime() + 10 * 60_000).toISOString()} now={NOW} origin={origin} onHide={() => {}} />);
  it("the pairing code is shown with its expiry, the command to run and a Hide button, and says it will not be shown again", () => {
    const out = panel("https://dashboard.example.com");
    expect(out).toContain("ABCDEFGH");
    expect(out).toContain("node companion/src/cli.mjs pair ABCDEFGH --api https://dashboard.example.com");
    expect(out).toContain("This code works for 10 more minutes, and only once.");
    expect(out).toContain("We will not show this code again.");
    expect(out).toContain('aria-label="Hide the pairing code"');
    expect(out).toContain('role="status"');
    expect(out).toContain('tabindex="-1"'); // focus moves to the heading when it appears
  });
  it("the command carries the address the person has open, and a real https address needs no test flag and no test note", () => {
    const out = panel("https://dashboard.example.com");
    expect(out).not.toContain("--insecure-localhost");
    expect(out).not.toContain(PAIRING_THIS_COMPUTER_NOTE);
    expect(out).not.toContain(PAIRING_NEEDS_HTTPS_NOTE);
  });
  it("a page open on this computer over http (a test) adds --insecure-localhost and says in one line that it is for a test on this computer only", () => {
    for (const origin of ["http://localhost:3201", "http://127.0.0.1:3000"]) {
      const out = panel(origin);
      expect(out, origin).toContain(`pair ABCDEFGH --api ${origin} --insecure-localhost`);
      expect(out, origin).toContain(PAIRING_THIS_COMPUTER_NOTE);
      expect(PAIRING_THIS_COMPUTER_NOTE).toContain("for a test on this computer only");
    }
  });
  it("a page open on an address the companion refuses shows a placeholder and says what to do, never the refused address", () => {
    const out = panel("http://192.168.1.20:3000");
    expect(out).toContain("--api https://&lt;the address of this dashboard&gt;");
    expect(out).toContain(PAIRING_NEEDS_HTTPS_NOTE);
    expect(out).not.toContain("192.168.1.20");
    expect(out).not.toContain("--insecure-localhost");
    expect(panel(null)).toContain(PAIRING_NEEDS_HTTPS_NOTE); // before the address is known (never drawn before a code exists)
  });
  it("tells the person where to run it, to rehearse first, then to run it and keep the window open, and names the README", () => {
    const out = panel("https://dashboard.example.com");
    expect(out).toContain("open a terminal in the main project folder");
    const rehearse = out.indexOf("node companion/src/cli.mjs rehearse");
    const run = out.indexOf("node companion/src/cli.mjs run");
    expect(rehearse).toBeGreaterThan(out.indexOf("pair ABCDEFGH"));
    expect(run).toBeGreaterThan(rehearse);
    expect(out).toContain("After signing in, run a rehearsal");
    expect(out).toContain("keep that terminal window open");
    expect(out).toContain("companion/README.md");
    expect(out).toContain('--label');
    expect(out).not.toMatch(/[\u2014\u2013]/);
  });
  it("the code appears once in the panel as text, and in no link", () => {
    const out = panel("https://dashboard.example.com");
    expect(out).not.toMatch(/href="[^"]*ABCDEFGH/);
    expect(out).not.toMatch(/data-[a-z-]+="[^"]*ABCDEFGH/);
  });
  it("before a code is created, and again after it is hidden, no code is in the page", () => {
    const out = as(["admin"], <DevicesCard isAdmin deviceCount={2} />);
    expect(out).toContain("Create pairing code");
    expect(out).toContain("A pairing code works once and for 10 minutes. It is shown only when you create it.");
    expect(out).not.toMatch(/node companion\/src\/cli\.mjs pair /);
    expect(out).not.toContain("Your pairing code");
  });
  it("another role sees how many computers are paired and no list and no button to create a code", () => {
    const out = html(<DevicesCard isAdmin={false} deviceCount={2} />);
    expect(out).toContain("2 computers are paired.");
    expect(out).toContain(DEVICES_FOR_ADMINS_NOTE);
    expect(out).not.toContain("Create pairing code");
    expect(html(<DevicesCard isAdmin={false} deviceCount={0} />)).toContain("No computer is paired yet.");
  });
});

describe("Connections", () => {
  it("offers a Windows installer and an account switch without terminal instructions", () => {
    const active = html(<LinkedinAccountCard settings={{ ...settings(), devices: 1, enabled: true, paused: false, kill_switch: false }} canManage onChanged={() => {}} />);
    expect(active).toContain("Switch LinkedIn account");
    expect(active).toContain("Switching pauses outreach");
    expect(active).toContain("Download for Windows");
    expect(active).toContain("Review queue");
    expect(active).not.toContain("cli.mjs");
    const fresh = html(<LinkedinAccountCard settings={{ ...settings(), devices: 0 }} canManage onChanged={() => {}} />);
    expect(fresh).toContain("Install the companion");
    expect(fresh).not.toContain("Switch LinkedIn account");
  });

  it("opens desktop pairing through a user action with the one-time code as a fallback", () => {
    const out = html(<PairingPanel desktop code="ABCDEFGH" expiresAt={new Date(NOW.getTime() + 60_000).toISOString()} now={NOW} origin="https://dashboard.example.com" onHide={() => {}} />);
    expect(out).toContain("Open companion");
    expect(out).toContain("Download for Windows");
    expect(out).toContain("ABCDEFGH");
    expect(out).not.toContain("cli.mjs");
    expect(out).not.toMatch(/href="[^"]*ABCDEFGH/);
  });

  it("uses one page heading and keeps account changes Admin-only", () => {
    const page = as(["reviewer"], <ConnectionsPage />);
    expect(count(page, "<h1")).toBe(1);
    expect(page).toContain("Connections");
    const readOnly = html(<LinkedinAccountCard settings={settings()} canManage={false} onChanged={() => {}} />);
    expect(readOnly).toContain("A workspace admin can connect a computer");
    expect(readOnly).not.toContain("cli.mjs account");
  });
});

describe("the settings page", () => {
  it("an Admin gets the four cards: controls, numbers, settings with Save, computers with Create pairing code", () => {
    const out = as(["admin"], <SettingsBody settings={settings()} isAdmin onSettings={() => {}} />);
    for (const title of ["Status and controls", "Today's numbers", "Settings", "Computers"]) expect(out).toContain(title);
    expect(out).toContain("Save settings");
    expect(out).toContain("Create pairing code");
    expect(out).toContain("Use the kill switch");
  });
  it("a Reviewer reads it: no Save, no controls, no pairing", () => {
    const out = as(["reviewer"], <SettingsBody settings={settings()} isAdmin={false} onSettings={() => {}} />);
    expect(out).toContain(SETTINGS_VIEW_ONLY_NOTE);
    expect(out).not.toContain("Save settings");
    expect(out).not.toContain("Use the kill switch</");
    expect(out).not.toContain("Create pairing code");
  });
  it("the page has one h1, the product's note that the companion runs on your own computer, and the way to the queue", () => {
    const out = as(["admin"], <LinkedinSettingsPage />);
    expect(count(out, "<h1")).toBe(1);
    expect(out).toContain("LinkedIn companion");
    expect(out).toContain("It never uses a password or a cookie of ours.");
    expect(out).toContain('href="/linkedin"');
    expect(out).toContain("Loading the LinkedIn settings");
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// 2. Contacts on the company page
// ---------------------------------------------------------------------------------------------------------------------

describe("a saved contact", () => {
  const row = (c: ContactView, over: Partial<Parameters<typeof ContactRow>[0]> = {}) => as(["reviewer"], <ul><ContactRow contact={c} task={null} queueReason={null} now={NOW} onChanged={noop} {...over} /></ul>);

  it("shows the name, the connection state in words and the profile link as a plain link in a new tab", () => {
    const out = row(contact());
    expect(out).toContain("Maya Okafor");
    expect(out).toContain(CONNECTION_STATE_LABEL.NOT_CONNECTED);
    expect(out).toContain('href="https://www.linkedin.com/in/maya-okafor-7a1"');
    expect(out).toContain('target="_blank"');
    expect(out).toContain('rel="noopener noreferrer"');
    expect(out).toContain("(opens in a new tab)");
    expect(out).toContain("www.linkedin.com/in/maya-okafor-7a1"); // shown without https://
  });

  it("an address that is not https is shown as plain text, never as a link", () => {
    for (const url of ["javascript:alert(1)", "http://example.invalid/x", "data:text/html,hi"]) {
      const out = row(contact({ profile_url: url }));
      expect(out, url).not.toContain(`href="${url}"`);
      expect(out, url).not.toContain('target="_blank"');
    }
  });

  it("every connection state has its words, and a person can correct it to Connected or Not connected only", () => {
    for (const state of ConnectionState.options) {
      const out = row(contact({ connection_state: state }));
      expect(out, state).toContain(CONNECTION_STATE_LABEL[state]);
      expect(out, state).toContain('Correct the connection state of Maya Okafor');
    }
    const out = row(contact({ connection_state: "REQUEST_PENDING" }));
    expect(out).toContain("I am connected to them");
    expect(out).toContain("I am not connected to them");
    expect(out).not.toContain("Request pending</option>");
  });

  it("Send connection request is offered from Not connected and works when nothing blocks it", () => {
    const out = row(contact());
    expect(out).toContain("Send connection request");
    expect(out).toContain('aria-label="Send connection request to Maya Okafor"');
    expect(out).not.toMatch(DIMMED);
  });

  it("it is not offered for a request that is queued, pending or accepted", () => {
    for (const state of ["REQUEST_QUEUED", "REQUEST_PENDING", "CONNECTED"] as const) expect(row(contact({ connection_state: state })), state).not.toContain("Send connection request");
  });

  it("while a request is queued the state cannot be corrected and the contract's sentence says why", () => {
    const out = row(contact({ connection_state: "REQUEST_QUEUED" }));
    expect(out).toContain(LINKEDIN_CONNECTION_BUSY_MESSAGE);
    expect(out).toMatch(/<select[^>]*disabled/);
  });

  it("a request that was not accepted cannot be repeated for 90 days: the button stays, dimmed, with the reason beside it and tied to it", () => {
    const out = row(contact({ connection_state: "NOT_ACCEPTED", last_request_at: ago(30 * DAY) }));
    expect(out).toMatch(DIMMED);
    expect(out).toContain(LINKEDIN_REREQUEST_BLOCKED_MESSAGE);
    const id = /aria-describedby="([^"]+)"/.exec(out)?.[1];
    expect(id).toBeTruthy();
    expect(out).toContain(`id="${id}"`);
    expect(row(contact({ connection_state: "NOT_ACCEPTED", last_request_at: ago(100 * DAY) }))).not.toMatch(DIMMED);
  });

  it("when nothing can be queued (feature off, paused, company blocked) the button is dimmed and the reason is on the page", () => {
    for (const reason of [LINKEDIN_DISABLED_MESSAGE, LINKEDIN_KILLED_MESSAGE, LINKEDIN_PAUSED_MESSAGE, LINKEDIN_COMPANY_BLOCKED_MESSAGE]) {
      const out = row(contact(), { queueReason: reason });
      expect(out).toMatch(DIMMED);
      expect(out).toContain(reason);
    }
    // when the card's banner already shows the sentence, the row points at it instead of repeating it
    const tied = row(contact(), { queueReason: LINKEDIN_PAUSED_MESSAGE, queueReasonId: "linkedin-contacts-why" });
    expect(tied).toContain('aria-describedby="linkedin-contacts-why"');
    expect(tied).not.toContain(LINKEDIN_PAUSED_MESSAGE);
  });

  it("shows the waiting or queued task in one line", () => {
    expect(row(contact({ connection_state: "REQUEST_QUEUED" }), { task: task({ kind: "CONNECT", state: "QUEUED", draft_id: null }) })).toContain("Connection request: waiting for the companion");
    expect(row(contact({ connection_state: "REQUEST_PENDING" }), { task: task({ state: "WAITING_FOR_CONNECTION" }) })).toContain("Message: waiting for them to accept");
  });

  it("Edit and Remove are named for the contact", () => {
    const out = row(contact());
    expect(out).toContain('aria-label="Edit Maya Okafor"');
    expect(out).toContain('aria-label="Remove Maya Okafor"');
    expect(out).toContain("Remove this contact?");
    expect(out).toContain("This cannot be undone, but you can add the contact again.");
  });

  it("a name that looks like markup stays text", () => {
    const out = row(contact({ name: "<img src=x onerror=alert(1)>" }));
    expect(out).not.toContain("<img");
    expect(out).toContain("&lt;img src=x onerror=alert(1)&gt;");
  });
});

describe("the contacts list and the forms", () => {
  it("an empty list says what to do", () => {
    expect(as(["reviewer"], <ContactList contacts={[]} tasks={[]} queueReason={null} now={NOW} onChanged={noop} />)).toContain("No contact is saved for this company yet.");
  });
  it("a contact shows the active task of that contact only", () => {
    const out = as(["admin"], <ContactList contacts={[contact(), contact({ id: uuid(2), name: "Daniel Rees" })]} tasks={[task({ contact_id: uuid(2), state: "QUEUED" })]} queueReason={null} now={NOW} onChanged={noop} />);
    expect(count(out, "Message: waiting for the companion")).toBe(1);
  });
  it("the add form checks the name and the pasted link with the contract's sentences", () => {
    expect(checkContact("", "linkedin.com/in/rhea-patel")).toMatchObject({ ok: false, errors: { name: "Enter the contact's name" } });
    for (const bad of ["linkedin.com/company/acme", "https://example.com/in/rhea", "not a link", ""]) expect(checkContact("Rhea", bad)).toMatchObject({ ok: false, errors: { profile_url: LINKEDIN_PROFILE_URL_MESSAGE } });
    const ok = checkContact("  Rhea Patel ", " linkedin.com/in/Rhea-Patel-22/?x=1 ");
    expect(ok).toMatchObject({ ok: true, input: { name: "Rhea Patel", profile_url: "https://www.linkedin.com/in/rhea-patel-22" } });
  });
  it("the server's refusal is shown in its own words, on the box or on the form", () => {
    expect(serverContactErrors(new ApiClientError(409, "CONFLICT", LINKEDIN_CONTACT_LIMIT_MESSAGE))).toEqual({ form: LINKEDIN_CONTACT_LIMIT_MESSAGE });
    expect(serverContactErrors(new ApiClientError(400, "VALIDATION_FAILED", "Some fields are missing or invalid.", { profile_url: LINKEDIN_PROFILE_URL_MESSAGE }))).toEqual({ profile_url: LINKEDIN_PROFILE_URL_MESSAGE });
    expect(serverContactErrors(new Error("offline"))).toEqual({ form: "offline" });
  });
});

describe("the contacts card on the company page", () => {
  it("a Researcher sees one plain note: no name, no link, no form, and nothing is requested", () => {
    const out = as(["researcher"], <LinkedinContactsCard companyId={uuid(100)} companyStatus="RESEARCHED" />);
    expect(out).toContain(CONTACTS_FOR_REVIEWERS_NOTE);
    expect(out).toContain('id="linkedin-contacts"');
    expect(out).not.toContain("Add a contact");
    expect(out).not.toContain("Maya");
    expect(out).not.toMatch(/linkedin\.com|href="https:/);
    expect(html(<ContactsForReviewersCard />)).toBe(html(<ContactsForReviewersCard />));
  });
  it("a Reviewer and an Admin get the card (loading first), with the anchor the bell and the approval view link to", () => {
    for (const role of ["reviewer", "admin"] as Role[]) {
      const out = as([role], <LinkedinContactsCard companyId={uuid(100)} companyStatus="RESEARCHED" />);
      expect(out).toContain('id="linkedin-contacts"');
      expect(out).toContain("LinkedIn contacts");
      expect(out).toContain("Loading the contacts");
      expect(out).not.toContain(CONTACTS_FOR_REVIEWERS_NOTE);
    }
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// 3. Send with the LinkedIn companion
// ---------------------------------------------------------------------------------------------------------------------

describe("the queue dialog of an approved draft", () => {
  const two = [contact(), contact({ id: uuid(2), name: "Daniel Rees", connection_state: "REQUEST_PENDING" }), contact({ id: uuid(3), name: "Tom Hargreaves", connection_state: "NOT_CONNECTED" })];
  const dlg = (over: Partial<Parameters<typeof SendDialogFields>[0]> = {}) => html(<SendDialogFields idBase="x" contacts={two} contactId="" follow="none" waitDays={1} problem={null} onContact={() => {}} onFollow={() => {}} {...over} />);

  it("says the consequence in plain words and that it is one draft for one contact", () => {
    const out = dlg();
    expect(out).toContain(SEND_CONSEQUENCE);
    expect(out).toContain("The companion on your computer sends this message when it is the right time. You approved it.");
    expect(out).toContain("One draft, one contact, one click. Nothing is queued in bulk.");
  });
  it("lists this company's contacts only, with their state, and preselects nothing when there are several", () => {
    const out = dlg();
    expect(out).toContain("Choose a contact");
    expect(out).toContain(`Maya Okafor (${CONNECTION_STATE_LABEL.NOT_CONNECTED})`);
    expect(out).toContain(`Daniel Rees (${CONNECTION_STATE_LABEL.REQUEST_PENDING})`);
    expect(out).not.toMatch(/<option value="00000000[^"]*" selected/); // no contact is selected for the person; the empty "Choose a contact" entry is
    expect(dlg({ contacts: [two[0]], contactId: two[0].id })).not.toContain("Choose a contact");
  });
  it("the follow-up choices are none, 3, 5 or 7 days after delivery, and the reminder is only a reminder", () => {
    const out = dlg();
    for (const label of ["No reminder", "3 days after it is delivered", "5 days after it is delivered", "7 days after it is delivered"]) expect(out).toContain(label);
    expect(out).toContain("A reminder shows in the bell and on the Outreach page on that day. Nothing is sent.");
  });
  it("explains what will happen for the chosen contact: now, waiting for acceptance, or refused", () => {
    expect(dlg({ contactId: uuid(2), waitDays: 2 })).toContain("has not accepted your connection request yet. The message waits for the acceptance, then goes out 2 days later.");
    expect(dlg({ contactId: uuid(3) })).toContain(LINKEDIN_NOT_CONNECTED_MESSAGE);
    expect(dlg({ contacts: [contact({ connection_state: "CONNECTED" })], contactId: uuid(1) })).toContain("is connected to you, so the message is queued for the companion now.");
  });
  it("a refusal from the server is shown in the dialog, announced", () => {
    const out = dlg({ problem: LINKEDIN_PAUSED_MESSAGE });
    expect(out).toMatch(/role="alert"[^>]*>LinkedIn sending is paused/);
  });
});

describe("the card on the approval view", () => {
  const draft = { id: uuid(7), company_id: uuid(100), state: "APPROVED" as const, warnings: [] as never[], version: 1 };
  const body = (over: Partial<Parameters<typeof SendBody>[0]> = {}) => as(["reviewer"], <SendBody draft={draft} settings={settings()} contacts={[contact({ connection_state: "CONNECTED" })]} tasks={[]} reload={noop} {...over} />);

  it("an approved draft with a contact and the feature on: the button works and says what it does", () => {
    const out = body();
    expect(out).toContain("Send with the LinkedIn companion");
    expect(out).toContain(SEND_CONSEQUENCE);
    expect(out).toContain(SEND_SERVER_NOTE);
    expect(out).not.toMatch(DIMMED);
    expect(out).toContain("Send with the LinkedIn companion</button>");
    expect(out).toContain("<dialog"); // the dialog is in the page, closed, and is named by its heading
    expect(out).toContain("Queue this message");
  });

  it("the old notice that this product sends nothing is not contradicted: the card says the server sends nothing and the companion does", () => {
    expect(SEND_SERVER_NOTE).toMatch(/server sends nothing/);
    const approval = readFileSync(fileURLToPath(new URL("../approvals/DecisionPanel.tsx", import.meta.url)), "utf8") + readFileSync(fileURLToPath(new URL("../approvals/ApprovalView.tsx", import.meta.url)), "utf8");
    expect(approval).toMatch(/Nothing is sent by this product/);
    expect(approval).toContain("LinkedinSendCard");
  });

  it("is off, with the reason beside it and tied to it, when the feature is off, paused or killed", () => {
    for (const [s, reason] of [
      [settings({ enabled: false }), LINKEDIN_DISABLED_MESSAGE],
      [settings({ kill_switch: true }), LINKEDIN_KILLED_MESSAGE],
      [settings({ paused: true, pause_reason: "NEEDS_PERSON" }), LINKEDIN_PAUSED_MESSAGE],
    ] as const) {
      const out = body({ settings: s });
      expect(out, reason).toMatch(DIMMED);
      expect(out, reason).toContain(reason);
      const id = /aria-describedby="([^"]+)"/.exec(out)?.[1];
      expect(out).toContain(`id="${id}"`);
    }
  });
  it("is off while the company is on hold", () => {
    const out = body({ draft: { ...draft, warnings: ["COMPANY_ON_HOLD"] as never[] } });
    expect(out).toContain(LINKEDIN_COMPANY_BLOCKED_MESSAGE);
    expect(out).toMatch(DIMMED);
  });
  it("without a saved contact: off, with the reason and a way to add one on the company page", () => {
    const out = body({ contacts: [] });
    expect(out).toMatch(DIMMED);
    expect(out).toContain("This company has no saved LinkedIn contact yet. Add the person first.");
    expect(out).toContain('href="/companies/00000000-0000-4000-8000-000000000064#linkedin-contacts"');
  });
  it("a draft that is not approved shows nothing at all", () => {
    expect(body({ draft: { ...draft, state: "DRAFT_READY" as never } })).toBe("");
  });

  it("after queueing it shows the state of the task and Cancel while it can be cancelled, and no button to queue it again", () => {
    const out = body({ tasks: [task({ state: "QUEUED" })] });
    expect(out).toContain("Waiting for the companion");
    expect(out).toContain("Queued for the companion. It sends this message to Maya Okafor when it is the right time");
    expect(out).toContain('aria-label="Cancel the queued message for Maya Okafor"');
    expect(out).not.toContain("Send with the LinkedIn companion</button>");
  });
  it("a message for a contact who has not accepted yet explains the waiting, with the waiting days from the settings", () => {
    const out = body({ tasks: [task({ state: "WAITING_FOR_CONNECTION" })], settings: settings({ message_wait_days_after_accept: 2 }) });
    expect(out).toContain("Waiting for them to accept");
    expect(out).toContain("Waiting for Maya Okafor to accept your connection request. The message goes out 2 days after that.");
    expect(out).toContain("Cancel");
  });
  it("a delivered message says so, links to Outreach and has no Cancel", () => {
    const out = body({ draft: { ...draft, state: "EXPORTED" as never }, tasks: [task({ state: "COMPLETED", result_code: "DELIVERED" })] });
    expect(out).toContain("The companion delivered this message to Maya Okafor.");
    expect(out).toContain('href="/outreach"');
    expect(out).not.toContain("Cancel the queued message");
  });
  it("a delivery that is not certain: the plain words, no button, so it is not queued twice", () => {
    const out = body({ tasks: [task({ state: "NEEDS_PERSON", needs_person_code: "DELIVERY_UNKNOWN" })] });
    expect(out).toContain(NEEDS_PERSON_WORDS.DELIVERY_UNKNOWN.long);
    expect(out).not.toContain("Send with the LinkedIn companion</button>");
  });
  it("a failed or stopped task is shown and the button is offered again", () => {
    const out = body({ tasks: [task({ state: "NEEDS_PERSON", needs_person_code: "LOGIN_NEEDED" })] });
    expect(out).toContain(NEEDS_PERSON_WORDS.LOGIN_NEEDED.long);
    expect(out).toContain("Send with the LinkedIn companion</button>");
  });
  it("the task panel names the contact in the Cancel button and shows a refusal", () => {
    const out = html(<SendTaskPanel task={task()} waitDays={1} cancelling={false} problem="This task is already finished." onCancel={() => {}} />);
    expect(out).toContain("Cancel");
    expect(out).toMatch(/role="alert"[^>]*>This task is already finished\./);
  });

  it("a Researcher sees nothing: no card, no request; a Reviewer sees the loading card for an approved draft only", () => {
    expect(html(<LinkedinSendCard draft={draft} roles={["researcher"]} />)).toBe("");
    expect(html(<LinkedinSendCard draft={draft} roles={["reviewer"]} />)).toContain("Loading the LinkedIn companion");
    expect(html(<LinkedinSendCard draft={{ ...draft, state: "DRAFT_READY" as never }} roles={["admin"]} />)).toBe("");
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// 4. The queue
// ---------------------------------------------------------------------------------------------------------------------

describe("the LinkedIn queue", () => {
  const tasks: TaskView[] = [
    task({ id: uuid(60), kind: "CONNECT", state: "QUEUED", draft_id: null, contact_name: "Sam Whitfield", company_name: "Northwind Logistics", queued_by: "u_1" }),
    task({ id: uuid(61), state: "WAITING_FOR_CONNECTION", contact_name: "Tom Hargreaves", company_name: "Marlow Dairy", queued_by: "u_2" }),
    task({ id: uuid(62), state: "NEEDS_PERSON", needs_person_code: "CHALLENGE_SHOWN", contact_name: "Olu Adeyemi", company_name: "Kestrel Freight" }),
    task({ id: uuid(63), kind: "CONNECT", state: "CANCELLED", result_code: "COMPANY_BLOCKED", draft_id: null, contact_name: "Nadia Koch", company_name: "Greenfield Logistics" }),
    task({ id: uuid(64), kind: "CONNECT", state: "FAILED", result_code: "TIMEOUT", draft_id: null, contact_name: "Ben Sorensen", company_name: "Castle Storage" }),
    task({ id: uuid(65), state: "COMPLETED", result_code: "DELIVERED", contact_name: "Elena Cruz", company_name: "Pennine Haulage", outreach_id: uuid(9) }),
    task({ id: uuid(66), state: "NEEDS_PERSON", needs_person_code: "DELIVERY_UNKNOWN", contact_name: "Maya Okafor", company_name: "Brightfield Packaging" }),
  ];
  const props = { tasks, now: NOW, meId: "u_1", canCancel: true, cancelling: null, onCancel: () => {} };

  it("every task has its kind, company, state in words, when it was queued and by whom, and a link to the company", () => {
    const out = html(<QueueTable {...props} />);
    expect(out).toContain("Connection request to Sam Whitfield");
    expect(out).toContain("Message for Tom Hargreaves");
    expect(out).toContain("Northwind Logistics");
    expect(out).toContain('href="/companies/00000000-0000-4000-8000-000000000064"');
    for (const label of ["Waiting for the companion", "Waiting for them to accept", "A person is needed", "Cancelled", "Failed", "Done"]) expect(out).toContain(label);
    expect(out).toContain("by you");
    expect(out).toContain("by a teammate");
    expect(out).toContain("1 min ago");
    expect(out).not.toMatch(/u_1|u_2/); // an id is never shown
    expect(out).toContain("<caption");
    expect(out).toContain('scope="col"');
    expect(out).toContain('scope="row"');
  });

  it("the plain reason is shown for a stop, a cancel and a failure; a delivery that is not certain says what to do and links to the draft", () => {
    const out = html(<QueueTable {...props} />);
    expect(out).toContain(NEEDS_PERSON_WORDS.CHALLENGE_SHOWN.long);
    expect(out).toContain(NEEDS_PERSON_WORDS.DELIVERY_UNKNOWN.long);
    expect(out).toContain("This company is suppressed, an existing client or on hold, so nothing can be queued for it.");
    expect(out).toContain("LinkedIn took too long to answer. Nothing was done on LinkedIn.");
    expect(out).toContain("The message was delivered.");
    expect(out).toContain(`href="/approvals/${uuid(7)}"`);
    expect(count(out, "Open the draft")).toBe(2); // the two stopped messages: one for a security check, one for a delivery that is not certain
  });

  it("Cancel is offered for a queued or waiting task only, and named for what it cancels", () => {
    const out = html(<QueueTable {...props} />);
    expect(count(out, "Cancel</button>")).toBe(2);
    expect(out).toContain('aria-label="Cancel: Connection request to Sam Whitfield at Northwind Logistics"');
    expect(out).toContain('aria-label="Cancel: Message for Tom Hargreaves at Marlow Dairy"');
    expect(html(<QueueTable {...props} canCancel={false} />)).not.toContain("Cancel</button>");
  });

  it("the same tasks as cards on a phone", () => {
    const out = html(<QueueCards {...props} />);
    expect(count(out, "<article")).toBe(tasks.length);
    expect(out).toContain('aria-label="Message for Tom Hargreaves at Marlow Dairy"');
    expect(out).toContain("Connection request · queued 1 min ago by you");
    expect(count(out, "Cancel</button>")).toBe(2);
  });

  it("the subject of a task is a plain sentence", () => {
    expect(taskSubject({ kind: "MESSAGE", contact_name: "A B" })).toBe("Message for A B");
    expect(taskSubject({ kind: "CONNECT", contact_name: "A B" })).toBe("Connection request to A B");
    expect(taskSubject({ kind: "CHECK_CONNECTION", contact_name: "A B" })).toBe("Connection check for A B");
  });

  const body = (over: Partial<Parameters<typeof QueueBody>[0]> = {}) =>
    html(<QueueBody tasks={tasks} total={tasks.length} shownFilter="all" filter="all" error={null} now={NOW} meId="u_1" canCancel cancelling={null} onFilter={() => {}} onCancel={() => {}} onRetry={() => {}} {...over} />);
  it("filters All, Active and Finished, with the current one pressed, and says how many tasks", () => {
    const out = body({ filter: "active", shownFilter: "active" });
    for (const f of ["All", "Active", "Finished"]) expect(out).toContain(`>${f}</button>`);
    expect(out).toMatch(/aria-pressed="true"[^>]*>Active</);
    expect(out).toContain("7 tasks, newest first");
  });
  it("loading, error and empty states are in plain words; a list read for another filter is not shown as this one", () => {
    expect(body({ tasks: null })).toContain("Loading the LinkedIn queue");
    expect(body({ tasks: null, error: "The server is not answering." })).toContain("Could not load the queue");
    expect(body({ shownFilter: "finished", filter: "all" })).toContain("Loading the LinkedIn queue");
    expect(body({ tasks: [], total: 0 })).toContain("The queue is empty");
    expect(html(<QueueEmpty filter="active" />)).toContain("Nothing is waiting");
    expect(html(<QueueEmpty filter="finished" />)).toContain("Nothing has finished yet");
  });
  it("a long list says it shows the newest ones", () => {
    expect(body({ total: 250 })).toContain("The newest 7 of 250 tasks, newest first");
  });

  describe("status and Resume", () => {
    const status = (s: LinkedinSettingsView) => companionStatus(s);
    const draw = (s: LinkedinSettingsView, isAdmin: boolean) => html(<QueueStatus status={status(s)} needsPerson={s.pause_reason === "NEEDS_PERSON"} isAdmin={isAdmin} resuming={false} problem={null} onResume={() => {}} />);
    it("an Admin can resume a pause for a person, with the explanation that a person must look at LinkedIn first", () => {
      const out = draw(settings({ paused: true, pause_reason: "NEEDS_PERSON" }), true);
      expect(out).toContain("Resume the companion");
      expect(out).toContain(RESUME_EXPLANATION);
      expect(out).toContain("A person must look at LinkedIn first.");
    });
    it("a Reviewer sees that an Admin can resume, and no button", () => {
      const out = draw(settings({ paused: true, pause_reason: "NEEDS_PERSON" }), false);
      expect(out).not.toContain("Resume the companion");
      expect(out).toContain("An Admin can resume the companion once a person has looked at LinkedIn.");
    });
    it("when the companion is on there is nothing to resume", () => {
      expect(draw(settings(), true)).not.toContain("Resume the companion");
      expect(draw(settings(), true)).toContain('href="/settings/linkedin"');
    });
  });

  it("a Researcher sees one note and the numbers: no task, no name, no link", () => {
    const out = as(["researcher"], <QueueForResearchers timezone="UTC" refreshKey={null} />);
    expect(out).toContain(QUEUE_FOR_REVIEWERS_NOTE);
    expect(out).toContain("Reviewers and Admins only");
    expect(out).toContain("Today's numbers");
    expect(out).not.toMatch(/Sam Whitfield|Maya Okafor|Tom Hargreaves|<table|<article|https?:\/\/(?!www\.w3\.org)/);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// 5. Home
// ---------------------------------------------------------------------------------------------------------------------

describe("the Home card", () => {
  const numbers = (over: Partial<LinkedinHomeNumbers> = {}): LinkedinHomeNumbers => ({ enabled: true, paused: false, kill_switch: false, requested_companies: 7, connected_companies: 2, waiting_tasks: 3, needs_person_tasks: 0, delivered_today: 1, ...over });

  it("draws nothing when the server sent no numbers", () => {
    expect(html(<LinkedinCard numbers={undefined} />)).toBe("");
    expect(html(<LinkedinCard numbers={null} />)).toBe("");
  });
  it("shows the six figures with the acceptance rate worked out from the companies, and a link to the queue", () => {
    const out = html(<LinkedinCard numbers={numbers()} />);
    for (const label of ["Requested", "Connected", "Acceptance rate", "Waiting", "Needs a person", "Delivered today"]) expect(out).toContain(label);
    expect(out).toContain("28.6%");
    expect(out).toContain('href="/linkedin"');
    expect(out).toContain("On</span>");
    expect(count(out, "<h2")).toBe(1);
  });
  it("n/a for the rate when nothing was requested, with the reason for a screen reader", () => {
    const out = html(<LinkedinCard numbers={numbers({ requested_companies: 0, connected_companies: 0 })} />);
    expect(out).toContain("n/a");
    expect(out).toContain("(no connection request has gone out yet)");
  });
  it("the badge says Off, Stopped (kill switch), Paused or On, in words and with an icon", () => {
    expect(html(<LinkedinCard numbers={numbers({ enabled: false })} />)).toContain("Off</span>");
    expect(html(<LinkedinCard numbers={numbers({ paused: true })} />)).toContain("Paused</span>");
    expect(html(<LinkedinCard numbers={numbers({ kill_switch: true })} />)).toContain("Stopped</span>");
    expect(html(<LinkedinCard numbers={numbers()} />)).toContain("On</span>");
  });
  it("numbers only: no name and no link", () => {
    const out = html(<LinkedinCard numbers={numbers({ needs_person_tasks: 2 })} />);
    expect(out).not.toMatch(/https?:\/\/(?!www\.w3)|@/);
    expect(out).toContain("look at the queue");
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// 6. Navigation and the bell
// ---------------------------------------------------------------------------------------------------------------------

describe("navigation", () => {
  it("the LinkedIn queue is in the menu of every role, right after Campaigns", () => {
    for (const roles of [["admin"], ["reviewer"], ["researcher"]]) {
      const labels = navFor(roles).map((i) => i.label);
      expect(labels, roles.join()).toContain("LinkedIn queue");
      expect(labels[labels.indexOf("Campaigns") + 1], roles.join()).toBe("LinkedIn queue");
    }
    expect(navFor(["admin"]).find((i) => i.label === "LinkedIn queue")?.href).toBe("/linkedin");
  });
  it("the phone Menu has the queue and a link to the settings page", () => {
    const out = html(<MenuSheet open={false} onClose={() => {}} items={navFor(["reviewer"])} pathname="/linkedin" orgName="Agency" email="sam@agency.example" roles={["reviewer"]} signingOut={false} onSignOut={() => {}} />);
    expect(out).toContain('href="/linkedin"');
    expect(out).toContain('aria-current="page"');
    expect(out).toContain('href="/settings/linkedin"');
    expect(out).toContain("LinkedIn companion settings");
  });
});

describe("every state has a place on the screens", () => {
  it("every code a stop can have is explained in the queue, and every connection state in the contacts", () => {
    for (const code of NEEDS_PERSON_CODES) {
      const out = html(<QueueTable {...{ tasks: [task({ state: "NEEDS_PERSON", needs_person_code: code })], now: NOW, meId: "u_1", canCancel: true, cancelling: null, onCancel: () => {} }} />);
      expect(out, code).toContain(NEEDS_PERSON_WORDS[code].long);
    }
  });
});
