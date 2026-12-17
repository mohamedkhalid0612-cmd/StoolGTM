/**
 * The people and replies part of the Autopilot screens (CR-018 phases F2 to F4), drawn to static markup (react-dom/server; the project has no browser test environment): the three switches,
 * the Answer switch greyed with its reason until Read replies is on and there is a link, the booking link box (label, the contract's sentence, Remove, the refusal in words, the saved link),
 * the settings card that carries it, the new status figures and day sentences, the Home card's two new figures and its link to the Replies page, and the held list's "Answer to a reply".
 * Numbers only on the status, Home and held list: no name, no reply text. Owner: WS-FE.
 */
import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { ReactElement } from "react";
import { AUTOPILOT_DEFAULTS, AUTOPILOT_FOLLOW_UPS_WAIT_NOTE, AUTOPILOT_HOLD_WORDS, AUTOPILOT_LIMIT_CEILINGS, type AutopilotDayNumbers, type AutopilotHeldItem, type AutopilotSettingsView, type AutopilotStatus } from "@/lib/contracts/autopilot";
import { BOOKING_LINK_MESSAGE } from "@/lib/contracts/meetings";
import type { MeResponse } from "@/lib/contracts/org";
import type { Role } from "@/lib/contracts/status";
import { AUTOPILOT_PEOPLE_WARNING, FOLLOW_UP_HINT_NOT_READING, FOLLOW_UP_HINT_READING, PEOPLE_SWITCHES, type AutopilotPeopleForm } from "@/lib/ui/autopilot";
import { can } from "@/lib/ui/permissions";
import { AutopilotCard } from "@/components/dashboard/AutopilotCard";
import { SessionContext, type Session } from "@/components/shell/SessionProvider";
import { AutopilotBody } from "./AutopilotView";
import { HeldRow } from "./HeldCard";
import { PeopleFields } from "./PeopleFields";
import { SettingsCard } from "./SettingsCard";
import { NumbersList, StatusSummary } from "./StatusCards";

vi.mock("next/navigation", () => ({
  usePathname: () => "/autopilot",
  useRouter: () => ({ replace() {}, push() {}, refresh() {}, prefetch() {} }),
  useSearchParams: () => new URLSearchParams(),
}));

const NOW = new Date("2026-12-16T12:00:00.000Z");
const ago = (ms: number) => new Date(NOW.getTime() - ms).toISOString();
const HOUR = 3_600_000;
const LINK = "https://cal.com/sample-agency/intro";
/** A box that is really switched off carries the attribute (the class lists mention `disabled:`, so the bare word is no test). */
const offCount = (markup: string) => markup.split(/\sdisabled=""/).length - 1;

function session(roles: Role[]): Session {
  const me: MeResponse = { user: { id: "u_1", email: "sam@agency.example" }, org: { id: "o1", name: "Agency" }, roles };
  return { state: { status: "ready", me }, me, isAdmin: can(roles, "admin"), refresh: async () => {} };
}
const plain = (markup: string) => markup.replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&");
const as = (roles: Role[], node: ReactElement) => plain(renderToStaticMarkup(<SessionContext.Provider value={session(roles)}>{node}</SessionContext.Provider>));
const html = (node: ReactElement) => plain(renderToStaticMarkup(node));
const text = (markup: string) => markup.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ");
const count = (haystack: string, needle: string) => haystack.split(needle).length - 1;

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
const people = (over: Partial<AutopilotPeopleForm> = {}): AutopilotPeopleForm => ({ find_contacts: false, read_replies: false, answer_replies: false, booking_link: "", ...over });
const held = (over: Partial<AutopilotHeldItem> = {}): AutopilotHeldItem => ({
  draft_id: "11111111-1111-4111-8111-111111111111",
  company: { id: "22222222-2222-4222-8222-222222222222", name: "Kestrel Freight" },
  draft_kind: "REPLY",
  held_at: ago(3 * HOUR),
  reasons: ["CHECKS_NOT_PASSED", "NO_BOOKING_LINK"],
  band: null,
  overall: null,
  ...over,
});

