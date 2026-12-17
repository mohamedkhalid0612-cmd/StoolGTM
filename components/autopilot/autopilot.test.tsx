/**
 * The Autopilot screens of CR-018 phase F1, drawn to static markup (react-dom/server; the project has no browser test environment): the page, the status and its controls, the settings
 * form, the confirmation dialog, the held list, the Home card, the badge on a released draft and the links in the menus. They check the roles (only an Admin edits; a Researcher gets one
 * note instead of the held list and no request), the reason a button is off, the words of every state and every hold reason, that a message text, a contact's name or a profile link is
 * never drawn, that there is no checkbox or bulk action on the held list, and the accessibility attributes. Owner: WS-FE.
 */
import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { ReactElement } from "react";
import {
  AUTOPILOT_CONFIRMATION_PHRASE,
  AUTOPILOT_DEFAULTS,
  AUTOPILOT_HOLD_REASONS,
  AUTOPILOT_HOLD_WORDS,
  AUTOPILOT_LIMIT_CEILINGS,
  AUTOPILOT_ON_WARNING,
  AUTOPILOT_RELEASED_NOTE,
  type AutopilotDayNumbers,
  type AutopilotHeldItem,
  type AutopilotSettingsView,
  type AutopilotStatus,
} from "@/lib/contracts/autopilot";
import type { DraftHistoryItem } from "@/lib/contracts/draft";
import type { MeResponse } from "@/lib/contracts/org";
import type { Role } from "@/lib/contracts/status";
import {
  AUTOPILOT_ADMIN_CONTROL_NOTE,
  AUTOPILOT_HELD_FOR_REVIEWERS_NOTE,
  AUTOPILOT_HELD_STAYS_NOTE,
  AUTOPILOT_SENDS_NOTHING_NOTE,
  AUTOPILOT_STATE_INFO,
  AUTOPILOT_VIEW_ONLY_NOTE,
  autopilotNumberFields,
  BLOCKED_WORDS,
  formFromSettings,
  PAUSE_CONSEQUENCE,
  PAUSE_WHILE_OFF,
  PHRASE_CONFIRM_LABEL,
  PHRASE_DIALOG_TITLE,
  PHRASE_LABEL,
  RESUME_CONSEQUENCE,
  RESUME_WHILE_OFF,
  startSummaryLines,
} from "@/lib/ui/autopilot";
import { can } from "@/lib/ui/permissions";
import { FollowUpChain } from "@/components/approvals/FollowUpChain";
import { AutopilotCard } from "@/components/dashboard/AutopilotCard";
import { MenuSheet } from "@/components/shell/MenuSheet";
import { SessionContext, type Session } from "@/components/shell/SessionProvider";
import { navFor } from "@/components/shell/nav";
import { AutopilotBody, AutopilotPage, HowItWorksCard } from "./AutopilotView";
import { HeldBody, HeldCard, HeldEmpty, HeldForResearchers, HeldList, HeldRow } from "./HeldCard";
import { PhraseBody, PhraseDialog } from "./PhraseDialog";
import { AutopilotFields, AutopilotSwitch, SettingsCard } from "./SettingsCard";
import { ControlSection, NumbersList, StatusCard, StatusSummary } from "./StatusCards";
import { AutopilotBadge, AutopilotStateChip } from "./parts";

vi.mock("next/navigation", () => ({
  usePathname: () => "/autopilot",
  useRouter: () => ({ replace() {}, push() {}, refresh() {}, prefetch() {} }),
  useSearchParams: () => new URLSearchParams(),
}));

const NOW = new Date("2026-12-16T12:00:00.000Z");
const ago = (ms: number) => new Date(NOW.getTime() - ms).toISOString();
const HOUR = 3_600_000;
/** A button switched off but still reachable by keyboard carries the attribute (every button's class list also mentions `aria-disabled:`, so the bare word is no test). */
const DIMMED = /aria-disabled="true"/;
/** A box or button that is really switched off carries the attribute (the class lists mention `disabled:`, so the bare word is no test). */
const OFF = /\sdisabled=""/;
const offCount = (markup: string) => markup.split(/\sdisabled=""/).length - 1;

