import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { DRAFT_FOOTER_REMINDER, type DraftSegmentView, type DraftView } from "@/lib/contracts/draft";
import { FOLLOW_UP_ALREADY_SENT_MESSAGE, FOLLOW_UP_BLOCKED_MESSAGE, FOLLOW_UP_EXISTS_MESSAGE, FOLLOW_UP_OUTCOME_MESSAGE, FOLLOW_UP_ROLE_MESSAGE } from "@/lib/contracts/followup";
import type { MeResponse } from "@/lib/contracts/org";
import type { FollowUpDraftState, OutreachMessageView } from "@/lib/contracts/outreach";
import type { DraftState, Role } from "@/lib/contracts/status";
import { followUpBlockModel } from "@/lib/ui/followup";
import { can } from "@/lib/ui/permissions";
import { SessionContext, type Session } from "@/components/shell/SessionProvider";
import { CompanyOutreachItem } from "./CompanyOutreachCard";
import { FollowUpDraftView } from "./FollowUpDraftBlock";
import { OutreachCard } from "./OutreachCard";
import { OutreachCards, OutreachTable } from "./OutreachList";
import { FollowUpTag } from "./parts";

vi.mock("next/navigation", () => ({
  usePathname: () => "/outreach",
  useRouter: () => ({ replace() {}, push() {}, refresh() {}, prefetch() {} }),
  useSearchParams: () => new URLSearchParams(),
}));

const noop = () => {};
const words = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .replace(/ ([,:])/g, "$1")
    .trim();
const DASHES = /[\u2013\u2014]/;

function session(roles: Role[]): Session {
  const me: MeResponse = { user: { id: "u1", email: "sam@agency.example" }, org: { id: "o1", name: "Agency" }, roles };
  return { state: { status: "ready", me }, me, isAdmin: can(roles, "admin"), refresh: async () => {} };
}
const inSession = (roles: Role[], node: React.ReactNode) => renderToStaticMarkup(<SessionContext.Provider value={session(roles)}>{node}</SessionContext.Provider>);

const FOLLOW_UP_DRAFT = "00000000-0000-4000-8000-0000000000f2";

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
  sequence: 1,
  follow_up_draft: { draft: null, can_request: true, reason: null },
  ...over,
});

const withDraft = (state: DraftState, over: Partial<FollowUpDraftState> = {}): OutreachMessageView =>
  message({ follow_up_draft: { draft: { id: FOLLOW_UP_DRAFT, state, version: 1 }, can_request: false, reason: FOLLOW_UP_EXISTS_MESSAGE, ...over } });

/** The block of one message, drawn without a request. */
function block(m: OutreachMessageView, extra: Partial<React.ComponentProps<typeof FollowUpDraftView>> = {}): string {
  const model = followUpBlockModel(m);
  if (!model) return "";
  return renderToStaticMarkup(<FollowUpDraftView model={model} company={m.company_name} onWrite={noop} {...extra} />);
}

