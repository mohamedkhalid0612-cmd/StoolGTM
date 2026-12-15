import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { DRAFT_FOOTER_REMINDER, DRAFT_RULE_TEXT, type DraftHistoryItem, type DraftQueueItem, type DraftSegmentView, type DraftView } from "@/lib/contracts/draft";
import { FOLLOW_UP_NOT_NEEDED_MESSAGE, FOLLOW_UP_NOTE } from "@/lib/contracts/followup";
import type { MeResponse } from "@/lib/contracts/org";
import type { Role } from "@/lib/contracts/status";
import { failureLines, warningNotes } from "@/lib/ui/approvals";
import { chainOf, draftTitle, firstSentLine } from "@/lib/ui/followup";
import { can } from "@/lib/ui/permissions";
import { SessionContext, type Session } from "@/components/shell/SessionProvider";
import { QueueCards, QueueTable } from "./ApprovalsView";
import { RejectDialog } from "./RejectDialog";
import { DecisionPanel } from "./DecisionPanel";
import { FollowUpChain } from "./FollowUpChain";
import { FollowUpChecks, FollowUpNote } from "./FollowUpParts";
import { Versions } from "./Versions";

vi.mock("next/navigation", () => ({
  usePathname: () => "/approvals",
  useRouter: () => ({ replace() {}, push() {}, refresh() {}, prefetch() {} }),
}));

const NOW = Date.parse("2026-12-15T12:00:00.000Z");
const ago = (ms: number) => new Date(NOW - ms).toISOString();
const noop = () => {};
const words = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .replace(/ ([,:.])/g, "$1")
    .trim();
const DASHES = /[\u2013\u2014]/;

function session(roles: Role[]): Session {
  const me: MeResponse = { user: { id: "u1", email: "sam@agency.example" }, org: { id: "o1", name: "Agency" }, roles };
  return { state: { status: "ready", me }, me, isAdmin: can(roles, "admin"), refresh: async () => {} };
}

const FIRST_ID = "00000000-0000-4000-8000-0000000000a1";
const FOLLOW_ID = "00000000-0000-4000-8000-0000000000a2";

const segment = (type: DraftSegmentView["type"], text: string): DraftSegmentView => ({ type, text, fact_ids: [], evidence: [] });

function followUp(over: Partial<DraftView> = {}): DraftView {
  return {
    id: FOLLOW_ID,
    company_id: "00000000-0000-4000-8000-0000000000c1",
    company_name: "Northwind Logistics",
    domain: "northwind.example",
    country: "GB",
    version: 1,
    state: "DRAFT_READY",
    subject: "A short follow-up to my earlier note",
    segments: [segment("sender_statement", "I wrote to you last week and have not heard back, which is fine.")],
    footer: DRAFT_FOOTER_REMINDER,
    validation: { passed: true, failures: [] },
    warnings: [],
    consent_required: false,
    consent_confirmed: false,
    requested_by_you: true,
    approved_at: null,
    rejection_reason: null,
    can: { approve: true, reject: true, edit: true, revoke: false, copy: false, export: false },
    created_at: "2026-12-15T09:00:00.000Z",
    sequence: 2,
    follow_up_to: { outreach_id: "00000000-0000-4000-8000-0000000000b1", first_draft_id: FIRST_ID, sent_on: "2026-12-09", channel: "email", outcome: null },
    ...over,
  };
}

const panel = (v: DraftView, roles: Role[]) =>
  renderToStaticMarkup(
    <SessionContext.Provider value={session(roles)}>
      <DecisionPanel view={v} roles={roles} newestVersion={v.version} consent={false} onConsent={noop} busy={null} onApprove={noop} onReject={noop} onEdit={noop} onRevoke={noop} onCopy={noop} onExport={noop} />
    </SessionContext.Provider>,
  );