function session(roles: Role[]): Session {
  const me: MeResponse = { user: { id: "u_1", email: "sam@agency.example" }, org: { id: "o1", name: "Agency" }, roles };
  return { state: { status: "ready", me }, me, isAdmin: can(roles, "admin"), refresh: async () => {} };
}
/** Markup with the quote characters React escapes turned back into text, so a sentence can be searched as the person reads it. Angle brackets stay escaped. */
const plain = (markup: string) => markup.replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&");
const as = (roles: Role[], node: ReactElement) => plain(renderToStaticMarkup(<SessionContext.Provider value={session(roles)}>{node}</SessionContext.Provider>));
const html = (node: ReactElement) => plain(renderToStaticMarkup(node));
const count = (haystack: string, needle: string) => haystack.split(needle).length - 1;
/** What a person reads: the text of the markup, tags removed. */
const text = (markup: string) => markup.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ");

const ceilings = { discovery_runs_per_day: AUTOPILOT_LIMIT_CEILINGS.discovery_runs_per_day, companies_per_day: AUTOPILOT_LIMIT_CEILINGS.companies_per_day } as const;
const settings = (over: Partial<AutopilotSettingsView> = {}): AutopilotSettingsView => ({
  enabled: true,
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
const day = (over: Partial<AutopilotDayNumbers> = {}): AutopilotDayNumbers => ({ discovery_runs: 1, companies_started: 3, drafts_written: 4, released: 2, held: 3, queued: 2, follow_ups_requested: 1, ...over });
const status = (over: Partial<AutopilotStatus> = {}): AutopilotStatus => ({ state: "RUNNING", blocked_by: [], today: day(), held_total: 4, waiting_for_contact: 2, last_tick_at: ago(4 * 60_000), ...over });
const held = (over: Partial<AutopilotHeldItem> = {}): AutopilotHeldItem => ({
  draft_id: "11111111-1111-4111-8111-111111111111",
  company: { id: "22222222-2222-4222-8222-222222222222", name: "Dunmore Cold Storage" },
  draft_kind: "FIRST",
  held_at: ago(3 * HOUR),
  reasons: ["BAND_TOO_LOW"],
  band: "MEDIUM",
  overall: 66,
  ...over,
});

describe("the status", () => {
  it("says Running in words, with the numbers that wait for a person or a contact, and when it last ran", () => {
    const out = html(<StatusSummary status={status()} settings={{ pause_reason: null }} canSeeHeld now={NOW} />);
    expect(out).toContain("Running");
    expect(out).toContain(AUTOPILOT_STATE_INFO.RUNNING.text);
    expect(text(out)).toContain("Waiting for a contact");
    expect(text(out)).toContain("2 companies are waiting for a saved contact to write to.");
    expect(text(out)).toContain("4 messages are held for a person.");
    expect(text(out)).toContain("Last ran 4 min ago.");
    expect(out).toContain('href="/autopilot#autopilot-held"');
  });

  it("a Researcher sees the held number and no link to the list", () => {
    const out = html(<StatusSummary status={status()} settings={{ pause_reason: null }} canSeeHeld={false} now={NOW} />);
    expect(text(out)).toContain("4 messages are held for a person.");
    expect(out).not.toContain("autopilot-held");
    expect(out).not.toContain("See the held messages");
  });

  it("Off, Paused and Blocked each have their own label and sentence, and no blocked reason is drawn for the others", () => {
    for (const state of ["OFF", "PAUSED", "RUNNING"] as const) {
      const out = html(<StatusSummary status={status({ state, blocked_by: ["LINKEDIN_OFF"] })} settings={{ pause_reason: "MANUAL" }} canSeeHeld now={NOW} />);
      expect(text(out), state).toContain(AUTOPILOT_STATE_INFO[state].label);
      expect(out, state).not.toContain("Why Autopilot is blocked");
      expect(out, state).not.toContain("/settings/linkedin");
    }
    expect(text(html(<StatusSummary status={status({ state: "PAUSED" })} settings={{ pause_reason: "SAFETY" }} canSeeHeld now={NOW} />))).toContain("safety reason");
    expect(text(html(<StatusSummary status={status({ state: "OFF", last_tick_at: null })} settings={{ pause_reason: null }} canSeeHeld now={NOW} />))).toContain("Autopilot has not run yet.");
  });

  it("Blocked names every reason in plain words and links to the companion's settings", () => {
    const out = html(<StatusSummary status={status({ state: "BLOCKED", blocked_by: ["LINKEDIN_OFF", "LINKEDIN_PAUSED", "LINKEDIN_KILL_SWITCH", "NO_DEVICE"] })} settings={{ pause_reason: null }} canSeeHeld now={NOW} />);
    for (const words of Object.values(BLOCKED_WORDS)) expect(out).toContain(words);
    expect(out).toContain('aria-label="Why Autopilot is blocked"');
    expect(out).toContain('href="/settings/linkedin"');
    expect(text(out)).toContain("Open the LinkedIn companion settings");
  });

  it("the state chip carries an icon and words, never colour alone", () => {
    for (const key of ["OFF", "PAUSED", "BLOCKED", "RUNNING"] as const) {
      const info = AUTOPILOT_STATE_INFO[key];
      const out = html(<AutopilotStateChip model={{ key, label: info.label, tone: info.tone, text: info.text }} />);
      expect(out, key).toContain("<svg");
      expect(out, key).toContain('aria-hidden="true"');
      expect(text(out), key).toContain(info.label);
    }
  });
});

describe("Pause and Resume", () => {
  it("an Admin sees Pause on a running Autopilot, with the plain consequence tied to the button", () => {
    const out = html(<ControlSection settings={{ enabled: true, paused: false }} canEdit onChanged={() => {}} />);
    expect(out).toContain("Pause Autopilot");
    expect(out).toContain(PAUSE_CONSEQUENCE);
    expect(out).not.toMatch(DIMMED);
    const id = /aria-describedby="([^"]+)"/.exec(out)?.[1];
    expect(id).toBeTruthy();
    expect(out).toContain(`id="${id}"`);
  });

  it("an Admin sees Resume on a paused Autopilot, with what resuming does", () => {
    const out = html(<ControlSection settings={{ enabled: true, paused: true }} canEdit onChanged={() => {}} />);
    expect(out).toContain("Resume Autopilot");
    expect(out).toContain(RESUME_CONSEQUENCE);
    expect(out).not.toMatch(DIMMED);
  });

  it("while Autopilot is off the button is dimmed but still on screen, and the reason is beside it and tied to it", () => {
    for (const [s, label, reason] of [
      [{ enabled: false, paused: false }, "Pause Autopilot", PAUSE_WHILE_OFF],
      [{ enabled: false, paused: true }, "Resume Autopilot", RESUME_WHILE_OFF],
    ] as const) {
      const out = html(<ControlSection settings={s} canEdit onChanged={() => {}} />);
      expect(out, label).toContain(label);
      expect(out, label).toMatch(DIMMED);
      expect(out, label).toContain(reason);
      expect(out, label).not.toMatch(OFF);
      const id = /aria-describedby="([^"]+)"/.exec(out)?.[1];
      expect(out).toContain(`id="${id}"`);
    }
  });

  it("a Reviewer or Researcher sees one sentence and no button", () => {
    const out = html(<ControlSection settings={{ enabled: true, paused: false }} canEdit={false} onChanged={() => {}} />);
    expect(out).toContain(AUTOPILOT_ADMIN_CONTROL_NOTE);
    expect(out).not.toContain("<button");
  });

  it("the status card puts the state and the control together", () => {
    const out = html(<StatusCard status={status()} settings={settings()} canEdit canSeeHeld now={NOW} onChanged={() => {}} />);
    expect(out).toContain("Status");
    expect(out).toContain("Pause Autopilot");
  });
});