describe("the follow-up block of a sent message, in each state", () => {
  it("eligible: the button Write a follow-up, named for the company, and nothing else", () => {
    const html = block(message());
    expect(words(html)).toContain("Write a follow-up to Northwind Logistics");
    expect(html.match(/<button\b/g)).toHaveLength(1);
    expect(html).not.toContain("<a ");
    expect(html).not.toContain("Follow-up draft");
  });

  it("a draft waits for approval: the state in words and the link Open follow-up draft, no button", () => {
    const html = block(withDraft("DRAFT_READY"));
    expect(words(html)).toContain("Follow-up draft for Northwind Logistics: waiting for approval");
    expect(html).toContain(`href="/approvals/${FOLLOW_UP_DRAFT}"`);
    expect(words(html)).toContain("Open follow-up draft");
    expect(html).not.toContain("<button");
    expect(html).not.toContain("Write it again");
  });

  it("a later version names its number", () => {
    const m = message({ follow_up_draft: { draft: { id: FOLLOW_UP_DRAFT, state: "DRAFT_READY", version: 3 }, can_request: true, reason: null } });
    expect(words(block(m))).toContain("(version 3)");
  });

  it("in progress and approved states keep the link and offer no second button", () => {
    for (const [state, text] of [["GENERATING", "being written"], ["VALIDATING", "being checked"], ["REGENERATING", "being written again"], ["APPROVED", "approved, not copied yet"], ["EXPORTED", "copied or exported"]] as const) {
      const html = block(withDraft(state));
      expect(words(html)).toContain(text);
      expect(html).toContain(`href="/approvals/${FOLLOW_UP_DRAFT}"`);
      expect(html).not.toContain("<button");
    }
  });

  it("needs a person, rejected, revoked: Write it again is offered next to the link", () => {
    for (const [state, text] of [["NEEDS_RESOLUTION", "needs a person"], ["REJECTED", "rejected"], ["REVOKED", "approval revoked"]] as const) {
      const html = block(withDraft(state, { can_request: true, reason: null }));
      expect(words(html)).toContain(text);
      expect(words(html)).toContain("Write it again");
      expect(html).toContain(`href="/approvals/${FOLLOW_UP_DRAFT}"`);
      expect(html.match(/<button\b/g)).toHaveLength(1);
    }
  });

  it("Replied: the server's reason as a quiet sentence and no button", () => {
    const html = block(message({ outcome: "REPLIED", follow_up_draft: { draft: null, can_request: false, reason: FOLLOW_UP_OUTCOME_MESSAGE } }));
    expect(words(html)).toBe(FOLLOW_UP_OUTCOME_MESSAGE);
    expect(html).not.toContain("<button");
    expect(html).not.toContain("<a ");
  });

  it("company on hold, and a follow-up that was already sent: the reason, no button", () => {
    expect(words(block(message({ follow_up_draft: { draft: null, can_request: false, reason: FOLLOW_UP_BLOCKED_MESSAGE } })))).toBe(FOLLOW_UP_BLOCKED_MESSAGE);
    const sent = block(withDraft("EXPORTED", { reason: FOLLOW_UP_ALREADY_SENT_MESSAGE }));
    expect(words(sent)).not.toContain(FOLLOW_UP_ALREADY_SENT_MESSAGE); // the state line says it already
    expect(sent).not.toContain("<button");
  });

  it("a Reviewer-only viewer: the role sentence, no button", () => {
    const html = block(message({ follow_up_draft: { draft: null, can_request: false, reason: FOLLOW_UP_ROLE_MESSAGE } }));
    expect(words(html)).toBe(FOLLOW_UP_ROLE_MESSAGE);
    expect(html).not.toContain("<button");
  });

  it("a follow-up message: the small Follow-up tag and no button", () => {
    const html = block(message({ sequence: 2, follow_up_draft: undefined }));
    expect(words(html)).toMatch(/^Follow-up /);
    expect(html).not.toContain("<button");
    expect(html).not.toContain("<a ");
    expect(renderToStaticMarkup(<FollowUpTag />)).toContain("Follow-up");
  });

  it("while the AI works: the same waiting panel as a first draft and no button; a refusal is shown as the server's sentence", () => {
    const busy = block(message(), { busy: { waiting: null } });
    expect(busy).toContain('role="status"');
    expect(words(busy)).toContain("Writing a draft for Northwind Logistics. This takes up to a minute.");
    expect(busy).not.toContain("<button");
    const dev = block(message(), { busy: { waiting: { taskId: "task-9", message: "Waiting for the AI step." } } });
    expect(words(dev)).toContain("Waiting for the AI step.");
    expect(dev).toContain("task-9");
    const failed = block(message(), { error: FOLLOW_UP_OUTCOME_MESSAGE });
    expect(failed).toContain('role="alert"');
    expect(words(failed)).toContain(FOLLOW_UP_OUTCOME_MESSAGE);
    expect(failed.match(/<button\b/g)).toHaveLength(1);
  });

  it("draws nothing for an answer without follow_up_draft (written before phase D)", () => {
    expect(followUpBlockModel(message({ follow_up_draft: undefined }))).toBeNull();
  });

  it("uses no em or en dash anywhere in the block", () => {
    for (const m of [message(), withDraft("NEEDS_RESOLUTION", { can_request: true, reason: null }), message({ sequence: 2, follow_up_draft: undefined })]) expect(block(m)).not.toMatch(DASHES);
  });
});

const ITEMS: OutreachMessageView[] = [
  message(),
  message({ id: "m2", draft_id: "00000000-0000-4000-8000-000000000009", company_name: "Castle Storage", outcome: "NO_REPLY", follow_up_draft: { draft: { id: FOLLOW_UP_DRAFT, state: "DRAFT_READY", version: 1 }, can_request: true, reason: null } }),
  message({ id: "m3", draft_id: "00000000-0000-4000-8000-00000000000a", company_name: "Atlas Distribution", outcome: "REPLIED", follow_up_draft: { draft: null, can_request: false, reason: FOLLOW_UP_OUTCOME_MESSAGE } }),
  message({ id: "m4", draft_id: "00000000-0000-4000-8000-00000000000b", company_name: "Pennine Haulage", channel: "linkedin", sequence: 2, outcome: "NO_REPLY", follow_up_draft: undefined }),
];

