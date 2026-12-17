/**
 * The LinkedIn screens of CR-018 phases F2 to F4, drawn to static markup (react-dom/server; the project has no browser test environment): a task with no contact (the people search of a
 * company, "Look for people at <company>"), the words for the two new task kinds and every new result code, who queued a task when nobody did, the three new limits and their ceilings, the new
 * usage rows, the badges on a contact the companion found, the "Do not contact" tag and its sentence, and the two new buttons ("Find people" and "Check for replies") with their reasons.
 * A Researcher never sees a name. Owner: WS-FE.
 */
import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { ReactElement } from "react";
import { LINKEDIN_LIMIT_CEILINGS, LINKEDIN_LIMIT_DEFAULTS, LINKEDIN_SETTINGS_DEFAULTS, TASK_KINDS, type ContactView, type LinkedinUsage, type TaskView } from "@/lib/contracts/linkedin";
import type { MeResponse } from "@/lib/contracts/org";
import type { Role } from "@/lib/contracts/status";
import {
  CHECK_REPLIES_DO_NOT_CONTACT,
  CHECK_REPLIES_LABEL,
  checkRepliesReason,
  contactBadges,
  CONTACT_BY_AUTOPILOT_LABEL,
  CONTACT_FOUND_LABEL,
  DO_NOT_CONTACT_LABEL,
  DO_NOT_CONTACT_WORDS,
  DONE_WORDS,
  FIND_PEOPLE_LABEL,
  FIND_PEOPLE_NOTE,
  findPeopleReason,
  formFromSettings,
  LIMIT_FIELDS,
  queuedByWords,
  taskReason,
  TASK_KIND_LABEL,
  usageRows,
} from "@/lib/ui/linkedin";
import { can } from "@/lib/ui/permissions";
import { SessionContext, type Session } from "@/components/shell/SessionProvider";
import { ContactRow, ContactsForReviewersCard, FindPeopleControl } from "./LinkedinContactsCard";
import { QueueCards, QueueForResearchers, QueueTable, taskLabel, taskSubject } from "./LinkedinQueueView";
import { SettingsFields } from "./SettingsForm";
import { UsageList } from "./SettingsCards";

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
const DIMMED = /aria-disabled="true"/;

function session(roles: Role[]): Session {
  const me: MeResponse = { user: { id: "u_1", email: "sam@agency.example" }, org: { id: "o1", name: "Agency" }, roles };
  return { state: { status: "ready", me }, me, isAdmin: can(roles, "admin"), refresh: async () => {} };
}
const plain = (markup: string) => markup.replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&");
const as = (roles: Role[], node: ReactElement) => plain(renderToStaticMarkup(<SessionContext.Provider value={session(roles)}>{node}</SessionContext.Provider>));
const html = (node: ReactElement) => plain(renderToStaticMarkup(node));
const count = (haystack: string, needle: string) => haystack.split(needle).length - 1;
const DASHES = /[–—]/;