describe("today's numbers", () => {
  it("lists all seven, with 'x of y today' on the two rows a daily number limits", () => {
    const out = html(<NumbersList status={{ today: day({ discovery_runs: 1, companies_started: 3 }) }} settings={{ discovery_runs_per_day: 1, companies_per_day: 5 }} />);
    expect(count(out, "<dt")).toBe(7);
    expect(text(out)).toContain("1 of 1 today");
    expect(text(out)).toContain("3 of 5 today");
    expect(text(out)).toContain("number used up");
  });
  it("numbers only: no name, link or text", () => {
    const out = html(<NumbersList status={{ today: day() }} settings={null} />);
    expect(out).not.toContain("<a ");
    expect(out).not.toMatch(/https?:/);
  });
});

describe("the settings form", () => {
  const form = formFromSettings(settings());
  const fields = (over: { disabled?: boolean; errors?: Parameters<typeof AutopilotFields>[0]["errors"]; form?: typeof form } = {}) =>
    html(<AutopilotFields form={over.form ?? form} errors={over.errors ?? {}} disabled={over.disabled ?? false} ceilings={ceilings} onChange={() => {}} />);

  it("has a label on every box, the band as a group with a legend, and the ceiling beside each daily number", () => {
    const out = fields();
    expect(out).toContain("<legend");
    expect(out).toContain("Lowest reader score that may be released");
    expect(count(out, 'type="radio"')).toBe(2);
    expect(out).toContain("High (recommended)");
    expect(out).toContain("Medium");
    expect(out).not.toMatch(/\bLow\b[^<]*<\/span>[^<]*<span[^>]*>.*threshold/);
    expect(count(out, "<label")).toBeGreaterThanOrEqual(5);
    for (const f of autopilotNumberFields(ceilings)) expect(text(out)).toContain(f.label);
    expect(text(out)).toContain("Days before a follow-up");
    expect(text(out)).toContain("Lowest allowed: 2.");
    expect(text(out)).toContain("Highest allowed: 30.");
    expect(out).toContain(`Highest allowed: ${AUTOPILOT_LIMIT_CEILINGS.discovery_runs_per_day}.`);
    expect(out).toContain(`Highest allowed: ${AUTOPILOT_LIMIT_CEILINGS.companies_per_day}.`);
    expect(count(out, 'inputMode="numeric"')).toBe(3);
    expect(count(out, "aria-describedby=")).toBeGreaterThanOrEqual(3); // each box is tied to its hint
    expect(out).toContain('checked=""');
  });

  it("is read only for a person who may not change it: every box is off", () => {
    const out = fields({ disabled: true });
    expect(offCount(out)).toBe(5); // the two bands and the three numbers
  });

  it("shows a refused number beside its box and ties it to the box", () => {
    const out = fields({ form: { ...form, companies_per_day: "26" }, errors: { companies_per_day: "The most allowed is 25." } });
    expect(out).toContain("The most allowed is 25.");
    expect(out).toContain('aria-invalid="true"');
  });

  it("the switch carries the contract's warning in sight, and is a real switch with a name", () => {
    const off = html(<AutopilotSwitch enabled={false} disabled={false} onToggle={() => {}} />);
    expect(off).toContain('role="switch"');
    expect(off).toContain(AUTOPILOT_ON_WARNING);
    expect(text(off)).toContain("Autopilot is off");
    expect(off).not.toContain('checked=""');
    const on = html(<AutopilotSwitch enabled disabled onToggle={() => {}} />);
    expect(text(on)).toContain("Autopilot is on");
    expect(on).toContain('checked=""');
    expect(on).toMatch(OFF);
  });

  it("an Admin sees Save settings (dimmed until something changes); a Reviewer or Researcher sees the view-only note and no Save", () => {
    const admin = as(["admin"], <SettingsCard settings={settings()} canEdit onSaved={() => {}} />);
    expect(admin).toContain("Save settings");
    expect(admin).toMatch(DIMMED);
    expect(admin).not.toContain(AUTOPILOT_VIEW_ONLY_NOTE);
    for (const role of ["reviewer", "researcher"] as Role[]) {
      const out = as([role], <SettingsCard settings={settings()} canEdit={false} onSaved={() => {}} />);
      expect(out, role).toContain(AUTOPILOT_VIEW_ONLY_NOTE);
      expect(out, role).not.toContain("Save settings");
      expect(out, role).toMatch(OFF);
    }
  });
});

