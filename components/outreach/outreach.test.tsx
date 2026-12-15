import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { DRAFT_FOOTER_REMINDER, type DraftSegmentView, type DraftView } from "@/lib/contracts/draft";
import type { MeResponse } from "@/lib/contracts/org";
import { OUTREACH_FOLLOW_UP_AFTER_OUTCOME_MESSAGE, OUTREACH_NOTHING_SENT_NOTE, type OutreachList, type OutreachMessageView, type OutreachNumbers } from "@/lib/contracts/outreach";
import { addDays } from "@/lib/contracts/dashboard";
import { localToday, viewerTimeZone } from "@/lib/ui/date-range";
import type { Role } from "@/lib/contracts/status";
import { can } from "@/lib/ui/permissions";
import { navFor } from "@/components/shell/nav";
import { SessionContext, type Session } from "@/components/shell/SessionProvider";
import { DecisionPanel } from "@/components/approvals/DecisionPanel";
import { OutreachCards as HomeOutreachCards } from "@/components/dashboard/OutreachCards";
import { CompanyOutreachItem } from "./CompanyOutreachCard";
import { FollowUpControl, FollowUpDate, FollowUpField, FollowUpPicker } from "./FollowUp";
import { OpenOnLinkedIn } from "./OpenOnLinkedIn";
import { OutreachCard } from "./OutreachCard";
import { OutreachBody, OutreachView } from "./OutreachView";
import { OutreachCards, OutreachEmpty, OutreachFilterBar, OutreachTable } from "./OutreachList";
import { OutcomeSelect } from "./parts";

vi.mock("next/navigation", () => ({
  usePathname: () => "/outreach",
  useRouter: () => ({ replace() {}, push() {}, refresh() {}, prefetch() {} }),
  useSearchParams: () => new URLSearchParams(),
}));

const noop = () => {};
/** The words of some markup, as a person reads them (tags removed, one space between words). */
const words = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .replace(/ ,/g, ",")
    .trim();

function session(roles: Role[]): Session {
  const me: MeResponse = { user: { id: "u1", email: "sam@agency.example" }, org: { id: "o1", name: "Agency" }, roles };
  return { state: { status: "ready", me }, me, isAdmin: can(roles, "admin"), refresh: async () => {} };
}
const inSession = (roles: Role[], node: React.ReactNode) => renderToStaticMarkup(<SessionContext.Provider value={session(roles)}>{node}</SessionContext.Provider>);

const message = (over: Partial<OutreachMessageView> = {}): OutreachMessageView => ({
  id: "m1",
  draft_id: "00000000-0000-4000-8000-000000000008",
  company_id: "00000000-0000-4000-8000-0000000000c1",
  company_name: "Northwind Logistics",
  domain: "northwind.example",
  country: "GB",
  channel: "email",
  sent_on: "2026-12-12",
  sent_by_you: true,
  outcome: null,
  outcome_at: null,
  follow_up_on: null,
  follow_up_due: false,
  company_note: null,
  can_update: true,
  created_at: "2026-12-12T09:00:00.000Z",
  ...over,
});

const segment = (type: DraftSegmentView["type"], text: string): DraftSegmentView => ({ type, text, fact_ids: [], evidence: [] });

const ALLOWED = { approve: false, reject: false, edit: false, revoke: false, copy: true, export: true };

function view(over: Partial<DraftView> = {}): DraftView {
  return {
    id: "00000000-0000-4000-8000-000000000008",
    company_id: "00000000-0000-4000-8000-0000000000c1",
    company_name: "Northwind Logistics",
    domain: "northwind.example",
    country: "GB",
    version: 1,
    state: "EXPORTED",
    subject: "Your new depot in Leeds",
    segments: [segment("question", "Is the new depot changing how you plan recruitment?")],
    footer: DRAFT_FOOTER_REMINDER,
    validation: { passed: true, failures: [] },
    warnings: [],
    consent_required: false,
    consent_confirmed: false,
    requested_by_you: false,
    approved_at: "2026-12-10T10:00:00.000Z",
    rejection_reason: null,
    can: ALLOWED,
    created_at: "2026-12-09T10:00:00.000Z",
    outreach: { can_mark_sent: true, blocked_reason: null, sent: null },
    ...over,
  };
}