const fields = (p: AutopilotPeopleForm, over: { errors?: Parameters<typeof PeopleFields>[0]["errors"]; disabled?: boolean; savedLink?: string | null } = {}) =>
  html(<PeopleFields people={p} errors={over.errors ?? {}} disabled={over.disabled ?? false} savedLink={over.savedLink ?? null} onChange={() => {}} />);

describe("the three switches", () => {
  it("are real switches with the plain names and sentences, as a group with a legend", () => {
    const out = fields(people());
    expect(out).toContain("<legend");
    expect(out).toContain("People and replies");
    expect(count(out, 'role="switch"')).toBe(3);
    for (const sw of PEOPLE_SWITCHES) {
      expect(text(out)).toContain(`${sw.label} is off`);
      expect(text(out)).toContain(sw.text);
    }
    expect(text(out)).toContain("Find people on LinkedIn");
    expect(text(out)).toContain("Read replies");
    expect(text(out)).toContain("Answer replies");
  });

  it("each switch is tied to its sentence for a screen reader", () => {
    expect(count(fields(people()), "aria-describedby=")).toBeGreaterThanOrEqual(3);
  });

  it("shows what is on as on", () => {
    const out = fields(people({ find_contacts: true, read_replies: true, answer_replies: true, booking_link: LINK }), { savedLink: LINK });
    expect(text(out)).toContain("Find people on LinkedIn is on");
    expect(text(out)).toContain("Read replies is on");
    expect(text(out)).toContain("Answer replies is on");
    expect(count(out, 'checked=""')).toBe(3);
  });
});

describe("Answer replies is switched off, with its reason, until it can work", () => {
  it("off with Read replies off: the switch is off and the plain reason is beside it", () => {
    const out = fields(people({ booking_link: LINK }));
    expect(text(out)).toContain("Answer replies needs Read replies to be on first.");
    expect(offCount(out)).toBe(1); // only the Answer switch (a link is in the box, so Remove is on)
  });

  it("off with Read replies on and no link: the reason names the booking link", () => {
    const out = fields(people({ read_replies: true }));
    expect(text(out)).toContain("Answer replies needs your booking link. Add it in the box below first.");
    // Only the Answer switch and the Remove button (nothing to remove) are off.
    expect(offCount(out)).toBe(2);
  });

  it("no reason and no off switch when both are there", () => {
    const out = fields(people({ read_replies: true, booking_link: LINK }));
    expect(text(out)).not.toContain("Answer replies needs");
    expect(offCount(out)).toBe(0);
  });

  it("a read-only screen switches every box off and shows no reason", () => {
    const out = fields(people({ read_replies: true, answer_replies: true, booking_link: LINK }), { disabled: true });
    expect(offCount(out)).toBe(5); // three switches, the box and Remove
  });
});

describe("the booking link box", () => {
  it("has a label, the contract's sentence about what a link must look like, a box and a Remove button", () => {
    const out = fields(people({ booking_link: LINK }), { savedLink: LINK });
    expect(out).toContain("Your booking link");
    expect(out).toContain(BOOKING_LINK_MESSAGE);
    expect(out).toContain('inputMode="url"');
    expect(out).toContain(`value="${LINK}"`);
    expect(out).toContain("Remove");
    expect(out).toContain('aria-label="Remove the booking link"');
    expect(text(out)).toContain(`Saved link: ${LINK}`);
  });

  it("says so when no link is saved, and Remove has nothing to remove", () => {
    const out = fields(people());
    expect(text(out)).toContain("No booking link is saved.");
    expect(out).toMatch(/<button[^>]*disabled=""[^>]*aria-label="Remove the booking link"|<button[^>]*aria-label="Remove the booking link"[^>]*disabled=""/);
  });

  it("a refused link shows the contract's sentence next to the box and marks the box invalid", () => {
    const out = fields(people({ booking_link: "http://cal.com/x" }), { errors: { booking_link: BOOKING_LINK_MESSAGE } });
    expect(out).toContain('aria-invalid="true"');
    expect(out).toContain('role="alert"');
    expect(count(out, BOOKING_LINK_MESSAGE)).toBe(2); // the help line and the refusal
  });

  it("a refusal of the Answer switch is shown beside it", () => {
    const out = fields(people({ answer_replies: true }), { errors: { answer_replies: "Add your booking link first. Autopilot shares it in its answers." } });
    expect(out).toContain("Add your booking link first. Autopilot shares it in its answers.");
  });

  it("the words have no em dash or en dash", () => {
    expect(text(fields(people({ read_replies: true }))) + AUTOPILOT_PEOPLE_WARNING).not.toMatch(/[–—]/);
  });
});