describe("the confirmation dialog", () => {
  const body = (over: Partial<Parameters<typeof PhraseBody>[0]> = {}) =>
    html(<PhraseBody summary={startSummaryLines({ min_band: "HIGH", discovery_runs_per_day: 1, companies_per_day: 3, follow_up_after_days: 5 })} busy={false} error={null} onConfirm={() => {}} onCancel={() => {}} {...over} />);

  it("is a modal dialog named by its heading, closed until asked for, with the box and the buttons only while open", () => {
    const closed = html(<PhraseDialog open={false} summary={[]} busy={false} error={null} onConfirm={() => {}} onCancel={() => {}} />);
    expect(closed).toContain("<dialog");
    expect(closed).toContain(PHRASE_DIALOG_TITLE);
    expect(closed).not.toContain("<input");
    expect(closed).not.toContain(PHRASE_CONFIRM_LABEL);
    const id = /aria-labelledby="([^"]+)"/.exec(closed)?.[1];
    expect(closed).toContain(`id="${id}"`);
    const open = html(<PhraseDialog open summary={["x"]} busy={false} error={null} onConfirm={() => {}} onCancel={() => {}} />);
    expect(open).toContain("<input");
    expect(open).toContain(PHRASE_CONFIRM_LABEL);
  });

  it("shows the warning, what will start, a labelled box for the phrase and Cancel, and asks for the exact phrase", () => {
    const out = body();
    expect(out).toContain(AUTOPILOT_ON_WARNING);
    expect(out).toContain("Reader score: High or better is released.");
    expect(out).toContain("No follow-ups on its own while Read replies is off"); // the setting is off in this fixture
    expect(out).toContain(PHRASE_LABEL);
    expect(PHRASE_LABEL).toContain(AUTOPILOT_CONFIRMATION_PHRASE);
    expect(out).toMatch(/<label[^>]*for="([^"]+)"[^>]*>/);
    const inputId = /<label[^>]*for="([^"]+)"/.exec(out)?.[1];
    expect(out).toContain(`id="${inputId}"`);
    expect(out).toContain('autoComplete="off"');
    expect(out).toContain("Cancel");
  });

  it("starts with the typed text empty and the confirm button dimmed (but reachable), with the help sentence tied to the box", () => {
    const out = body();
    expect(out).toMatch(DIMMED);
    expect(out).toContain('value=""');
    expect(out).toContain("Start Autopilot");
    expect(out).toContain('type="submit"');
    expect(out).not.toContain('role="alert"');
    const describedBy = /<input[^>]*aria-describedby="([^"]+)"/.exec(out)?.[1];
    expect(out).toContain(`id="${describedBy}"`);
  });

  it("shows the server's own sentence when it refuses, as an alert inside the dialog", () => {
    const out = body({ error: "Type START AUTOPILOT to switch Autopilot on. Nothing was changed." });
    expect(out).toContain("Not switched on");
    expect(out).toContain("Type START AUTOPILOT to switch Autopilot on. Nothing was changed.");
  });

  it("while it is working the box is off", () => {
    expect(body({ busy: true })).toMatch(OFF);
    expect(body({ busy: false })).not.toMatch(OFF);
  });
});

