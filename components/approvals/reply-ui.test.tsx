/**
 * Approvals for an ANSWER to a reply (CR-018 phase F4, draft sequence 3), drawn to static markup: the "Reply" tag in the queue table, the phone cards and the company page chain, the fixed
 * sentence with the link to the Replies page, the answer rules A1 to A10 in the contract's words, a failed answer rule in plain words, the Versions card of an answer, the title, no reader
 * score for an answer, and the badge of an answer that Autopilot approved. The reply's own text and the contact's name are never on a draft view. Owner: WS-FE.
 */
import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { DRAFT_RULE_TEXT, DRAFT_RULES_REPLY, type DraftHistoryItem, type DraftQueueItem, type DraftView } from "@/lib/contracts/draft";
import { failureLines, reasonsFromError, stateNote, whyOff } from "@/lib/ui/approvals";
import { chainOf, draftTitle, isFollowUp, isReply, REPLY_NOTE, REPLY_TAG, replyCheckLines, sequenceOf } from "@/lib/ui/followup";
import { releasedByAutopilot } from "@/lib/ui/autopilot";
import { AutopilotBadge } from "@/components/autopilot/parts";
import { ReplyTag } from "@/components/outreach/parts";
import { QueueCards, QueueTable } from "./ApprovalsView";
import { FollowUpChain } from "./FollowUpChain";
import { ReplyChecks, ReplyNote } from "./FollowUpParts";
import { Versions } from "./Versions";

vi.mock("next/navigation", () => ({
  usePathname: () => "/approvals",
  useRouter: () => ({ replace() {}, push() {}, refresh() {}, prefetch() {} }),
}));

const NOW = Date.parse("2026-12-16T12:00:00.000Z");
const ago = (ms: number) => new Date(NOW - ms).toISOString();
const words = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .replace(/ ([,:.])/g, "$1")
    .trim();
const DASHES = /[–—]/;
const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");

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
const answer = (over: Partial<DraftView> = {}): DraftView => ({
  id: "00000000-0000-4000-8000-000000000050",
  company_id: "00000000-0000-4000-8000-0000000000c1",
  company_name: "Northwind Logistics",
  domain: "northwind.example",
  country: "GB",
  version: 1,
  state: "DRAFT_READY",
  subject: "Re: your reply",
  segments: [{ type: "sender_statement", text: "Thanks for coming back to me.", fact_ids: [], evidence: [] }],
  footer: "x",
  validation: { passed: true, failures: [] },
  warnings: [],
  consent_required: false,
  consent_confirmed: false,
  requested_by_you: false,
  approved_at: null,
  rejection_reason: null,
  can: { approve: true, reject: true, edit: true, revoke: false, copy: false, export: false },
  created_at: ago(3_600_000),
  sequence: 3,
  follow_up_to: null,
  reply_to_id: "00000000-0000-4000-c000-000000000008",
  ...over,
});

describe("the queue tags an answer to a reply", () => {
  const first = item({});
  const followUp = item({ id: "00000000-0000-4000-8000-000000000002", company_name: "Castle Storage", sequence: 2 });
  const reply = item({ id: "00000000-0000-4000-8000-000000000003", company_name: "Kestrel Freight", domain: "kestrel.example", sequence: 3 });

  it("an answer row has the Reply tag and an aria-label that says answer; the others are as before", () => {
    const table = renderToStaticMarkup(<QueueTable items={[first, followUp, reply]} now={NOW} />);
    const rows = table.split("<tr").filter((r) => r.includes('<th scope="row"'));
    expect(words(rows[0])).not.toContain("Reply");
    expect(words(rows[1])).not.toContain("Reply");
    expect(words(rows[2])).toContain(REPLY_TAG);
    expect(table).toContain('aria-label="Review the answer for Kestrel Freight"');
    expect(table).toContain('aria-label="Review the follow-up for Castle Storage"');
    expect(table).toContain('aria-label="Review the draft for Northwind Logistics"');
  });

  it("the phone cards carry the tag on the answer only", () => {
    const cards = renderToStaticMarkup(<QueueCards items={[first, reply]} now={NOW} />);
    const articles = cards.split("<article").slice(1);
    expect(words(articles[0])).not.toContain("Reply");
    expect(words(articles[1])).toContain("Reply");
  });

  it("a queue with no answer has no Reply tag at all", () => {
    expect(words(renderToStaticMarkup(<QueueTable items={[first]} now={NOW} />))).not.toContain("Reply");
  });

  it("the tag has words of its own and a description, and no dash", () => {
    const html = renderToStaticMarkup(<ReplyTag />);
    expect(words(html)).toContain("Reply");
    expect(words(html)).not.toMatch(DASHES);
  });
});

describe("the strip at the top of an answer", () => {
  it("says the fixed sentence and links to the Replies page, and nothing from the reply itself", () => {
    const html = renderToStaticMarkup(<ReplyNote />);
    expect(REPLY_NOTE).toBe("This answers a reply. Read it on the Replies page.");
    expect(words(html)).toContain(REPLY_NOTE);
    expect(html).toContain('href="/replies"');
    expect(words(html)).not.toMatch(DASHES);
  });

  it("is wired into the approval page for an answer only, and the reader score block is not drawn for one", () => {
    const src = read("./ApprovalView.tsx");
    expect(src).toContain("{isReply(view) ? <ReplyNote /> : null}");
    expect(src).toMatch(/editing \|\| isReply\(view\) \|\| !personaPanelApplies/);
    expect(src).toContain("<ReplyChecks />");
  });

  it("the badge of an answer Autopilot approved is the one of F1, and an approval by a person shows nothing", () => {
    expect(releasedByAutopilot(answer({ state: "APPROVED", approved_at: ago(1000), approved_via: "autopilot" }))).toBe(true);
    expect(releasedByAutopilot(answer({ state: "APPROVED", approved_at: ago(1000), approved_via: "person" }))).toBe(false);
    expect(words(renderToStaticMarkup(<AutopilotBadge />))).toContain("Autopilot");
  });
});