describe("the settings card", () => {
  it("carries the people part for an Admin, with the short notice under the Autopilot switch", () => {
    const out = as(["admin"], <SettingsCard settings={settings({ find_contacts: true, booking_link: LINK })} canEdit onSaved={() => {}} />);
    expect(out).toContain("People and replies");
    expect(out).toContain("Your booking link");
    expect(out).toContain(AUTOPILOT_PEOPLE_WARNING);
    expect(count(out, 'role="switch"')).toBe(4); // Autopilot and the three
    expect(text(out)).toContain("Find people on LinkedIn is on");
    expect(text(out)).toContain(`Saved link: ${LINK}`);
  });

  it("the words about follow-ups follow the Read replies setting: under the box and in 'How it works' (on: one follow-up after N days; off: the note)", () => {
    const off = as(["admin"], <SettingsCard settings={settings({ read_replies: false })} canEdit onSaved={() => {}} />);
    expect(text(off)).toContain(FOLLOW_UP_HINT_NOT_READING);
    expect(text(off)).not.toContain(FOLLOW_UP_HINT_READING);
    const on = as(["admin"], <SettingsCard settings={settings({ find_contacts: true, read_replies: true })} canEdit onSaved={() => {}} />);
    expect(text(on)).toContain(FOLLOW_UP_HINT_READING);
    expect(text(on)).not.toContain(FOLLOW_UP_HINT_NOT_READING);
    const page = (read: boolean) =>
      as(["admin"], <AutopilotBody settings={settings({ read_replies: read, follow_up_after_days: 6 })} status={status()} isAdmin canSeeHeld now={NOW} onSettings={() => {}} />);
    expect(text(page(true))).toContain("one follow-up after 6 days without a reply");
    expect(text(page(true))).not.toContain(AUTOPILOT_FOLLOW_UPS_WAIT_NOTE);
    expect(text(page(false))).toContain(AUTOPILOT_FOLLOW_UPS_WAIT_NOTE);
  });

  it("an older answer with none of the new fields shows all three off and no link", () => {
    const out = as(["admin"], <SettingsCard settings={settings()} canEdit onSaved={() => {}} />);
    expect(text(out)).toContain("Find people on LinkedIn is off");
    expect(text(out)).toContain("Answer replies is off");
    expect(text(out)).toContain("No booking link is saved.");
  });

  it("a Reviewer or Researcher can read the switches and the link but change nothing", () => {
    for (const role of ["reviewer", "researcher"] as Role[]) {
      const out = as([role], <SettingsCard settings={settings({ read_replies: true, booking_link: LINK })} canEdit={false} onSaved={() => {}} />);
      expect(text(out), role).toContain("Read replies is on");
      expect(out, role).not.toContain("Save settings");
      expect(out, role).toMatch(/\sdisabled=""/);
    }
  });
});