describe("the follow-up note at the top of a follow-up draft", () => {
  it("shows the fixed sentence, when and how the first message was sent, and a link to it", () => {
    const html = renderToStaticMarkup(<FollowUpNote of={followUp().follow_up_to} />);
    expect(words(html)).toContain(FOLLOW_UP_NOTE);
    expect(words(html)).toContain("First message sent on 9 Dec 2026 by email");
    expect(html).toContain(`href="/approvals/${FIRST_ID}"`);
    expect(words(html)).toContain("Open the first message");
    expect(words(html)).not.toContain("Outcome so far");
  });

  it("says LinkedIn for a LinkedIn first message, and names the outcome when one is recorded", () => {
    const html = renderToStaticMarkup(<FollowUpNote of={{ ...followUp().follow_up_to!, channel: "linkedin", outcome: "REPLIED" }} />);
    expect(words(html)).toContain("First message sent on 9 Dec 2026 by LinkedIn");
    expect(words(html)).toContain("Outcome so far: Replied");
  });

  it("still shows the fixed sentence when the answer carries no follow_up_to", () => {
    const html = renderToStaticMarkup(<FollowUpNote of={null} />);
    expect(words(html)).toContain(FOLLOW_UP_NOTE);
    expect(html).not.toContain("<a ");
  });

  it("uses no em or en dash", () => {
    expect(words(renderToStaticMarkup(<FollowUpNote of={followUp().follow_up_to} />))).not.toMatch(DASHES);
    expect(`${FOLLOW_UP_NOTE} ${firstSentLine({ sent_on: "2026-12-09", channel: "email" })}`).not.toMatch(DASHES);
  });
});

describe("the checks of a follow-up", () => {
  it("lists V1 to V7 with the contract's words, V7 last", () => {
    const html = renderToStaticMarkup(<FollowUpChecks />);
    expect(words(html)).toContain("What we checked");
    for (const rule of ["V1", "V2", "V3", "V4", "V5", "V6", "V7"] as const) expect(words(html)).toContain(`${rule}: ${DRAFT_RULE_TEXT[rule]}`);
    expect(html.indexOf("V7:")).toBeGreaterThan(html.indexOf("V6:"));
    expect(words(html)).not.toMatch(DASHES);
  });

  it("a failed V7 shows under Why it failed our checks with the rule's words and the sentence number, never the text", () => {
    const lines = failureLines({ passed: false, failures: [{ rule: "V7", segment: 0, message: "This sentence claims a reply or a call that did not happen." }] });
    expect(lines).toEqual([{ where: "Sentence 1", message: "This sentence claims a reply or a call that did not happen.", rule: DRAFT_RULE_TEXT.V7 }]);
  });
});

describe("the follow-up that is no longer needed", () => {
  const notNeeded = (): DraftView => followUp({ warnings: ["FOLLOW_UP_NOT_NEEDED"], can: { approve: false, reject: true, edit: false, revoke: false, copy: false, export: false } });

  it("shows the warning in the contract's words, first in the list", () => {
    const notes = warningNotes(notNeeded().warnings, "DRAFT_READY");
    expect(notes[0]).toMatchObject({ warning: "FOLLOW_UP_NOT_NEEDED", tone: "warn", text: FOLLOW_UP_NOT_NEEDED_MESSAGE });
  });

  it("the decision panel offers Reject and turns Approve and Edit off, and no copy or export shows", () => {
    const html = panel(notNeeded(), ["reviewer"]);
    expect(html).toContain("Reject");
    const buttons = html.split("<button").slice(1);
    expect(buttons.find((b) => b.includes("Approve<kbd"))).toContain('aria-disabled="true"');
    expect(buttons.find((b) => b.includes("Edit<kbd"))).toContain('aria-disabled="true"');
    expect(buttons.find((b) => b.includes("Reject"))).not.toContain('aria-disabled="true"');
    expect(html).not.toContain("Copy email");
    expect(html).not.toContain("Export CSV");
    expect(html).toMatch(/-why-approve[^>]*>A reply, a meeting or a bounce was recorded/);
  });
});