const card = (v: DraftView, roles: Role[], lastCopied: "email" | "linkedin" | null = null) =>
  inSession(roles, <OutreachCard view={v} roles={roles} lastCopied={lastCopied} onChanged={noop} onStale={noop} />);

describe("Open on LinkedIn: a plain link, nothing else", () => {
  it("is an anchor to the company search that opens in a new tab and keeps the opener to itself", () => {
    const html = renderToStaticMarkup(<OpenOnLinkedIn companyName="Northwind Logistics" />);
    const tag = /<a\b[^>]*>/.exec(html)![0];
    expect(tag).toContain('href="https://www.linkedin.com/search/results/companies/?keywords=Northwind%20Logistics"');
    expect(tag).toContain('target="_blank"');
    expect(tag).toContain('rel="noopener noreferrer"');
    expect(words(html)).toContain("Open on LinkedIn");
    expect(words(html)).toContain("(opens in a new tab)");
  });

  it("has no click handler, no button and no form: nothing is fetched or recorded when it is used", () => {
    const html = renderToStaticMarkup(<OpenOnLinkedIn companyName="Northwind Logistics" />);
    expect(html).not.toMatch(/<button|<form|onclick/i);
    const source = OpenOnLinkedIn.toString();
    expect(source).not.toMatch(/fetch\(|onClick|outreachApi|draftsApi/);
  });

  it("sits next to Copy for LinkedIn in the decision panel, only when the draft can be copied", () => {
    const panel = (v: DraftView) =>
      renderToStaticMarkup(
        <DecisionPanel view={v} roles={["reviewer"]} newestVersion={v.version} consent={false} onConsent={noop} busy={null} onApprove={noop} onReject={noop} onEdit={noop} onRevoke={noop} onCopy={noop} onExport={noop} />,
      );
    const copyable = panel(view());
    expect(copyable.indexOf("Copy for LinkedIn")).toBeGreaterThan(-1);
    expect(copyable.indexOf("Open on LinkedIn")).toBeGreaterThan(copyable.indexOf("Copy for LinkedIn"));
    expect(copyable).toContain("linkedin.com/search/results/companies/?keywords=Northwind%20Logistics");
    expect(words(copyable)).toContain("does not record the click");
    expect(panel(view({ state: "DRAFT_READY", can: { ...ALLOWED, approve: true, copy: false, export: false } }))).not.toContain("Open on LinkedIn");
  });
});

describe("the Outreach card of the approval view", () => {
  it("shows Mark as sent for an exported draft: a channel choice with none ticked, a day, the button and the nothing-sent note", () => {
    const html = card(view(), ["reviewer"]);
    const text = words(html);
    expect(text).toContain("Where did you send it?");
    expect(text).toContain("Date you sent it");
    expect(text).toContain("Mark as sent");
    expect(text).toContain(OUTREACH_NOTHING_SENT_NOTE);
    // Email and LinkedIn are radios; neither is ticked on a fresh page.
    const radios = [...html.matchAll(/<input\b[^>]*type="radio"[^>]*>/g)].map((m) => m[0]);
    expect(radios).toHaveLength(2);
    expect(radios.every((r) => !/checked/.test(r))).toBe(true);
    // The button is off, with its reason in words, until a channel is chosen.
    expect(text).toContain("Choose email or LinkedIn first.");
    expect(/<button\b[^>]*aria-disabled="true"[^>]*>(?:(?!<\/button>)[\s\S])*Mark as sent/.test(html)).toBe(true);
  });

  it("pre-ticks the channel only when the person copied for that channel in this visit, and says why", () => {
    const html = card(view(), ["reviewer"], "linkedin");
    const radios = [...html.matchAll(/<input\b[^>]*type="radio"[^>]*>/g)].map((m) => m[0]);
    expect(radios.filter((r) => /checked/.test(r))).toHaveLength(1);
    expect(radios.find((r) => /checked/.test(r))).toContain('value="linkedin"');
    expect(words(html)).toContain("Chosen because you copied it for LinkedIn last.");
    expect(words(html)).not.toContain("Choose email or LinkedIn first.");
  });

  it("limits the day to today at most and a year back at most", () => {
    const html = card(view(), ["admin"]);
    const date = /<input\b[^>]*type="date"[^>]*>/.exec(html)![0];
    expect(date).toMatch(/max="\d{4}-\d{2}-\d{2}"/);
    expect(date).toMatch(/min="\d{4}-\d{2}-\d{2}"/);
    expect(date).toMatch(/value="\d{4}-\d{2}-\d{2}"/);
  });

  it("shows the server's sentence INSTEAD of the button when a hold, a suppression or a client record stops it", () => {
    const html = card(view({ outreach: { can_mark_sent: false, blocked_reason: "This company is on hold. Release the hold on the company page before you mark this draft as sent.", sent: null } }), ["admin"]);
    expect(words(html)).toContain("This draft can't be marked as sent");
    expect(words(html)).toContain("This company is on hold.");
    expect(html).not.toContain("Mark as sent</button>");
    expect(html).not.toContain('type="radio"');
  });

  it("shows the calm sent block with the outcome selector once it is marked, and the channel and day in words", () => {
    const sent = message({ channel: "linkedin", sent_on: "2026-12-15" });
    const html = card(view({ outreach: { can_mark_sent: false, blocked_reason: null, sent } }), ["reviewer"]);
    const text = words(html);
    expect(text).toContain("Marked as sent on 15 Dec 2026 by LinkedIn");
    expect(text).toContain("You marked this message as sent.");
    expect(text).toContain(OUTREACH_NOTHING_SENT_NOTE);
    expect(html).toContain("<select");
    for (const label of ["None yet", "Replied", "Meeting booked", "No reply", "Bounced"]) expect(text).toContain(label);
    expect(html).not.toContain('type="radio"');
    expect(text).toContain("See all sent messages");
  });

  it("shows a saved outcome as the selected choice, and the company note in words", () => {
    const sent = message({ outcome: "MEETING", company_note: "ON_HOLD" });
    const html = card(view({ outreach: { can_mark_sent: false, blocked_reason: null, sent } }), ["admin"]);
    expect(/<option[^>]*value="MEETING"[^>]*selected|<option[^>]*selected[^>]*value="MEETING"/.test(html)).toBe(true);
    expect(words(html)).toContain("On hold");
  });

  it("a person who may not change the outcome reads it as words, with no selector", () => {
    const sent = message({ outcome: "REPLIED", can_update: false });
    const html = card(view({ outreach: { can_mark_sent: false, blocked_reason: null, sent } }), ["researcher"]);
    expect(html).not.toContain("<select");
    expect(words(html)).toContain("Replied");
    expect(words(html)).toContain("Only a reviewer or admin can change the outcome.");
  });

  it("a Researcher on an exported draft that is not marked reads why nothing is offered", () => {
    const html = card(view({ outreach: { can_mark_sent: false, blocked_reason: null, sent: null } }), ["researcher"]);
    expect(words(html)).toContain("Only a reviewer or admin can mark a draft as sent.");
    expect(html).not.toContain('type="radio"');
    expect(html).not.toContain("<select");
  });

  it("shows nothing for a draft that has not left the product, or when the answer has no `outreach`", () => {
    expect(card(view({ state: "APPROVED", outreach: { can_mark_sent: false, blocked_reason: null, sent: null } }), ["admin"])).toBe("");
    expect(card(view({ outreach: undefined }), ["admin"])).toBe("");
  });

  it("never offers a send button, and the words are plain (no em dash)", () => {
    for (const v of [view(), view({ outreach: { can_mark_sent: false, blocked_reason: "This company is on hold.", sent: null } }), view({ outreach: { can_mark_sent: false, blocked_reason: null, sent: message() } })]) {
      const html = card(v, ["admin"]);
      const labels = [...html.matchAll(/<button\b[^>]*>([\s\S]*?)<\/button>/g)].map((m) => words(m[1]));
      expect(labels.filter((l) => /\bsend\b/i.test(l) && !/sent/i.test(l))).toEqual([]);
      expect(words(html)).not.toContain("—");
    }
  });
});

const TODAY = localToday(viewerTimeZone());
const dayWords = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const selects = (html: string) => [...html.matchAll(/<select\b[^>]*>[\s\S]*?<\/select>/g)].map((m) => m[0]);

describe("Mark as sent: the follow-up reminder (phase B)", () => {
  it("has a reminder choice beside the date, with No reminder chosen, then In 3, 5 and 7 days with their dates, then Pick a date", () => {
    const html = card(view(), ["reviewer"]);
    const reminder = selects(html).find((h) => h.includes("No reminder"))!;
    expect(reminder).toBeDefined();
    expect(words(html)).toContain("Follow-up reminder");
    const options = [...reminder.matchAll(/<option\b([^>]*)>([^<]*)<\/option>/g)].map((m) => ({ attrs: m[1], label: m[2] }));
    expect(options.map((o) => o.label)).toEqual([
      "No reminder",
      `In 3 days (${dayWords(addDays(TODAY, 3))})`,
      `In 5 days (${dayWords(addDays(TODAY, 5))})`,
      `In 7 days (${dayWords(addDays(TODAY, 7))})`,
      "Pick a date",
    ]);
    expect(options.map((o) => /value="([^"]*)"/.exec(o.attrs)![1])).toEqual(["none", "3", "5", "7", "date"]);
    expect(/selected/.test(options[0].attrs)).toBe(true);
    expect(options.slice(1).some((o) => /selected/.test(o.attrs))).toBe(false);
  });

  it("has a label for the choice, says what a reminder is and that nothing is sent, and shows no second date box until Pick a date", () => {
    const html = card(view(), ["admin"]);
    expect(/<label[^>]*for="[^"]+"[^>]*>Follow-up reminder<\/label>/.test(html)).toBe(true);
    expect(words(html)).toContain("A reminder shows in the bell and on the Outreach page on that day. Nothing is sent.");
    // One date box only: the day you sent it.
    expect((html.match(/type="date"/g) ?? []).length).toBe(1);
  });

  const picker = (over: Partial<React.ComponentProps<typeof FollowUpPicker>> = {}) =>
    renderToStaticMarkup(<FollowUpPicker today="2026-12-15" choice="date" date="" onChoice={noop} onDate={noop} error={null} {...over} />);

  it("Pick a date adds a date box that takes today to a year ahead", () => {
    const html = picker();
    const date = /<input\b[^>]*type="date"[^>]*>/.exec(html)![0];
    expect(date).toContain('min="2026-12-15"');
    expect(date).toContain('max="2027-12-15"');
    expect(words(html)).toContain("Follow-up date");
  });

  it("a refusal shows in the same place, as an alert, and marks the date box invalid", () => {
    const html = picker({ error: "Use a date from today to 365 days ahead." });
    expect(html).toMatch(/role="alert"[^>]*>Use a date from today to 365 days ahead\./);
    expect(/<input\b[^>]*type="date"[^>]*aria-invalid="true"/.test(html)).toBe(true);
    expect(words(html)).not.toContain("Nothing is sent.");
  });

  it("the picker's words have no em dash", () => {
    expect(words(picker())).not.toContain("\u2014");
    expect(words(picker({ choice: "none" }))).not.toContain("\u2014");
  });
});

describe("the follow-up date after the message is marked as sent (phase B)", () => {
  const field = (m: OutreachMessageView, notes = false) => renderToStaticMarkup(<FollowUpField message={m} onSaved={noop} notes={notes} />);

  it("a Reviewer or Admin gets a select named for the company, with the quick picks, and Clear while there is a date", () => {
    const html = field(message({ follow_up_on: "2026-12-20" }));
    const select = selects(html)[0];
    expect(words(html)).toContain("Follow-up date for Northwind Logistics");
    expect(words(select)).toContain("Change date");
    for (const label of ["In 3 days", "In 5 days", "In 7 days", "Pick a date"]) expect(words(select)).toContain(label);
    expect(words(html)).toContain("20 Dec 2026");
    expect(html).toContain('aria-label="Clear the follow-up date for Northwind Logistics"');
    expect(words(html)).toContain("Clear");
  });

  it("with no date there is no Clear, and the select says Set a date", () => {
    const html = field(message({ follow_up_on: null }));
    expect(words(selects(html)[0])).toContain("Set a date");
    expect(html).not.toContain("Clear the follow-up date");
    expect(html).toContain("No follow-up date"); // read out for screen readers
  });

  it("the save status is in the page all the time, so a screen reader hears the change", () => {
    const html = field(message({ follow_up_on: "2026-12-20" }));
    expect(html).toMatch(/role="status"[^>]*aria-live="polite"/);
    expect(html).not.toMatch(/role="alert"/); // no error until a save fails
  });

  it("No reply keeps the date and the control", () => {
    const html = field(message({ outcome: "NO_REPLY", follow_up_on: "2026-12-20" }));
    expect(html).toContain("<select");
    expect(words(html)).toContain("20 Dec 2026");
  });

  it("a reply, a meeting or a bounce: no control and no date, in a table row and a card", () => {
    for (const outcome of ["REPLIED", "MEETING", "BOUNCED"] as const) {
      const html = field(message({ outcome, follow_up_on: null }));
      expect(html).not.toMatch(/<select|<input|<button/);
      expect(html).toContain("No follow-up date");
    }
  });

  it("with notes, the person who may change it reads why there is no control; the words are the server's own", () => {
    const html = field(message({ outcome: "REPLIED", follow_up_on: null }), true);
    expect(words(html)).toContain(OUTREACH_FOLLOW_UP_AFTER_OUTCOME_MESSAGE);
    expect(html).not.toMatch(/<select|<input|<button/);
  });

  it("a Researcher reads the date and sees no control, whatever the outcome; with notes, who can change it", () => {
    for (const outcome of [null, "NO_REPLY"] as const) {
      const html = field(message({ outcome, follow_up_on: "2026-12-20", can_update: false }), true);
      expect(html).not.toMatch(/<select|<input|<button/);
      expect(words(html)).toContain("20 Dec 2026");
      expect(words(html)).toContain("Only a reviewer or admin can change the follow-up date.");
    }
    expect(field(message({ can_update: false }))).not.toContain("Only a reviewer");
  });

  it("the Due chip follows the saved message", () => {
    expect(words(field(message({ follow_up_on: "2026-12-14", follow_up_due: true })))).toContain("Due");
    expect(words(field(message({ follow_up_on: "2026-12-20", follow_up_due: false })))).not.toContain("Due");
    expect(renderToStaticMarkup(<FollowUpDate message={{ follow_up_on: "2026-12-14", follow_up_due: true }} />)).toContain('<time dateTime="2026-12-14"');
  });

  it("the control alone has no Pick-a-date box until it is asked for", () => {
    const html = renderToStaticMarkup(<FollowUpControl message={message({ follow_up_on: null })} onSaved={noop} />);
    expect(html).not.toContain('type="date"');
    expect(html).not.toContain("Save date");
  });

  it("the control's words have no em dash", () => {
    for (const m of [message({ follow_up_on: "2026-12-20" }), message({ follow_up_on: null })]) {
      expect(words(renderToStaticMarkup(<FollowUpControl message={m} onSaved={noop} />))).not.toContain("\u2014");
    }
  });

  it("in the approval view's sent block: the date and its control beside the outcome for a Reviewer", () => {
    const sent = message({ follow_up_on: "2026-12-20", follow_up_due: false });
    const html = card(view({ outreach: { can_mark_sent: false, blocked_reason: null, sent } }), ["reviewer"]);
    expect(words(html)).toContain("Follow-up");
    expect(words(html)).toContain("20 Dec 2026");
    expect(words(html)).toContain("Follow-up date for Northwind Logistics");
    expect(html).toContain("Clear the follow-up date for Northwind Logistics");
    expect(words(html)).not.toContain("\u2014");
  });

  it("in the sent block with no date, words (not a dash) say there is none; a Researcher reads it with who can change it", () => {
    const sent = message({ follow_up_on: null, can_update: false });
    const html = card(view({ outreach: { can_mark_sent: false, blocked_reason: null, sent } }), ["researcher"]);
    expect(words(html)).toContain("No follow-up date");
    expect(words(html)).toContain("Only a reviewer or admin can change the follow-up date.");
    expect(html).not.toMatch(/<select|<input type="date"/);
  });

  it("in the sent block after a reply the control is gone and the server's sentence says why", () => {
    const sent = message({ outcome: "MEETING", follow_up_on: null });
    const html = card(view({ outreach: { can_mark_sent: false, blocked_reason: null, sent } }), ["admin"]);
    expect(words(html)).toContain(OUTREACH_FOLLOW_UP_AFTER_OUTCOME_MESSAGE);
    expect(html).not.toContain("Follow-up date for Northwind Logistics");
    // The outcome select is still there.
    expect(words(html)).toContain("Outcome for Northwind Logistics");
  });
});

describe("the Outreach page rows carry the follow-up control only where it can be used", () => {
  const rows = [
    message({ id: "w", company_name: "Waiting Ltd", follow_up_on: "2026-12-20" }),
    message({ id: "n", company_name: "NoReply Ltd", outcome: "NO_REPLY", follow_up_on: "2026-12-22" }),
    message({ id: "r", company_name: "Replied Ltd", outcome: "REPLIED" }),
    message({ id: "m", company_name: "Meeting Ltd", outcome: "MEETING" }),
    message({ id: "b", company_name: "Bounced Ltd", outcome: "BOUNCED" }),
    message({ id: "x", company_name: "Reader Ltd", can_update: false, follow_up_on: "2026-12-24" }),
  ];
  const named = (html: string, name: string) => html.includes(`Follow-up date for ${name}`);

  it("the table has it for a waiting message and for No reply, and not for Replied, Meeting booked, Bounced or a row the person may not update", () => {
    const html = inSession(["reviewer"], <OutreachTable items={rows} onSaved={noop} />);
    expect(named(html, "Waiting Ltd")).toBe(true);
    expect(named(html, "NoReply Ltd")).toBe(true);
    for (const n of ["Replied Ltd", "Meeting Ltd", "Bounced Ltd", "Reader Ltd"]) expect(named(html, n)).toBe(false);
    expect(words(html)).toContain("24 Dec 2026"); // the reader still reads the date
  });

  it("the phone cards follow the same rule", () => {
    const html = inSession(["reviewer"], <OutreachCards items={rows} onSaved={noop} />);
    expect(named(html, "Waiting Ltd")).toBe(true);
    expect(named(html, "NoReply Ltd")).toBe(true);
    for (const n of ["Replied Ltd", "Meeting Ltd", "Bounced Ltd", "Reader Ltd"]) expect(named(html, n)).toBe(false);
  });

  it("a Researcher's page has no follow-up control anywhere, and says who can change a date", () => {
    const readOnly = rows.map((m) => ({ ...m, can_update: false }));
    const html = inSession(["researcher"], <OutreachBody data={{ items: readOnly, counts: { all: 6, no_outcome: 3, due: 0 } }} shownFilter="all" error={null} filter="all" onFilter={noop} onRetry={noop} onSaved={noop} />);
    expect(html).not.toContain("Follow-up date for");
    expect(html).not.toContain("<select");
    expect(words(html)).toContain("20 Dec 2026");
  });

  it("the page banner for a Researcher says a date can only be changed by a reviewer or admin too", () => {
    expect(words(inSession(["researcher"], <OutreachView />))).toContain("Only a reviewer or admin can record an outcome or change a follow-up date.");
    expect(words(inSession(["reviewer"], <OutreachView />))).not.toContain("View only");
  });
});

describe("the outcome selector", () => {
  it("is a native select with a label naming the company, and a status line that is always there for screen readers", () => {
    const html = renderToStaticMarkup(<OutcomeSelect message={message({ outcome: "BOUNCED" })} onSaved={noop} />);
    expect(html).toContain("<select");
    expect(words(html)).toContain("Outcome for Northwind Logistics");
    expect(html).toMatch(/role="status"/);
    expect(/<option[^>]*value="BOUNCED"[^>]*selected|<option[^>]*selected[^>]*value="BOUNCED"/.test(html)).toBe(true);
    expect(html).not.toMatch(/alert/); // no error until a save fails
  });
});

const LIST: OutreachList = {
  counts: { all: 3, no_outcome: 2, due: 1 },
  items: [
    message({ id: "a", company_name: "Harbour Cold Chain", follow_up_on: "2026-12-14", follow_up_due: true }),
    message({ id: "b", company_name: "Greenfield Logistics", channel: "linkedin", company_note: "ON_HOLD", sent_on: "2026-12-07" }),
    message({ id: "c", company_name: "Atlas Distribution", outcome: "REPLIED", can_update: false, sent_on: "2026-12-03" }),
  ],
};

describe("the Outreach page", () => {
  const body = (over: Partial<React.ComponentProps<typeof OutreachBody>> = {}) =>
    inSession(["reviewer"], <OutreachBody data={LIST} shownFilter="all" error={null} filter="all" onFilter={noop} onRetry={noop} onSaved={noop} {...over} />);

  it("has the three filters with the server's counts, and the one in use is pressed", () => {
    const html = renderToStaticMarkup(<OutreachFilterBar value="due" counts={LIST.counts} onChange={noop} />);
    expect(words(html)).toBe("All · 3 Waiting for outcome · 2 Due · 1");
    const pressed = [...html.matchAll(/<button\b[^>]*aria-pressed="true"[^>]*>([\s\S]*?)<\/button>/g)].map((m) => words(m[1]));
    expect(pressed).toEqual(["Due · 1"]);
  });

  it("lists every message twice, as a table from 768 px and as cards on phones (one of them is hidden by CSS)", () => {
    const html = body();
    expect(html).toContain("<table");
    expect(html).toMatch(/max-md:hidden/);
    expect(html).toMatch(/md:hidden/);
    expect((html.match(/Harbour Cold Chain/g) ?? []).length).toBeGreaterThanOrEqual(2);
    expect(words(html)).toContain("3 messages shown, newest first");
  });

  it("the table has the columns, a caption and column headers for screen readers", () => {
    const html = renderToStaticMarkup(<OutreachTable items={LIST.items} onSaved={noop} />);
    expect(html).toMatch(/<caption/);
    for (const head of ["Company", "Sent", "Where", "Outcome", "Follow-up"]) expect(html).toMatch(new RegExp(`<th scope="col"[^>]*>${head}</th>`));
    // The scroll area can be reached by keyboard.
    expect(html).toMatch(/role="region"[^>]*tabindex="0"/);
  });

  it("names the company as a link to its page, the date and the place in words, and the follow-up as text", () => {
    const html = inSession(["reviewer"], <OutreachTable items={LIST.items} onSaved={noop} />);
    expect(html).toContain('href="/companies/00000000-0000-4000-8000-0000000000c1"');
    const text = words(html);
    expect(text).toContain("12 Dec 2026");
    expect(text).toContain("LinkedIn");
    expect(text).toContain("14 Dec 2026");
    expect(text).toContain("Due");
    expect(text).toContain("On hold");
    expect(html).toContain('<time dateTime="2026-12-14"');
  });

  it("only a row the person may update gets an active outcome control; the others show the outcome in words", () => {
    const html = inSession(["reviewer"], <OutreachTable items={LIST.items} onSaved={noop} />);
    expect((html.match(/Outcome for /g) ?? []).length).toBe(2); // a and b may be updated, c may not (each has an outcome select named for its company)
    expect(words(html)).toContain("Replied");
    const cards = inSession(["reviewer"], <OutreachCards items={LIST.items} onSaved={noop} />);
    expect((cards.match(/Outcome for /g) ?? []).length).toBe(2);
    const viewOnly = inSession(["researcher"], <OutreachTable items={LIST.items.map((m) => ({ ...m, can_update: false }))} onSaved={noop} />);
    expect(viewOnly).not.toContain("<select");
    expect(words(viewOnly)).toContain("Waiting for outcome");
  });

  it("each row links to the draft that was sent", () => {
    const html = renderToStaticMarkup(<OutreachTable items={[LIST.items[0]]} onSaved={noop} />);
    expect(html).toContain('href="/approvals/00000000-0000-4000-8000-000000000008"');
    expect(words(html)).toContain("View draft");
  });

  it("says what is wrong, with Try again, when the list cannot load", () => {
    const html = body({ data: null, error: "The server did not answer. Try again." });
    expect(words(html)).toContain("Could not load the sent messages");
    expect(words(html)).toContain("The server did not answer. Try again.");
    expect(words(html)).toContain("Try again");
  });

  it("shows a loading state before the first answer, and again while a new filter loads", () => {
    expect(body({ data: null })).toContain('aria-label="Loading sent messages"');
    const other = body({ shownFilter: "all", filter: "due" });
    expect(other).toContain('aria-label="Loading sent messages"');
    expect(other).not.toContain("<table");
  });

  it("says plainly when nothing was sent yet and where to start", () => {
    const html = body({ data: { items: [], counts: { all: 0, no_outcome: 0, due: 0 } } });
    expect(words(html)).toContain("No sent messages yet");
    expect(words(html)).toContain("Go to approvals");
    expect(html).toContain('href="/approvals"');
  });

  it("says plainly when a filter matches nothing and offers all messages again", () => {
    const html = renderToStaticMarkup(<OutreachEmpty filter="due" anySent onShowAll={noop} />);
    expect(words(html)).toContain("No follow-up is due");
    expect(words(html)).toContain("Show all sent messages");
    expect(renderToStaticMarkup(<OutreachEmpty filter="all" anySent onShowAll={noop} />)).not.toContain("<button");
  });
});

describe("a company's Outreach section is read only", () => {
  it("names the channel, the day, the outcome and the follow-up, and links to the draft; it has no control", () => {
    const html = renderToStaticMarkup(<CompanyOutreachItem message={message({ follow_up_on: "2026-12-14", follow_up_due: true })} />);
    const text = words(html);
    expect(text).toContain("Email");
    expect(text).toContain("Sent 12 Dec 2026");
    expect(text).toContain("Waiting for outcome");
    expect(text).toContain("Follow-up date: 14 Dec 2026");
    expect(text).toContain("Due");
    expect(html).toContain('href="/approvals/00000000-0000-4000-8000-000000000008"');
    expect(html).not.toMatch(/<select|<input|<button/);
  });

  it("shows an outcome and a company note in words", () => {
    const text = words(renderToStaticMarkup(<CompanyOutreachItem message={message({ outcome: "BOUNCED", company_note: "SUPPRESSED" })} />));
    expect(text).toContain("Bounced");
    expect(text).toContain("Do not contact");
  });
});

describe("Home: the Outreach cards", () => {
  const NUMBERS: OutreachNumbers = { leads_total: 17, contacted: 7, replied: 2, meetings: 1, follow_ups_due: 1 };

  it("show nothing at all when the summary has no outreach numbers", () => {
    expect(renderToStaticMarkup(<HomeOutreachCards numbers={undefined} />)).toBe("");
    expect(renderToStaticMarkup(<HomeOutreachCards numbers={null} />)).toBe("");
  });

  it("show Leads, Contacted, Replied, Meetings, Reply rate and Follow-ups due with the numbers", () => {
    const html = renderToStaticMarkup(<HomeOutreachCards numbers={NUMBERS} />);
    const text = words(html);
    for (const title of ["Leads", "Contacted", "Replied", "Meetings", "Reply rate", "Follow-ups due"]) expect(text).toContain(title);
    expect(html).toMatch(/<h2[^>]*>Outreach<\/h2>/);
    expect(text).toContain("28.6%");
    expect(text).toMatch(/\b17\b/);
    expect(text).toMatch(/\b7\b/);
  });

  it("show n/a, not 0%, for the reply rate when nothing was contacted", () => {
    const html = renderToStaticMarkup(<HomeOutreachCards numbers={{ ...NUMBERS, contacted: 0, replied: 0, meetings: 0 }} />);
    expect(words(html)).toContain("n/a");
    expect(words(html)).not.toContain("0%");
  });

  it("Follow-ups due opens the Due filter of the Outreach page", () => {
    const html = renderToStaticMarkup(<HomeOutreachCards numbers={NUMBERS} />);
    expect(html).toContain('href="/outreach?filter=due"');
    expect(html).toContain('href="/outreach"');
    expect(html).toContain('href="/companies"');
  });

  it("has no chart", () => {
    expect(renderToStaticMarkup(<HomeOutreachCards numbers={NUMBERS} />)).not.toMatch(/<svg[^>]*role="img"|<canvas|recharts/);
  });
});

describe("navigation", () => {
  it("has an Outreach link right after Approvals for every role that sees Approvals", () => {
    for (const roles of [["admin"], ["reviewer"], ["researcher"]] as Role[][]) {
      const labels = navFor(roles).map((i) => i.label);
      const at = labels.indexOf("Approvals");
      if (at >= 0) expect(labels[at + 1]).toBe("Outreach");
      expect(labels).toContain("Outreach");
    }
    expect(navFor(["admin"]).find((i) => i.label === "Outreach")?.href).toBe("/outreach");
  });
});