describe("the status and the day's numbers", () => {
  it("show replies waiting for you and meetings booked when the server sent them, with a link to the replies for a Reviewer or Admin", () => {
    const out = html(<StatusSummary status={status({ replies_waiting: 7, meetings_total: 2 })} settings={{ pause_reason: null }} canSeeHeld now={NOW} />);
    expect(text(out)).toContain("Replies waiting for you");
    expect(text(out)).toContain("Meetings booked");
    expect(out).toContain('href="/replies"');
    expect(text(out)).toContain("See the replies");
  });

  it("a Researcher sees the numbers and no link", () => {
    const out = html(<StatusSummary status={status({ replies_waiting: 7, meetings_total: 2 })} settings={{ pause_reason: null }} canSeeHeld={false} now={NOW} />);
    expect(text(out)).toContain("Replies waiting for you");
    expect(out).not.toContain('href="/replies"');
  });

  it("an answer without them draws neither figure (an older server)", () => {
    const out = html(<StatusSummary status={status()} settings={{ pause_reason: null }} canSeeHeld now={NOW} />);
    expect(text(out)).not.toContain("Replies waiting for you");
    expect(text(out)).not.toContain("Meetings booked");
  });

  it("today's numbers add a sentence for each new number the server sent, and none when it sent none", () => {
    const some = html(<NumbersList status={{ today: day({ searches_queued: 3, contacts_found: 1, replies_read: 4, answers_written: 2, handed_over: 1, meetings_booked: 1 }) }} settings={null} />);
    expect(text(some)).toContain("3 people searches were queued for the companion today.");
    expect(text(some)).toContain("1 meeting was booked today.");
    expect(some).toContain('aria-label="People and replies today"');
    expect(count(some, "<dt")).toBe(7); // the seven rows of F1 are unchanged
    const none = html(<NumbersList status={{ today: day() }} settings={null} />);
    expect(none).not.toContain("People and replies today");
  });
});

describe("the Home card", () => {
  it("adds the two figures and a link to the replies for a Reviewer or Admin when replies wait", () => {
    const out = html(<AutopilotCard status={status({ replies_waiting: 3, meetings_total: 1 })} canSeeHeld />);
    expect(text(out)).toContain("Replies waiting for you");
    expect(text(out)).toContain("Meetings booked");
    expect(out).toContain('href="/replies"');
    expect(text(out)).toContain("See the replies waiting for you");
  });

  it("one reply reads in the singular, and no link when none waits or the person is a Researcher", () => {
    expect(text(html(<AutopilotCard status={status({ replies_waiting: 1, meetings_total: 0 })} canSeeHeld />))).toContain("See the reply waiting for you");
    expect(html(<AutopilotCard status={status({ replies_waiting: 0, meetings_total: 0 })} canSeeHeld />)).not.toContain('href="/replies"');
    expect(html(<AutopilotCard status={status({ replies_waiting: 3, meetings_total: 1 })} canSeeHeld={false} />)).not.toContain('href="/replies"');
  });

  it("without the new numbers it is the four figures of F1", () => {
    const out = html(<AutopilotCard status={status()} canSeeHeld />);
    expect(text(out)).not.toContain("Replies waiting for you");
    expect(text(out)).toContain("Held for a person");
  });
});

describe("the held list", () => {
  it("names an answer to a reply, with the contract's words for the two new hold reasons", () => {
    const out = html(<HeldRow item={held({ reasons: ["NO_BOOKING_LINK", "REPLY_TURN_LIMIT"] })} now={NOW} />);
    expect(text(out)).toContain("Answer to a reply");
    expect(text(out)).toContain(AUTOPILOT_HOLD_WORDS.NO_BOOKING_LINK);
    expect(text(out)).toContain(AUTOPILOT_HOLD_WORDS.REPLY_TURN_LIMIT);
    expect(out).toContain('href="/approvals/11111111-1111-4111-8111-111111111111"');
  });

  it("an answer has no reader score, so none is drawn as a made-up number", () => {
    expect(text(html(<HeldRow item={held()} now={NOW} />))).toContain("No reader score yet");
  });

  it("has no checkbox and no button that acts on several", () => {
    const out = html(<HeldRow item={held()} now={NOW} />);
    expect(out).not.toContain('type="checkbox"');
  });
});