describe("the queue tags a follow-up", () => {
  const item = (over: Partial<DraftQueueItem>): DraftQueueItem => ({
    id: "00000000-0000-4000-8000-000000000001",
    company_id: "00000000-0000-4000-8000-0000000000c1",
    company_name: "Northwind Logistics",
    domain: "northwind.example",
    country: "GB",
    version: 1,
    state: "DRAFT_READY",
    score: { met: 4, not_met: 0, unknown: 0 },
    flags: [],
    waiting_since: ago(3_600_000),
    ...over,
  });
  const first = item({});
  const second = item({ id: FOLLOW_ID, company_name: "Castle Storage", domain: "castle.example", sequence: 2 });

  it("a follow-up row has the Follow-up tag and an aria-label that says so; a first message row is as before", () => {
    const table = renderToStaticMarkup(<QueueTable items={[first, second]} now={NOW} />);
    const rows = table.split("<tr").filter((r) => r.includes("<th scope=\"row\""));
    expect(words(rows[0])).not.toContain("Follow-up");
    expect(words(rows[1])).toContain("Follow-up");
    expect(table).toContain('aria-label="Review the draft for Northwind Logistics"');
    expect(table).toContain('aria-label="Review the follow-up for Castle Storage"');
  });

  it("the phone cards carry the tag on the follow-up only", () => {
    const cards = renderToStaticMarkup(<QueueCards items={[first, second]} now={NOW} />);
    const articles = cards.split("<article").slice(1);
    expect(words(articles[0])).not.toContain("Follow-up");
    expect(words(articles[1])).toContain("Follow-up");
  });

  it("a queue without any follow-up has no Follow-up word at all (as before)", () => {
    expect(words(renderToStaticMarkup(<QueueTable items={[first]} now={NOW} />))).not.toContain("Follow-up");
  });
});

describe("the versions of a follow-up and the company page chains", () => {
  const all: DraftHistoryItem[] = [
    { id: "a2", version: 2, state: "DRAFT_READY", sequence: 1, created_at: ago(2 * 86_400_000) },
    { id: "a1", version: 1, state: "EDITED", sequence: 1, created_at: ago(5 * 86_400_000) },
    { id: "f2", version: 2, state: "DRAFT_READY", sequence: 2, created_at: ago(3_600_000) },
    { id: "f1", version: 1, state: "REJECTED", sequence: 2, created_at: ago(86_400_000) },
  ];

  it("the Versions card of a follow-up lists only the follow-up chain and says so", () => {
    const html = renderToStaticMarkup(<Versions versions={chainOf(all, 2)} currentId="f2" followUp />);
    expect(words(html)).toContain("Every version of this follow-up.");
    expect(html).toContain("Version 2 (you are here)");
    expect(html).toContain('href="/approvals/f1"');
    expect(html).not.toContain("/approvals/a1");
    expect(html).not.toContain("/approvals/a2");
  });

  it("the Versions card of a first message lists only the first-message chain, in the words it always had", () => {
    const html = renderToStaticMarkup(<Versions versions={chainOf(all, 1)} currentId="a2" />);
    expect(words(html)).toContain("Every version of this company's draft.");
    expect(html).not.toContain("/approvals/f1");
  });

  it("the company page lists the follow-up chain: newest with a link, earlier versions below, no write button", () => {
    const html = renderToStaticMarkup(<FollowUpChain versions={chainOf(all, 2)!} />);
    expect(words(html)).toContain("Follow-up message");
    expect(words(html)).toContain("Version 2");
    expect(html).toContain('href="/approvals/f2"');
    expect(words(html)).toContain("Open the follow-up draft");
    expect(html).toContain('aria-label="Earlier follow-up versions, newest first"');
    expect(html).toContain('href="/approvals/f1"');
    expect(html).not.toContain("<button");
    expect(html).not.toContain("Write");
    expect(words(html)).not.toMatch(DASHES);
  });

  it("a single follow-up version shows no earlier list", () => {
    expect(renderToStaticMarkup(<FollowUpChain versions={[all[2]]} />)).not.toContain("Earlier follow-up versions");
  });

  it("the title of the page names the company for a first message and the follow-up for a follow-up", () => {
    expect(draftTitle(followUp())).toBe("Follow-up to Northwind Logistics");
    expect(draftTitle(followUp({ sequence: 1 }))).toBe("Northwind Logistics");
  });
});

describe("the reject dialog of a follow-up", () => {
  it("points to the Outreach page for a new follow-up and to the company page for a first message", () => {
    const first = words(renderToStaticMarkup(<RejectDialog open={false} busy={false} onConfirm={noop} onCancel={noop} />));
    expect(first).toContain("Write a new one from the company page if you still want a message.");
    const second = words(renderToStaticMarkup(<RejectDialog open={false} busy={false} onConfirm={noop} onCancel={noop} followUp />));
    expect(second).toContain("Write the follow-up again from the Outreach page if you still want one.");
    expect(second).not.toContain("company page");
    expect(second).not.toMatch(DASHES);
  });
});