describe("what we checked on an answer", () => {
  it("lists A1 to A10 with the contract's words, and none of V1 to V7", () => {
    const html = renderToStaticMarkup(<ReplyChecks />);
    expect(words(html)).toContain("What we checked");
    for (const rule of DRAFT_RULES_REPLY) expect(words(html)).toContain(`${rule}: ${DRAFT_RULE_TEXT[rule]}`);
    for (const v of ["V1:", "V4:", "V7:"]) expect(words(html)).not.toContain(v);
    expect(replyCheckLines()).toHaveLength(10);
    expect(words(html)).not.toMatch(DASHES);
  });

  it("a failed answer rule shows in plain words with the sentence number and the rule's own sentence, never the text", () => {
    const lines = failureLines({ passed: false, failures: [{ rule: "A2", segment: 1, message: "This answer names a price. An answer may not." }] });
    expect(lines).toEqual([{ where: "Sentence 2", message: "This answer names a price. An answer may not.", rule: DRAFT_RULE_TEXT.A2 }]);
    expect(DRAFT_RULE_TEXT.A2).toBe("No price, amount of money, discount or currency.");
  });

  it("the server's own refusal of an answer is split by rule, A10 included", () => {
    const reasons = reasonsFromError("x", { "segments.1": "A2: No price named. A10: Write it in English." });
    expect(reasons).toEqual([
      { where: "Sentence 2", text: "No price named." },
      { where: "Sentence 2", text: "Write it in English." },
    ]);
  });
});

describe("the page and the words of an answer", () => {
  it("is sequence 3, is neither a first message nor a follow-up, and the title names the answer", () => {
    expect(sequenceOf(answer())).toBe(3);
    expect(isReply(answer())).toBe(true);
    expect(isFollowUp(answer())).toBe(false);
    expect(isReply({ sequence: 1 })).toBe(false);
    expect(draftTitle(answer())).toBe("Answer to a reply from Northwind Logistics");
  });

  it("a failed or rejected answer says what to do next in its own words", () => {
    const failed = answer({ state: "NEEDS_RESOLUTION", validation: { passed: false, failures: [{ rule: "A1", segment: 0, message: "A link that is not yours." }] } });
    const note = stateNote(failed, 1, 1);
    expect(note?.text).toMatch(/This answer failed our checks/);
    expect(note?.text).toMatch(/Replies page/);
    expect(whyOff("approve", failed, ["reviewer"], 1)).toBe("This answer failed our checks, so it needs a person. It can't be approved, edited or copied.");
    expect(whyOff("approve", answer({ state: "REJECTED" }), ["reviewer"], 1)).toMatch(/Replies page/);
    for (const text of [note?.text ?? "", whyOff("approve", failed, ["reviewer"], 1)]) expect(text).not.toMatch(DASHES);
  });

  it("the Versions card of an answer lists only the answer chain and says so", () => {
    const all: DraftHistoryItem[] = [
      { id: "a1", version: 1, state: "DRAFT_READY", sequence: 1, created_at: ago(5 * 86_400_000) },
      { id: "r2", version: 2, state: "DRAFT_READY", sequence: 3, created_at: ago(3_600_000) },
      { id: "r1", version: 1, state: "REJECTED", sequence: 3, created_at: ago(86_400_000) },
    ];
    const html = renderToStaticMarkup(<Versions versions={chainOf(all, 3) ?? []} currentId="r2" reply />);
    expect(words(html)).toContain("Every version of this answer. Only the newest can be acted on.");
    expect(html).toContain('href="/approvals/r1"');
    expect(html).not.toContain("/approvals/a1");
  });
});

describe("the company page", () => {
  const all: DraftHistoryItem[] = [
    { id: "a2", version: 2, state: "DRAFT_READY", sequence: 1, created_at: ago(2 * 86_400_000) },
    { id: "r2", version: 2, state: "DRAFT_READY", sequence: 3, created_at: ago(3_600_000) },
    { id: "r1", version: 1, state: "REJECTED", sequence: 3, created_at: ago(86_400_000) },
  ];

  it("lists the answers under their own heading with the Reply tag, a link to the newest, and no write button", () => {
    const html = renderToStaticMarkup(<FollowUpChain versions={chainOf(all, 3) ?? []} kind="reply" />);
    expect(words(html)).toContain("Answers to replies");
    expect(words(html)).toContain("Reply");
    expect(html).toContain('href="/approvals/r2"');
    expect(words(html)).toContain("Open the answer");
    expect(html).toContain('href="/approvals/r1"');
    expect(html).not.toContain("<button");
    expect(words(html)).not.toMatch(DASHES);
  });

  it("the company drafts card draws the answer chain next to the first messages (it loads its own list, so the wiring is checked in the source)", () => {
    const src = read("./CompanyDraftsCard.tsx");
    expect(src).toContain("chainOf(list, 3)");
    expect(src).toContain('<FollowUpChain versions={answers} kind="reply" />');
  });
});