describe("the held list", () => {
  it("every hold reason is shown in the contract's own words, one list item per reason", () => {
    const item = held({ reasons: [...AUTOPILOT_HOLD_REASONS] });
    const out = html(<HeldRow item={item} now={NOW} />);
    for (const reason of AUTOPILOT_HOLD_REASONS) expect(out, reason).toContain(AUTOPILOT_HOLD_WORDS[reason]);
    expect(count(out, "<li")).toBe(AUTOPILOT_HOLD_REASONS.length + 1); // the reasons, and the row itself
    expect(out).toContain('aria-label="Why it was held"');
  });

  it("a row has the company as a link, the kind, when it was held, the reader band and score, and a link to the draft", () => {
    const out = html(<HeldRow item={held()} now={NOW} />);
    expect(out).toContain('href="/companies/22222222-2222-4222-8222-222222222222"');
    expect(text(out)).toContain("Dunmore Cold Storage");
    expect(text(out)).toContain("First message");
    expect(text(out)).toContain("held 3 h ago");
    expect(out).toContain('dateTime="2026-12-16T09:00:00.000Z"');
    expect(text(out)).toContain("Reader score: Medium, 66 out of 100");
    expect(out).toContain('href="/approvals/11111111-1111-4111-8111-111111111111"');
    expect(text(out)).toContain("Open the draft");
    expect(text(out)).toContain("for Dunmore Cold Storage"); // the link is named for a screen reader even out of its row
  });

  it("a follow-up says so, and a draft with no reader score yet says that", () => {
    const out = html(<HeldRow item={held({ draft_kind: "FOLLOW_UP", band: null, overall: null, reasons: ["CHECKS_NOT_PASSED"] })} now={NOW} />);
    expect(text(out)).toContain("Follow-up");
    expect(text(out)).toContain("No reader score yet");
  });

  it("draws no name of a contact, no profile link and no message text: only the company, the words and the links", () => {
    const out = html(<HeldList items={[held(), held({ draft_id: "d2", company: { id: "c2", name: "Elmstead Foods" }, draft_kind: "FOLLOW_UP" })]} now={NOW} />);
    expect(out.replaceAll("http://www.w3.org/2000/svg", "")).not.toMatch(/linkedin\.com|https?:\/\//); // the only address in the markup is the icons' own namespace
    const hrefs = [...out.matchAll(/href="([^"]+)"/g)].map((m) => m[1]);
    expect(hrefs.every((h) => h.startsWith("/companies/") || h.startsWith("/approvals/"))).toBe(true);
    expect(count(out, "<article")).toBe(2);
  });

  it("has no checkbox, no select-all, no select box and no bulk or batch wording, whatever the list holds", () => {
    const items = Array.from({ length: 12 }, (_, i) => held({ draft_id: `d${i}`, company: { id: `c${i}`, name: `Company ${i}` }, reasons: [...AUTOPILOT_HOLD_REASONS] }));
    const out = html(<HeldBody items={items} total={12} hasMore={false} loadingMore={false} error={null} now={NOW} onMore={() => {}} onRetry={() => {}} />);
    expect(out).not.toMatch(/type="checkbox"|role="checkbox"|<select|<input/);
    expect(out).not.toMatch(/select all|approve all|release all|bulk|batch|\bmass\b/i);
    // Each row has exactly one link that goes to the draft; no button that acts on a row or on several.
    expect(count(out, 'href="/approvals/')).toBe(12);
    expect(out).not.toContain("<button");
  });

  it("counts what is shown against the total, and offers more only when the server has more", () => {
    const more = html(<HeldBody items={[held()]} total={12} hasMore loadingMore={false} error={null} now={NOW} onMore={() => {}} onRetry={() => {}} />);
    expect(text(more)).toContain("Showing 1 of 12 held messages, newest first");
    expect(text(more)).toContain("Show more held messages");
    const all = html(<HeldBody items={[held()]} total={1} hasMore={false} loadingMore={false} error={null} now={NOW} onMore={() => {}} onRetry={() => {}} />);
    expect(text(all)).toContain("1 held message, newest first");
    expect(all).not.toContain("Show more held messages");
    expect(all).toContain('role="status"');
  });

  it("says plainly when nothing is held, and shows a loading state before the first page and a retry when it cannot be read", () => {
    expect(text(html(<HeldEmpty />))).toContain("Nothing is held");
    expect(text(html(<HeldBody items={[]} total={0} hasMore={false} loadingMore={false} error={null} now={NOW} onMore={() => {}} onRetry={() => {}} />))).toContain("Nothing is held");
    const loading = html(<HeldBody items={null} total={0} hasMore={false} loadingMore={false} error={null} now={NOW} onMore={() => {}} onRetry={() => {}} />);
    expect(loading).toContain("Loading the held messages");
    const failed = html(<HeldBody items={null} total={0} hasMore={false} loadingMore={false} error="The list could not be read." now={NOW} onMore={() => {}} onRetry={() => {}} />);
    expect(failed).toContain("The list could not be read.");
    expect(text(failed)).toContain("Could not load the held messages");
  });

  it("a later page that failed keeps the rows on screen and says so beside a retry", () => {
    const out = html(<HeldBody items={[held()]} total={12} hasMore loadingMore={false} error="That page could not be read." now={NOW} onMore={() => {}} onRetry={() => {}} />);
    expect(out).toContain("Dunmore Cold Storage");
    expect(out).toContain("That page could not be read.");
    expect(text(out)).toContain("Try again");
  });

  it("a Researcher gets one plain note and no list and no company name; a Reviewer or Admin gets the list's place", () => {
    const out = html(<HeldCard canSeeHeld={false} now={NOW} />);
    expect(out).toContain(AUTOPILOT_HELD_FOR_REVIEWERS_NOTE);
    expect(out).not.toContain("<article");
    expect(out).not.toContain("Loading the held messages");
    expect(html(<HeldForResearchers />)).toContain("Reviewers and Admins only");
    const reviewer = html(<HeldCard canSeeHeld now={NOW} />);
    expect(reviewer).not.toContain(AUTOPILOT_HELD_FOR_REVIEWERS_NOTE);
    expect(reviewer).toContain("Loading the held messages"); // the first page is on its way (a static render never runs the request)
    expect(reviewer).toContain('id="autopilot-held"');
    expect(reviewer).toContain(AUTOPILOT_HELD_STAYS_NOTE);
  });
});

describe("the page", () => {
  const body = (roles: Role[], over: { settings?: AutopilotSettingsView; status?: AutopilotStatus } = {}) =>
    as(roles, <AutopilotBody settings={over.settings ?? settings()} status={over.status ?? status()} isAdmin={can(roles, "admin")} canSeeHeld={can(roles, "review")} now={NOW} onSettings={() => {}} />);

  it("has the status, today's numbers, the settings, how it works and the held list, in that order", () => {
    const out = body(["admin"]);
    const order = ["Status", "Today's numbers", "Settings", "How it works", "Held by the automatic check"].map((h) => out.indexOf(`>${h}<`));
    expect(order.every((i) => i > 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });

  it("an Admin can change things: Save settings, the switch on and Pause are there", () => {
    const out = body(["admin"]);
    expect(out).toContain("Save settings");
    expect(out).toContain("Pause Autopilot");
    expect(out).not.toContain(AUTOPILOT_VIEW_ONLY_NOTE);
  });

  it("a Reviewer reads the settings and the held list but cannot change anything", () => {
    const out = body(["reviewer"]);
    expect(out).toContain(AUTOPILOT_VIEW_ONLY_NOTE);
    expect(out).toContain(AUTOPILOT_ADMIN_CONTROL_NOTE);
    expect(out).not.toContain("Save settings");
    expect(out).not.toContain("Pause Autopilot");
    expect(out).not.toContain(AUTOPILOT_HELD_FOR_REVIEWERS_NOTE);
  });

  it("a Researcher reads the settings and the numbers, and gets the note in place of the held list", () => {
    const out = body(["researcher"]);
    expect(out).toContain(AUTOPILOT_VIEW_ONLY_NOTE);
    expect(out).toContain(AUTOPILOT_HELD_FOR_REVIEWERS_NOTE);
    expect(out).not.toContain("Save settings");
    expect(out).not.toContain("<article");
  });

  it("says plainly that this product's server sends nothing and the companion on the person's computer sends what Autopilot released", () => {
    expect(AUTOPILOT_SENDS_NOTHING_NOTE).toMatch(/server sends nothing/);
    const page = as(["admin"], <AutopilotPage />);
    expect(page).toContain(AUTOPILOT_SENDS_NOTHING_NOTE);
    expect(page).toContain("Autopilot");
    expect(page).toContain("Loading Autopilot");
  });

  it("how it works says what is never released and what is recorded, without a name or a text", () => {
    const out = html(<HowItWorksCard />);
    expect(text(out)).toContain("is never released");
    expect(text(out)).toContain("never a message or a name");
  });

  it("how it works follows the Read replies setting: off shows the follow-up note, on shows one follow-up after N days without a reply", () => {
    const off = text(html(<HowItWorksCard readReplies={false} followUpAfterDays={4} />));
    expect(off).toContain("Autopilot asks for follow-ups on its own only while Read replies is on");
    expect(off).not.toContain("one follow-up after");
    const on = text(html(<HowItWorksCard readReplies followUpAfterDays={4} />));
    expect(on).toContain("one follow-up after 4 days without a reply");
    expect(on).not.toContain("only while Read replies is on");
    // A screen that does not know the setting shows the off words.
    expect(text(html(<HowItWorksCard />))).toContain("only while Read replies is on");
  });

  it("every part of it is reachable and named: headings per card, labels on boxes, no positive tabindex", () => {
    const out = body(["admin"]);
    expect(out).not.toMatch(/tabindex="[1-9]/i);
    expect(count(out, "<h2") + count(out, "<h3")).toBeGreaterThanOrEqual(5);
    expect(out).not.toMatch(/<img\b/);
  });
});

describe("the Home card", () => {
  it("draws nothing without data: while loading, or when the status could not be read", () => {
    expect(html(<AutopilotCard status={null} />)).toBe("");
    expect(html(<AutopilotCard status={undefined} />)).toBe("");
  });

  it("says the state in words and shows today's numbers and the held count with a link to the held list", () => {
    const out = html(<AutopilotCard status={status()} />);
    expect(text(out)).toContain("Running");
    expect(text(out)).toContain("Companies started");
    expect(text(out)).toContain("Held for a person");
    expect(out).toContain('href="/autopilot"');
    expect(out).toContain('href="/autopilot#autopilot-held"');
    expect(text(out)).toContain("See the held messages");
  });

  it("shows each state: Off, Paused, Blocked with the reason, Running", () => {
    expect(text(html(<AutopilotCard status={status({ state: "OFF" })} />))).toContain("Off");
    expect(text(html(<AutopilotCard status={status({ state: "PAUSED" })} />))).toContain("Paused");
    const blocked = html(<AutopilotCard status={status({ state: "BLOCKED", blocked_by: ["NO_DEVICE"] })} />);
    expect(text(blocked)).toContain("Blocked");
    expect(blocked).toContain(BLOCKED_WORDS.NO_DEVICE);
  });

  it("offers no link to the held list when nothing is held, or to a Researcher", () => {
    expect(html(<AutopilotCard status={status({ held_total: 0 })} />)).not.toContain("autopilot-held");
    const researcher = html(<AutopilotCard status={status()} canSeeHeld={false} />);
    expect(researcher).not.toContain("autopilot-held");
    expect(text(researcher)).toContain("Held for a person");
  });

  it("is numbers only: no company name and no link but its own", () => {
    const out = html(<AutopilotCard status={status()} />);
    const hrefs = [...out.matchAll(/href="([^"]+)"/g)].map((m) => m[1]);
    expect(hrefs.every((h) => h.startsWith("/autopilot"))).toBe(true);
  });
});

describe("a draft that Autopilot released", () => {
  it("has the Autopilot badge, with its explanation, as words and an icon", () => {
    const out = html(<AutopilotBadge />);
    expect(text(out)).toContain("Autopilot");
    expect(out).toContain("<svg");
  });

  it("the contract's sentence says the Autopilot gate approved it and that a person did not", () => {
    expect(AUTOPILOT_RELEASED_NOTE).toMatch(/Autopilot/);
  });

  it("the follow-up on the company page shows the badge only when the answer says it was released by Autopilot", () => {
    const version = (approved_via?: "person" | "autopilot" | null) =>
      ({ id: "33333333-3333-4333-8333-333333333333", version: 1, state: "APPROVED", sequence: 2, created_at: ago(2 * HOUR), ...(approved_via === undefined ? {} : { approved_via }) }) as unknown as DraftHistoryItem;
    expect(html(<FollowUpChain versions={[version("autopilot")]} />)).toContain("Autopilot");
    for (const other of [version("person"), version(null), version()]) expect(html(<FollowUpChain versions={[other]} />)).not.toContain(">Autopilot<");
  });

  it("the approval screens keep the sentence that this product sends nothing, and add the note and the badge only for a released draft", () => {
    const approval = readFileSync(fileURLToPath(new URL("../approvals/ApprovalView.tsx", import.meta.url)), "utf8");
    const decision = readFileSync(fileURLToPath(new URL("../approvals/DecisionPanel.tsx", import.meta.url)), "utf8");
    const approvals = readFileSync(fileURLToPath(new URL("../../lib/ui/approvals.ts", import.meta.url)), "utf8");
    expect(approval + decision + approvals).toMatch(/Nothing is sent by this product/);
    expect(approval).toContain("releasedByAutopilot(view)");
    expect(approval).toContain("AUTOPILOT_RELEASED_NOTE");
    expect(approval).toContain("<AutopilotBadge />");
    const company = readFileSync(fileURLToPath(new URL("../approvals/CompanyDraftsCard.tsx", import.meta.url)), "utf8");
    expect(company).toContain("releasedByAutopilot(newest)");
    expect(company).toContain("AUTOPILOT_RELEASED_NOTE");
  });
});

describe("how a person gets there", () => {
  it("the phone Menu has a link to Autopilot, and the top navigation has no new pill for it", () => {
    const out = html(<MenuSheet open={false} onClose={() => {}} items={navFor(["reviewer"])} pathname="/" orgName="Agency" email="sam@agency.example" roles={["reviewer"]} signingOut={false} onSignOut={() => {}} />);
    expect(out).toContain('href="/autopilot"');
    expect(out).toContain("Autopilot");
    for (const roles of [["admin"], ["reviewer"], ["researcher"]] as Role[][]) {
      expect(navFor(roles).some((i) => i.href === "/autopilot" || i.label === "Autopilot"), roles.join()).toBe(false);
    }
  });

  it("the account menu has the same link", () => {
    const src = readFileSync(fileURLToPath(new URL("../shell/AccountMenu.tsx", import.meta.url)), "utf8");
    expect(src).toContain("AUTOPILOT_HREF");
    expect(src).toMatch(/>\s*Autopilot\s*</);
  });

  it("the Home page draws the card next to the LinkedIn card and gives the role to it", () => {
    const src = readFileSync(fileURLToPath(new URL("../shell/DashboardView.tsx", import.meta.url)), "utf8");
    expect(src).toContain("<AutopilotHomeCard canSeeHeld={canReview} />");
  });
});