describe("the Outreach page with follow-ups", () => {
  it("the table has a Follow-up message column, the buttons, the reasons and the tag on a follow-up row", () => {
    const html = inSession(["researcher"], <OutreachTable items={ITEMS} onSaved={noop} />);
    expect(html).toContain(">Follow-up message</th>");
    expect(words(html)).toContain("Write a follow-up to Northwind Logistics");
    expect(words(html)).toContain("Open follow-up draft for Castle Storage");
    expect(words(html)).toContain(FOLLOW_UP_OUTCOME_MESSAGE);
    // The follow-up row carries the tag in its own cell and no button.
    const row = html.split("<tr").find((r) => r.includes("Pennine Haulage"))!;
    expect(words(row)).toContain("Follow-up");
    expect(row).not.toContain("Write a follow-up");
    expect(html).toContain('aria-label="View the follow-up sent to Pennine Haulage"');
    expect(html).toContain('aria-label="View the draft sent to Northwind Logistics"');
  });

  it("the phone cards carry the same block under the company", () => {
    const html = inSession(["researcher"], <OutreachCards items={ITEMS} onSaved={noop} />);
    expect(words(html)).toContain("Follow-up message");
    expect(words(html)).toContain("Write a follow-up to Northwind Logistics");
    expect(words(html)).toContain(FOLLOW_UP_OUTCOME_MESSAGE);
    expect(html).toContain('aria-label="View the follow-up sent to Pennine Haulage"');
  });

  it("an answer without any follow-up information draws neither the column nor the block: the page is as it was", () => {
    const old = ITEMS.map((m) => ({ ...m, sequence: undefined, follow_up_draft: undefined }));
    const table = inSession(["researcher"], <OutreachTable items={old} onSaved={noop} />);
    expect(table).not.toContain("Follow-up message");
    expect(table).not.toContain("Write a follow-up");
    expect(table).toContain("min-w-[50rem]");
    const cards = inSession(["researcher"], <OutreachCards items={old} onSaved={noop} />);
    expect(cards).not.toContain("Follow-up message");
  });

  it("a Reviewer-only viewer sees the role sentence for every eligible message and no button", () => {
    const items = ITEMS.slice(0, 1).map((m) => ({ ...m, follow_up_draft: { draft: null, can_request: false, reason: FOLLOW_UP_ROLE_MESSAGE } }));
    const html = inSession(["reviewer"], <OutreachTable items={items} onSaved={noop} />);
    expect(words(html)).toContain(FOLLOW_UP_ROLE_MESSAGE);
    expect(html).not.toContain("Write a follow-up");
  });

  it("no em or en dash appears in the new cell text (the dash that marks an empty date was there before)", () => {
    const table = words(inSession(["researcher"], <OutreachTable items={ITEMS} onSaved={noop} />));
    expect(table.replace(/ \u2014 /g, " ")).not.toMatch(DASHES);
  });
});

describe("the company page Outreach card items", () => {
  it("a first message says where its follow-up stands; a follow-up message has the tag and its own link text", () => {
    const first = renderToStaticMarkup(<CompanyOutreachItem message={ITEMS[1]} />);
    expect(words(first)).toContain("Follow-up draft for Castle Storage: waiting for approval");
    expect(words(first)).toContain("View the draft that was sent");
    const second = renderToStaticMarkup(<CompanyOutreachItem message={ITEMS[3]} />);
    expect(words(second)).toContain("Follow-up");
    expect(words(second)).toContain("View the follow-up that was sent");
    expect(second).not.toContain("Write a follow-up");
  });

  it("an old answer renders exactly as before", () => {
    const html = renderToStaticMarkup(<CompanyOutreachItem message={message({ follow_up_draft: undefined, sequence: undefined })} />);
    expect(html).not.toContain("Follow-up draft");
    expect(words(html)).toContain("View the draft that was sent");
  });
});

describe("the Marked as sent block of the approval view", () => {
  const segment = (type: DraftSegmentView["type"], text: string): DraftSegmentView => ({ type, text, fact_ids: [], evidence: [] });
  const draft = (sent: OutreachMessageView, over: Partial<DraftView> = {}): DraftView => ({
    id: sent.draft_id,
    company_id: sent.company_id,
    company_name: sent.company_name,
    domain: sent.domain,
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
    can: { approve: false, reject: false, edit: false, revoke: false, copy: true, export: true },
    created_at: "2026-12-09T10:00:00.000Z",
    outreach: { can_mark_sent: false, blocked_reason: null, sent },
    ...over,
  });
  const html = (sent: OutreachMessageView, roles: Role[]) => inSession(roles, <OutreachCard view={draft(sent)} roles={roles} lastCopied={null} onChanged={noop} onStale={noop} />);

  it("a first message shows the follow-up line under its outcome and date", () => {
    const out = html(message(), ["researcher"]);
    expect(words(out)).toContain("Follow-up message");
    expect(words(out)).toContain("Write a follow-up to Northwind Logistics");
  });

  it("a follow-up message shows the tag next to the sent line and no follow-up block", () => {
    const out = html(ITEMS[3], ["reviewer"]);
    expect(words(out)).toContain("Marked as sent on 12 Dec 2026 by LinkedIn Follow-up");
    expect(words(out)).not.toContain("Write a follow-up");
    expect(words(out)).not.toContain("Follow-up message");
  });

  it("a replied first message shows the reason", () => {
    expect(words(html(ITEMS[2], ["admin"]))).toContain(FOLLOW_UP_OUTCOME_MESSAGE);
  });

  it("a Reviewer-only viewer sees the role sentence and no button", () => {
    const m = message({ follow_up_draft: { draft: null, can_request: false, reason: FOLLOW_UP_ROLE_MESSAGE } });
    const out = html(m, ["reviewer"]);
    expect(words(out)).toContain(FOLLOW_UP_ROLE_MESSAGE);
    expect(out).not.toContain("Write a follow-up");
  });
});