const contact = (over: Partial<ContactView> = {}): ContactView => ({
  id: uuid(1),
  company_id: uuid(100),
  name: "Maya Okafor",
  profile_url: "https://www.linkedin.com/in/maya-okafor-7a1",
  connection_state: "CONNECTED",
  connection_changed_at: ago(DAY),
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
  draft_id: null,
  draft_version: null,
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
const search = (over: Partial<TaskView> = {}): TaskView => task({ id: uuid(51), kind: "FIND_CONTACTS", contact_id: null, contact_name: null, queued_by: null, company_name: "Oakmere Foods", ...over });

describe("a task with no contact", () => {
  it("a people search reads 'Look for people at <company>' and never 'null'", () => {
    expect(taskSubject({ kind: "FIND_CONTACTS", contact_name: null, company_name: "Oakmere Foods" })).toBe("Look for people at Oakmere Foods");
    expect(taskSubject({ kind: "FIND_CONTACTS", contact_name: null })).toBe("Look for people at this company");
    expect(taskLabel(search())).toBe("Look for people at Oakmere Foods");
  });

  it("a reading task names the contact when it has one, and reads plainly when it has none", () => {
    expect(taskSubject({ kind: "CHECK_REPLY", contact_name: "Elena Cruz" })).toBe("Reading replies for Elena Cruz");
    expect(taskSubject({ kind: "CHECK_REPLY", contact_name: null })).toBe("Reading replies");
    expect(taskLabel(task({ kind: "CHECK_REPLY", contact_name: "Elena Cruz" }))).toBe("Reading replies for Elena Cruz at Brightfield Packaging");
  });

  it("every other kind is still worded as before, and none says null with a missing name", () => {
    expect(taskSubject({ kind: "MESSAGE", contact_name: "A B" })).toBe("Message for A B");
    for (const kind of TASK_KINDS) expect(taskSubject({ kind, contact_name: null, company_name: "X" }), kind).not.toMatch(/null|undefined/);
  });

  it("the queue table and the phone cards draw the search with its company, its kind and who queued it, and never break", () => {
    const tasks = [search(), task({ id: uuid(52), kind: "CHECK_REPLY", queued_by: null }), task({ id: uuid(53), kind: "CHECK_REPLY", contact_name: null, contact_id: null, queued_by: "u_2" })];
    const props = { tasks, now: NOW, meId: "u_1", canCancel: true, cancelling: null, onCancel: () => {} };
    for (const out of [html(<QueueTable {...props} />), html(<QueueCards {...props} />)]) {
      expect(out).toContain("Look for people at Oakmere Foods");
      expect(out).toContain("People search");
      expect(out).toContain("Reading replies");
      expect(out).toContain("by Autopilot");
      expect(out).toContain("by a teammate");
      expect(out).not.toMatch(/null|undefined|u_1|u_2/);
    }
    expect(html(<QueueTable {...props} />)).toContain('aria-label="Cancel: Look for people at Oakmere Foods"');
  });

  it("who queued it: you, a teammate, or Autopilot when nobody did (the system for a connection check)", () => {
    expect(queuedByWords(null, "u_1", "FIND_CONTACTS")).toBe("Autopilot");
    expect(queuedByWords(null, "u_1", "CHECK_REPLY")).toBe("Autopilot");
    expect(queuedByWords(null, "u_1", "CHECK_CONNECTION")).toBe("the system");
    expect(queuedByWords("u_1", "u_1", "CHECK_REPLY")).toBe("you");
    expect(queuedByWords("u_2", "u_1", "FIND_CONTACTS")).toBe("a teammate");
  });
});

describe("the words of the two new kinds and their results", () => {
  it("the kinds are named in plain words", () => {
    expect(TASK_KIND_LABEL.FIND_CONTACTS).toBe("People search");
    expect(TASK_KIND_LABEL.CHECK_REPLY).toBe("Reading replies");
  });

  it("every new result code has a plain sentence, and a finished task shows it", () => {
    for (const code of ["FOUND", "NONE_FOUND", "NEW_MESSAGES", "NO_NEW_MESSAGES", "NO_THREAD"]) {
      expect(DONE_WORDS[code], code).toMatch(/\.$/);
      expect(DONE_WORDS[code], code).not.toMatch(DASHES);
    }
    expect(taskReason(search({ state: "COMPLETED", result_code: "NONE_FOUND" }))?.text).toBe(DONE_WORDS.NONE_FOUND);
    expect(taskReason(task({ kind: "CHECK_REPLY", state: "COMPLETED", result_code: "NEW_MESSAGES" }))?.text).toBe(DONE_WORDS.NEW_MESSAGES);
  });
});

describe("the three new limits", () => {
  const form = formFromSettings({ ...LINKEDIN_SETTINGS_DEFAULTS, limits: { ...LINKEDIN_SETTINGS_DEFAULTS.limits } });

  it("start from the defaults when the saved settings have none (an older answer)", () => {
    const old = { ...LINKEDIN_SETTINGS_DEFAULTS, limits: { message_daily: 40, message_hourly: 10, min_gap_minutes: 60, connect_daily: 10, connect_hourly: 2, connect_weekly: 50, check_daily: 40 } };
    const f = formFromSettings(old);
    expect(f.numbers.search_daily).toBe(String(LINKEDIN_LIMIT_DEFAULTS.search_daily));
    expect(f.numbers.search_hourly).toBe(String(LINKEDIN_LIMIT_DEFAULTS.search_hourly));
    expect(f.numbers.reply_check_daily).toBe(String(LINKEDIN_LIMIT_DEFAULTS.reply_check_daily));
  });

  it("each has a labelled box with its ceiling from the contract", () => {
    const keys = LIMIT_FIELDS.map((f) => f.key);
    for (const key of ["search_daily", "search_hourly", "reply_check_daily"] as const) {
      expect(keys).toContain(key);
      expect(LIMIT_FIELDS.find((f) => f.key === key)?.max).toBe(LINKEDIN_LIMIT_CEILINGS[key]);
    }
    const out = html(<SettingsFields form={form} errors={{}} disabled={false} zones={["Europe/London"]} onChange={() => {}} />);
    expect(out).toContain("People searches per day");
    expect(out).toContain("People searches per hour");
    expect(out).toContain("Reply reads per day");
    expect(out).toContain(`Highest allowed: ${LINKEDIN_LIMIT_CEILINGS.search_hourly}.`);
  });
});

describe("today's numbers of the companion", () => {
  const usage: Pick<LinkedinUsage, "day" | "hour" | "week" | "limits"> = {
    day: { connect: 3, message: 4, check: 6, search: 15, reply_check: 12 },
    hour: { connect: 1, message: 1, search: 1 },
    week: { connect: 9 },
    limits: { ...LINKEDIN_SETTINGS_DEFAULTS.limits },
  };

  it("has a row for people searches today and this hour and for reply reads today, against their limits", () => {
    const rows = usageRows(usage);
    expect(rows).toHaveLength(9);
    expect(rows.find((r) => r.key === "search_day")).toMatchObject({ label: "People searches today", used: 15, full: true });
    expect(rows.find((r) => r.key === "search_hour")).toMatchObject({ label: "People searches this hour", used: 1, full: false });
    expect(rows.find((r) => r.key === "reply_check_day")).toMatchObject({ label: "Reply reads today", used: 12, full: false });
  });

  it("an answer that does not carry the new limits uses the defaults for them", () => {
    const rows = usageRows({ ...usage, limits: { message_daily: 40, message_hourly: 10, min_gap_minutes: 60, connect_daily: 10, connect_hourly: 2, connect_weekly: 50, check_daily: 40 } });
    expect(rows.find((r) => r.key === "search_day")?.text).toBe(`15 of ${LINKEDIN_LIMIT_DEFAULTS.search_daily}`);
  });

  it("the usage list draws all nine", () => {
    const out = as(["reviewer"], <UsageList usage={{ ...usage, next_allowed_at: null, tasks: { queued: 0, waiting: 0, claimed: 0, needs_person: 0 }, contacts: { total: 0, connected: 0, pending: 0 } }} now={NOW} timezone="Europe/London" />);
    expect(out).toContain("People searches today");
    expect(out).toContain("Reply reads today");
  });
});

describe("where a contact came from", () => {
  it("a contact the companion found has its badge, with no person recorded it also says Autopilot's search added it", () => {
    expect(contactBadges(contact()).map((b) => b.label)).toEqual([]);
    expect(contactBadges(contact({ source: "companion_search", added_by: null })).map((b) => b.label)).toEqual([CONTACT_FOUND_LABEL, CONTACT_BY_AUTOPILOT_LABEL]);
    expect(contactBadges(contact({ source: "person" })).length).toBe(0);
    expect(contactBadges(contact({ added_by: null })).map((b) => b.label)).toEqual([CONTACT_BY_AUTOPILOT_LABEL]);
  });

  const row = (c: ContactView, over: Partial<Parameters<typeof ContactRow>[0]> = {}) => as(["reviewer"], <ul><ContactRow contact={c} task={null} queueReason={null} now={NOW} onChanged={noop} {...over} /></ul>);

  it("the row shows both badges for a found contact, and none for a contact a person typed", () => {
    const found = row(contact({ source: "companion_search", added_by: null }));
    expect(found).toContain("Found by the companion");
    expect(found).toContain("Added by Autopilot's search");
    const typed = row(contact());
    expect(typed).not.toContain("Found by the companion");
    expect(typed).not.toContain("Autopilot's search");
  });

  it("a contact who asked not to be contacted has the tag and the sentence, and nothing can be queued for them", () => {
    const out = row(contact({ do_not_contact: true, connection_state: "NOT_CONNECTED" }));
    expect(out).toContain(DO_NOT_CONTACT_LABEL);
    expect(out).toContain(DO_NOT_CONTACT_WORDS);
    expect(out).toMatch(DIMMED);
    expect(row(contact())).not.toContain(DO_NOT_CONTACT_LABEL);
  });

  it("the words have no em dash or en dash", () => {
    expect(`${DO_NOT_CONTACT_WORDS} ${CHECK_REPLIES_DO_NOT_CONTACT} ${FIND_PEOPLE_NOTE}`).not.toMatch(DASHES);
  });
});

describe("the two buttons", () => {
  const row = (c: ContactView, over: Partial<Parameters<typeof ContactRow>[0]> = {}) => as(["reviewer"], <ul><ContactRow contact={c} task={null} queueReason={null} now={NOW} onChanged={noop} {...over} /></ul>);

  it("'Check for replies' is on each contact, named for the person, and works when nothing blocks it", () => {
    const out = row(contact());
    expect(out).toContain(CHECK_REPLIES_LABEL);
    expect(out).toContain('Check for replies from Maya Okafor');
    expect(count(out, CHECK_REPLIES_LABEL)).toBeGreaterThanOrEqual(1);
  });

  it("it is off with the reason when the companion is off or paused, and for a person who asked not to be contacted", () => {
    const blocked = row(contact(), { queueReason: "LinkedIn sending is paused. Check LinkedIn in the companion's browser window, then an Admin can resume." });
    expect(blocked).toMatch(DIMMED);
    expect(blocked).toContain("LinkedIn sending is paused.");
    // For a person who asked not to be contacted the button is off and tied to the sentence that is already on the row.
    const dnc = row(contact({ do_not_contact: true }));
    expect(dnc).toContain(DO_NOT_CONTACT_WORDS);
    expect(dnc).toMatch(/aria-disabled="true"[^>]*aria-label="Check for replies from Maya Okafor"/);
  });

  it("the reason rules: do not contact first, then the same reason as every queued task, otherwise none", () => {
    expect(checkRepliesReason({ do_not_contact: true }, "x")).toBe(CHECK_REPLIES_DO_NOT_CONTACT);
    expect(checkRepliesReason({}, "x")).toBe("x");
    expect(checkRepliesReason({ do_not_contact: false }, null)).toBeNull();
    expect(findPeopleReason("y")).toBe("y");
    expect(findPeopleReason(null)).toBeNull();
  });

  it("'Find people' is one button for the company, with its sentence, and says why when it is off", () => {
    const on = html(<FindPeopleControl companyId="co_1" reason={null} task={null} onQueued={noop} />);
    expect(on).toContain(FIND_PEOPLE_LABEL);
    expect(on).toContain(FIND_PEOPLE_NOTE);
    expect(on).not.toMatch(DIMMED);
    const off = html(<FindPeopleControl companyId="co_1" reason="LinkedIn sending is stopped by the kill switch. An Admin must clear it first." task={null} onQueued={noop} />);
    expect(off).toMatch(DIMMED);
    expect(off).toContain("LinkedIn sending is stopped by the kill switch.");
  });

  it("a search that is waiting is shown in a line beside the button", () => {
    const out = html(<FindPeopleControl companyId="co_1" reason={null} task={search()} onQueued={noop} />);
    expect(out).toMatch(/Waiting for the companion|People search/);
  });
});

describe("a Researcher never sees a name", () => {
  it("the queue note replaces the list and the contacts card is one plain note (no request, no name, no company of a search)", () => {
    const queue = as(["researcher"], <QueueForResearchers timezone="UTC" refreshKey={null} />);
    expect(queue).toContain("Reviewers and Admins only");
    expect(queue).not.toMatch(/Maya|Oakmere|Look for people at/);
    const contacts = as(["researcher"], <ContactsForReviewersCard />);
    expect(contacts).not.toMatch(/Maya|Find people|Check for replies/);
  });
});
