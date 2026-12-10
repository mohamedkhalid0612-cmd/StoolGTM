import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { DRAFT_CONSENT_TEXT, DRAFT_FOOTER_REMINDER, type DraftQueue, type DraftQueueItem, type DraftSegmentView, type DraftView } from "@/lib/contracts/draft";
import type { MeResponse } from "@/lib/contracts/org";
import type { Role } from "@/lib/contracts/status";
import { groupEvidence, highlighted, WRITE_ROLE_TEXT, writeRoleReason, type ActiveLink } from "@/lib/ui/approvals";
import { can } from "@/lib/ui/permissions";
import { navFor } from "@/components/shell/nav";
import { SessionContext, type Session } from "@/components/shell/SessionProvider";
import { ApprovalsView, FilterBar, Flags, QueueBody, QueueCards, QueueTable } from "./ApprovalsView";
import { ApprovalView } from "./ApprovalView";
import { WriteControls } from "./CompanyDraftsCard";
import { ConsentBox } from "./ConsentBox";
import { DecisionPanel } from "./DecisionPanel";
import { DraftWaiting } from "./DraftWaiting";
import { EvidenceColumn } from "./EvidenceColumn";
import { Message } from "./Message";
import { Shortcuts } from "./Shortcuts";
import { Versions } from "./Versions";

vi.mock("next/navigation", () => ({
  usePathname: () => "/approvals",
  useRouter: () => ({ replace() {}, push() {}, refresh() {}, prefetch() {} }),
}));

const NOW = Date.parse("2026-12-10T12:00:00.000Z");
const ago = (ms: number) => new Date(NOW - ms).toISOString();
const noop = () => {};
/** The words of some markup, as a person reads them (tags removed, one space between words). */
const words = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").replace(/ ,/g, ",");

function session(roles: Role[]): Session {
  const me: MeResponse = { user: { id: "u1", email: "sam@agency.example" }, org: { id: "o1", name: "Agency" }, roles };
  return { state: { status: "ready", me }, me, isAdmin: can(roles, "admin"), refresh: async () => {} };
}
const inSession = (roles: Role[], node: React.ReactNode) => renderToStaticMarkup(<SessionContext.Provider value={session(roles)}>{node}</SessionContext.Provider>);

const segment = (type: DraftSegmentView["type"], text: string, facts: { id: string; claim: string; snippet?: string; url?: string }[] = []): DraftSegmentView => ({
  type,
  text,
  fact_ids: facts.map((f) => f.id),
  evidence: facts.map((f) => ({ fact_id: f.id, label: "VERIFIED_SOURCE", claim: f.claim, ...(f.snippet ? { snippet: f.snippet } : {}), ...(f.url ? { source_url: f.url } : {}), retrieved_at: "2026-11-19T10:00:00.000Z" })),
});

const DEPOT = { id: "f_3", claim: "Opening a new depot in Leeds", snippet: "We open our Leeds depot in March.", url: "https://northwind.example/news/leeds" };
const HIRING = { id: "f_4", claim: "Hiring HGV drivers", snippet: "We are hiring HGV drivers at all sites.", url: "https://northwind.example/careers" };

const SEGMENTS: DraftSegmentView[] = [
  segment("statement", "I saw that you are opening a new depot in Leeds.", [DEPOT]),
  segment("statement", "Your careers page says you are hiring HGV drivers, and the depot news says the same.", [HIRING, DEPOT]),
  segment("question", "Is the depot changing how you plan recruitment?"),
  segment("sender_statement", "We offer a free review of your hiring plan."),
];

const ALLOWED = { approve: true, reject: true, edit: true, revoke: false, copy: false, export: false };
const NONE = { approve: false, reject: false, edit: false, revoke: false, copy: false, export: false };

function view(over: Partial<DraftView> = {}): DraftView {
  return {
    id: "00000000-0000-4000-8000-000000000002",
    company_id: "00000000-0000-4000-8000-0000000000c1",
    company_name: "Northwind Logistics",
    domain: "northwind.example",
    country: "GB",
    version: 1,
    state: "DRAFT_READY",
    subject: "Your new depot in Leeds",
    segments: SEGMENTS,
    footer: DRAFT_FOOTER_REMINDER,
    validation: { passed: true, failures: [] },
    warnings: [],
    consent_required: false,
    consent_confirmed: false,
    requested_by_you: false,
    approved_at: null,
    rejection_reason: null,
    can: ALLOWED,
    created_at: ago(2 * 3_600_000),
    ...over,
  };
}

const panel = (v: DraftView, roles: Role[], over: Partial<React.ComponentProps<typeof DecisionPanel>> = {}) =>
  renderToStaticMarkup(<DecisionPanel view={v} roles={roles} newestVersion={v.version} consent={false} onConsent={noop} busy={null} onApprove={noop} onReject={noop} onEdit={noop} onRevoke={noop} onCopy={noop} onExport={noop} {...over} />);

/** The opening tag of the button with this text, to read its attributes. */
function button(html: string, text: string): string {
  const re = new RegExp(`<(?:button|a)\\b[^>]*>(?:(?!</(?:button|a)>)[\\s\\S])*?${text}(?:(?!</(?:button|a)>)[\\s\\S])*?</(?:button|a)>`);
  const m = re.exec(html);
  if (!m) throw new Error(`no button "${text}" in the markup`);
  return m[0];
}
const disabled = (html: string, text: string) => /aria-disabled="true"/.test(button(html, text)) || /\bdisabled=""/.test(button(html, text));

describe("the decision buttons (PRD §6.5, F5, F8)", () => {
  it("a reviewer on a clean draft sees Reject, Edit and Approve, all on, with the key hints", () => {
    const html = panel(view(), ["reviewer"]);
    for (const t of ["Reject…", "Edit", "Approve"]) expect(disabled(html, t)).toBe(false);
    expect(button(html, "Approve")).toContain('aria-keyshortcuts="A"');
    expect(button(html, "Reject…")).toContain('aria-keyshortcuts="R"');
    expect(button(html, "Edit")).toContain('aria-keyshortcuts="E"');
    expect(html).not.toContain(DRAFT_CONSENT_TEXT);
  });

  it("there is no send button and no bulk button, in any state, for any role", () => {
    const states = ["DRAFT_READY", "APPROVED", "EXPORTED", "NEEDS_RESOLUTION", "REJECTED", "REVOKED", "VOIDED", "GENERATING"] as const;
    for (const state of states) {
      for (const roles of [["admin"], ["reviewer"], ["researcher"]] as Role[][]) {
        const html = panel(view({ state, can: state === "APPROVED" ? { ...ALLOWED, revoke: true, copy: true, export: true } : ALLOWED }), roles);
        const labels = [...html.matchAll(/<button\b[^>]*>([\s\S]*?)<\/button>/g)].map((m) => m[1].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim());
        expect(labels.join(" | ")).not.toMatch(/\bsend\b|approve all|bulk|select all|export all/i);
      }
    }
  });

  it("Germany: the consent box shows the contract's words, and Approve is off until it is ticked", () => {
    const de = view({ country: "DE", consent_required: true, warnings: ["DE_CONSENT_REQUIRED"] });
    const unticked = panel(de, ["reviewer"], { consent: false });
    expect(unticked).toContain(DRAFT_CONSENT_TEXT);
    expect(unticked).toContain('type="checkbox"');
    expect(unticked).not.toMatch(/<input[^>]*checked/);
    expect(disabled(unticked, "Approve")).toBe(true);
    expect(unticked).toContain("Tick the consent box first");
    expect(button(unticked, "Approve")).toMatch(/aria-describedby="[^"]+"/); // the reason is tied to the button

    const ticked = panel(de, ["reviewer"], { consent: true });
    expect(ticked).toMatch(/<input[^>]*checked/);
    expect(disabled(ticked, "Approve")).toBe(false);
    expect(ticked).not.toContain("Tick the consent box first");
  });

  it("Germany: a viewer who may not approve cannot tick the box, and is told why Approve is off", () => {
    const de = view({ country: "DE", consent_required: true, can: NONE });
    const html = panel(de, ["researcher"], { consent: true });
    expect(html).toMatch(/<input[^>]*disabled/);
    expect(disabled(html, "Approve")).toBe(true);
    expect(html).toContain("Only a reviewer or admin can approve drafts");
  });

  it("a Researcher sees every decision button off, each with the reason in words", () => {
    const html = panel(view({ can: NONE }), ["researcher"]);
    for (const t of ["Reject…", "Edit", "Approve"]) expect(disabled(html, t)).toBe(true);
    expect(html).toContain("Only a reviewer or admin can reject drafts");
    expect(html).toContain("Only a reviewer or admin can edit drafts");
    expect(html).toContain("Only a reviewer or admin can approve drafts");
  });

  it("a company on hold: Approve is off and the reason names the hold", () => {
    const html = panel(view({ can: { ...ALLOWED, approve: false }, warnings: ["COMPANY_ON_HOLD"] }), ["reviewer"]);
    expect(disabled(html, "Approve")).toBe(true);
    expect(html).toContain("This company is on hold");
    expect(disabled(html, "Reject…")).toBe(false);
  });

  it("an approved draft offers Revoke, Copy email, Copy for LinkedIn and Export CSV, and says copying ends revoke", () => {
    const html = panel(view({ state: "APPROVED", approved_at: ago(60_000), can: { ...NONE, revoke: true, copy: true, export: true } }), ["reviewer"]);
    for (const t of ["Revoke approval", "Copy email", "Copy for LinkedIn", "Export CSV"]) expect(disabled(html, t)).toBe(false);
    expect(html).not.toContain(">Approve<");
    expect(html).toContain("Copying or exporting ends the option to revoke");
    expect(html).toContain("Email copy: subject, message and the footer reminder. LinkedIn copy: the message only.");
  });

  it("an exported draft has no Revoke, only the copy buttons", () => {
    const html = panel(view({ state: "EXPORTED", can: { ...NONE, copy: true, export: true } }), ["reviewer"]);
    expect(html).not.toContain("Revoke approval");
    for (const t of ["Copy email", "Copy for LinkedIn", "Export CSV"]) expect(disabled(html, t)).toBe(false);
    expect(html).toContain("Copying again is allowed");
  });

  it("an older version, a draft that needs a person, a rejected and a voided draft have no decision buttons on", () => {
    expect(disabled(panel(view({ can: NONE, version: 1 }), ["reviewer"], { newestVersion: 3 }), "Approve")).toBe(true);
    expect(panel(view({ can: NONE, version: 1 }), ["reviewer"], { newestVersion: 3 })).toContain("A newer version of this draft exists");
    for (const state of ["NEEDS_RESOLUTION", "REJECTED", "VOIDED"] as const) {
      const html = panel(view({ state, can: NONE }), ["reviewer"]);
      expect(html).not.toContain("Approve");
      expect(html).not.toContain("Revoke");
      expect(html).not.toContain("Copy email");
    }
  });

  it("while a request is running the other buttons are off", () => {
    const html = panel(view(), ["reviewer"], { busy: "approve" });
    expect(disabled(html, "Edit")).toBe(true);
    expect(disabled(html, "Reject…")).toBe(true);
  });

  it("an approved draft in Germany shows that consent was confirmed, not a box to tick", () => {
    const html = panel(view({ state: "APPROVED", country: "DE", consent_required: true, consent_confirmed: true, can: { ...NONE, revoke: true, copy: true, export: true } }), ["reviewer"]);
    expect(html).toContain("Prior consent was confirmed when this draft was approved");
    expect(html).not.toContain('type="checkbox"');
  });

  it("the consent box is its own component, with the contract's sentence and a plain hint", () => {
    const html = renderToStaticMarkup(<ConsentBox checked={false} onChange={noop} />);
    expect(html).toContain(DRAFT_CONSENT_TEXT);
    expect(html).toContain("This company is in Germany. Approve stays off until this box is ticked.");
  });
});

describe("the message and its evidence (PRD §6.6, AC63)", () => {
  const groups = groupEvidence(SEGMENTS);
  const render = (active: ActiveLink = null, segments = SEGMENTS, validation: DraftView["validation"] = { passed: true, failures: [] }) => {
    const lit = highlighted(segments, active);
    return {
      message: renderToStaticMarkup(<Message segments={segments} validation={validation} groups={groupEvidence(segments)} litSentences={lit.sentences} onActive={noop} />),
      evidence: renderToStaticMarkup(<EvidenceColumn groups={groupEvidence(segments)} litSources={lit.sources} onActive={noop} />),
    };
  };

  it("numbers every sentence and makes each one reachable by keyboard", () => {
    const { message } = render();
    expect(message).toContain('aria-label="Message, sentence by sentence"');
    expect([...message.matchAll(/<li id="draft-sentence-(\d)" tabindex="0"/g)].map((m) => m[1])).toEqual(["1", "2", "3", "4"]);
    expect(message).toContain("Sentence 1. ");
  });

  it("links each statement to its evidence cards: a keyboard-reachable 'Source N' link and an aria-describedby on the sentence", () => {
    const { message } = render();
    expect(message).toMatch(/id="draft-sentence-1"[^>]*aria-describedby="draft-source-f_3"/);
    expect(message).toMatch(/id="draft-sentence-2"[^>]*aria-describedby="draft-source-f_4 draft-source-f_3"/);
    expect(message).toContain('href="#draft-source-f_3"');
    expect(message).toContain('href="#draft-source-f_4"');
    expect(message).toMatch(/Source 1<span class="sr-only">: Opening a new depot in Leeds/);
  });

  it("shows one evidence card per fact, with the source link, the date and the quote", () => {
    const { evidence } = render();
    expect(evidence.match(/<article /g)).toHaveLength(2); // f_3 is cited twice but has one card
    expect(evidence).toContain('id="draft-source-f_3"');
    expect(evidence).toContain('id="draft-source-f_4"');
    expect(evidence).toContain("We open our Leeds depot in March.");
    expect(evidence).toContain('href="https://northwind.example/news/leeds"');
    expect(evidence).toContain('rel="noopener noreferrer"');
    expect(evidence).toContain("Open the page on northwind.example");
    expect(evidence).toMatch(/Retrieved 19 Nov 2026/);
    expect(evidence).toContain('href="#draft-sentence-1"'); // back to the sentences that use it
    expect(evidence).toContain('href="#draft-sentence-2"');
    expect(evidence).toContain("Used in");
  });

  it("hover and focus: the cards of the active sentence light up, and the sentences of the active card", () => {
    const bySentence = render({ kind: "sentence", number: 2 });
    expect(bySentence.message.match(/shadow-\[inset_0_0_0_2px_var\(--p-brand\)\]/g)).toHaveLength(1);
    expect(bySentence.evidence.match(/bg-accent-soft/g)).toHaveLength(2); // both cards cited by sentence 2
    const byCard = render({ kind: "source", key: "f_4" });
    expect(byCard.message.match(/bg-accent-soft/g)).toHaveLength(1); // only sentence 2 cites f_4
    expect(byCard.evidence.match(/bg-accent-soft/g)).toHaveLength(1);
    const none = render(null);
    expect(none.message).not.toContain("bg-accent-soft");
    expect(none.evidence).not.toContain("bg-accent-soft");
  });

  it("says that a question and a sentence about you need no company fact, and flags a statement with no source", () => {
    const { message, evidence } = render();
    expect(message).toContain("A question: no company fact needed.");
    expect(message).toContain("About your own offer: no company fact needed.");
    const bad = render(null, [segment("statement", "You are the biggest operator in the north.")]);
    expect(bad.message).toContain("No source: a statement about the company must cite one.");
    expect(bad.evidence).toContain("Sentence 1 says");
    expect(bad.evidence).toContain("without a source");
    expect(evidence).not.toContain("without a source");
  });

  it("marks the sentence that failed our checks with the reason, never with the draft text", () => {
    const validation = { passed: false, failures: [{ rule: "V3" as const, segment: 0, message: "A number does not appear in the quote it cites." }] };
    const { message } = render(null, SEGMENTS, validation);
    expect(message).toContain("Failed our checks:");
    expect(message).toContain("A number does not appear in the quote it cites.");
  });

  it("untrusted text is shown as text: markup in a sentence or a quote is escaped, and a script address is never linked", () => {
    const hostile = [
      segment("statement", '<img src=x onerror="alert(1)"> and <script>alert(2)</script>', [{ id: "f_9", claim: "<b>bold claim</b>", snippet: "<iframe src=//evil.example></iframe>", url: "javascript:alert(3)" }]),
    ];
    const { message, evidence } = render(null, hostile);
    for (const html of [message, evidence]) {
      expect(html).not.toMatch(/<img[ >]/);
      expect(html).not.toContain("<script");
      expect(html).not.toContain("<iframe");
      expect(html).not.toContain("<b>bold claim</b>");
    }
    expect(message).toContain("&lt;img src=x onerror=&quot;alert(1)&quot;&gt;");
    expect(evidence).toContain("&lt;iframe src=//evil.example&gt;&lt;/iframe&gt;");
    expect(evidence).not.toContain('href="javascript:');
    expect(evidence).toContain("No page address was stored.");
  });

  it("a fact with no stored quote or date says so, and the page never invents one", () => {
    const { evidence } = render(null, [segment("statement", "Something.", [{ id: "f_7", claim: "A claim" }])]);
    expect(evidence).toContain("No quote was stored for this fact.");
    expect(evidence).toContain("No page address was stored.");
  });

  it("the footer reminder text is the server's (the page shows it as it receives it)", () => {
    expect(view().footer).toBe(DRAFT_FOOTER_REMINDER);
    expect(groups.cards).toHaveLength(2);
  });
});

describe("the queue (AC26)", () => {
  const item = (over: Partial<DraftQueueItem>): DraftQueueItem => ({
    id: "00000000-0000-4000-8000-000000000001",
    company_id: "00000000-0000-4000-8000-0000000000c1",
    company_name: "Northwind Logistics",
    domain: "northwind.example",
    country: "GB",
    version: 2,
    state: "DRAFT_READY",
    score: { met: 4, not_met: 0, unknown: 0 },
    flags: [],
    waiting_since: ago(2 * 3_600_000),
    ...over,
  });
  const items = [
    item({}),
    item({ id: "00000000-0000-4000-8000-000000000003", company_name: "Lumen Wholesale", domain: "lumen.example", flags: ["WARNINGS", "INJECTION"], waiting_since: ago(5 * 3_600_000), score: { met: 3, not_met: 1, unknown: 0 } }),
    item({ id: "00000000-0000-4000-8000-000000000004", company_name: "Falke Logistik GmbH", domain: "falke.example", country: "DE", flags: ["DE_CONSENT"], waiting_since: ago(26 * 3_600_000), score: null }),
  ];
  const counts = { all: 3, warnings: 1, de: 1 };

  it("shows company, score, flags and waiting time for each draft, as a table and as phone cards", () => {
    const table = renderToStaticMarkup(<QueueTable items={items} now={NOW} />);
    for (const h of ["Company", "Score", "Flags", "Waiting"]) expect(table).toContain(`>${h}</th>`);
    expect(table).toContain("Northwind Logistics");
    expect(words(table)).toContain("4 met, 0 not met, 0 unknown");
    expect(words(table)).toContain("3 met, 1 not met, 0 unknown");
    expect(table).toContain("No score");
    expect(table).toContain("Warnings");
    expect(table).toContain("Instruction-like text");
    expect(table).toContain("DE consent");
    expect(table).toContain("2 h");
    expect(table).toContain("1 d");
    expect(table).toContain('href="/approvals/00000000-0000-4000-8000-000000000003"');
    expect(table).toContain('aria-label="Review the draft for Lumen Wholesale"');
    const cards = renderToStaticMarkup(<QueueCards items={items} now={NOW} />);
    expect(cards.match(/<article /g)).toHaveLength(3);
    expect(cards).toContain("falke.example · DE · version 2");
  });

  it("each row opens one draft: no checkbox, no select-all, no bulk button", () => {
    const html = renderToStaticMarkup(<QueueBody data={{ items, counts }} error={null} filter="all" onFilter={noop} onRetry={noop} now={NOW} />);
    expect(html).not.toContain('type="checkbox"');
    expect(html).not.toMatch(/approve all|select all|bulk|send/i);
    expect(html.match(/>Review</g)).toHaveLength(3);
  });

  it("lists the longest waiting first", () => {
    const html = renderToStaticMarkup(<QueueTable items={[...items].reverse()} now={NOW} />);
    // The table shows what it is given; the page sorts. This keeps the row order stable for the same input.
    expect(html.indexOf("Falke")).toBeLessThan(html.indexOf("Lumen"));
    const body = renderToStaticMarkup(<QueueBody data={{ items: [items[0], items[1], items[2]], counts }} error={null} filter="all" onFilter={noop} onRetry={noop} now={NOW} />);
    const table = body.slice(body.indexOf("<table"), body.indexOf("</table>"));
    expect(table.indexOf("Falke")).toBeLessThan(table.indexOf("Lumen"));
    expect(table.indexOf("Lumen")).toBeLessThan(table.indexOf("Northwind"));
  });

  it("filters: All, Warnings and Germany (DE), each with the server's count; the chosen one is pressed", () => {
    const html = renderToStaticMarkup(<FilterBar value="warnings" counts={counts} onChange={noop} />);
    expect(html).toContain("All · 3");
    expect(html).toContain("Warnings · 1");
    expect(html).toContain("Germany (DE) · 1");
    expect(html).toMatch(/aria-pressed="true"[^>]*>(?:(?!<\/button>)[\s\S])*Warnings/);
    expect(html).toMatch(/aria-pressed="false"[^>]*>(?:(?!<\/button>)[\s\S])*All/);
  });

  it("the Warnings filter shows only drafts with a warning; the DE filter only German ones; a count of drafts is announced", () => {
    const only = (filter: "warnings" | "de") => renderToStaticMarkup(<QueueBody data={{ items, counts }} error={null} filter={filter} onFilter={noop} onRetry={noop} now={NOW} />);
    const w = only("warnings");
    expect(w).toContain("1 draft shown");
    expect(w).toContain("Lumen Wholesale");
    expect(w).not.toContain("Falke Logistik");
    const de = only("de");
    expect(de).toContain("Falke Logistik");
    expect(de).not.toContain("Lumen Wholesale");
    expect(renderToStaticMarkup(<QueueBody data={{ items, counts }} error={null} filter="all" onFilter={noop} onRetry={noop} now={NOW} />)).toContain("3 drafts shown, longest waiting first");
  });

  it("empty queue, empty filter, loading and a failed load each say what is happening and what to do", () => {
    const base = { onFilter: noop, onRetry: noop, now: NOW, filter: "all" as const };
    const empty = renderToStaticMarkup(<QueueBody {...base} data={{ items: [], counts: { all: 0, warnings: 0, de: 0 } }} error={null} />);
    expect(empty).toContain("Nothing is waiting for approval");
    expect(empty).toContain("Go to companies");

    const none: DraftQueue = { items: [item({})], counts: { all: 1, warnings: 0, de: 0 } };
    const filtered = renderToStaticMarkup(<QueueBody {...base} data={none} error={null} filter="de" />);
    expect(filtered).toContain("No drafts match this filter");
    expect(filtered).toContain("Show all drafts");

    const loading = renderToStaticMarkup(<QueueBody {...base} data={null} error={null} />);
    expect(loading).toContain('role="status"');
    expect(loading).toContain("Loading the approval queue");

    const failed = renderToStaticMarkup(<QueueBody {...base} data={null} error="The server did not answer." />);
    expect(failed).toContain('role="alert"');
    expect(failed).toContain("Could not load the queue");
    expect(failed).toContain("The server did not answer.");
    expect(failed).toContain("Try again");
  });

  it("flags are words with an explanation; no flags is read out as 'No flags'", () => {
    expect(renderToStaticMarkup(<Flags flags={[]} />)).toContain("No flags");
    const html = renderToStaticMarkup(<Flags flags={["DE_CONSENT"]} />);
    expect(html).toContain("DE consent");
    expect(html).toContain("This company is in Germany. Approve stays off until you confirm prior consent.");
  });

  it("the page: a Researcher gets the read-only notice; a reviewer does not; both see the same plain heading and no send or bulk words", () => {
    const researcher = inSession(["researcher"], <ApprovalsView />);
    expect(researcher).toContain("View only");
    expect(researcher).toContain("Only a reviewer or admin can approve, edit, reject, copy or export them.");
    const reviewer = inSession(["reviewer"], <ApprovalsView />);
    expect(reviewer).not.toContain("View only");
    for (const html of [researcher, reviewer]) {
      expect(html).toContain("<h1");
      expect(html).toContain("Approvals");
      expect(html).toContain("Nothing is sent by this product");
      expect(html).toContain("There is no bulk approve");
      expect(html).toContain("Loading the approval queue");
    }
  });
});

describe("the approval page, states and chrome", () => {
  it("shows a loading state first, with a status line, and no buttons that could act", () => {
    const html = inSession(["reviewer"], <ApprovalView id="00000000-0000-4000-8000-000000000002" />);
    expect(html).toContain('role="status" aria-label="Loading draft"');
    expect(html).toContain("Back to approvals");
    expect(html).not.toContain("Approve");
    expect(html).not.toContain("Reject");
  });

  it("lists the five shortcuts with their keys, in words", () => {
    const html = renderToStaticMarkup(<Shortcuts />);
    for (const [key, label] of [["A", "Approve"], ["R", "Reject"], ["E", "Edit"], ["J", "Next draft"], ["K", "Previous draft"]]) {
      expect(html).toContain(`>${key}</kbd>${label}`);
    }
    expect(html).toContain("They work when you are not typing in a box.");
  });

  it("lists the versions newest first, marks the one you are on and links the others", () => {
    const html = renderToStaticMarkup(
      <Versions
        currentId="b"
        versions={[
          { id: "c", version: 3, state: "DRAFT_READY", created_at: ago(3_600_000) },
          { id: "b", version: 2, state: "REJECTED", created_at: ago(2 * 86_400_000) },
          { id: "a", version: 1, state: "REJECTED", created_at: ago(5 * 86_400_000) },
        ]}
      />,
    );
    expect(html).toContain("Version 2 (you are here)");
    expect(html).toContain('href="/approvals/c"');
    expect(html).toContain('href="/approvals/a"');
    expect(html).not.toContain('href="/approvals/b"');
    expect(html).toContain("Newest");
    expect(html.indexOf("Version 3")).toBeLessThan(html.indexOf("Version 1"));
    expect(html).toContain('aria-current="true"');
  });

  it("versions: loading and empty say so", () => {
    expect(renderToStaticMarkup(<Versions versions={null} currentId="x" />)).toContain("Reading the versions");
    expect(renderToStaticMarkup(<Versions versions={[]} currentId="x" />)).toContain("No versions yet.");
  });

  it("the waiting state names the company, and in development shows the task and what to tell Claude Code", () => {
    const writing = renderToStaticMarkup(<DraftWaiting company="Marlow Dairy" waiting={null} />);
    expect(writing).toContain('role="status"');
    expect(writing).toContain("Writing a draft for Marlow Dairy. This takes up to a minute.");
    const waiting = renderToStaticMarkup(<DraftWaiting company="Marlow Dairy" waiting={{ taskId: "task-123", message: "Waiting for the AI step.", lastError: "Sentence 2 had no source." }} />);
    expect(waiting).toContain("Waiting for the AI step.");
    expect(waiting).toContain("process the pending AI tasks");
    expect(waiting).toContain("task-123");
    expect(waiting).toContain("Sentence 2 had no source.");
  });
});

describe("'Write a draft' is for a Researcher or Admin (PRD 5.2)", () => {
  /** What the card shows for a person with these roles, when the company and the draft would allow writing. */
  const controls = (roles: Role[], stateReason: string | null = null) => {
    const roleReason = writeRoleReason(roles);
    return renderToStaticMarkup(<WriteControls label="Write a draft" primary blocked={roleReason ?? stateReason} mayWrite={!roleReason} mayDecide={can(roles, "review")} onWrite={noop} />);
  };

  it("a person who holds only the Reviewer role sees the button off, with the reason in words that the button points to", () => {
    const html = controls(["reviewer"]);
    expect(disabled(html, "Write a draft")).toBe(true);
    const id = /aria-describedby="([^"]+)"/.exec(button(html, "Write a draft"))?.[1];
    expect(id).toBeTruthy();
    expect(html).toContain(`id="${id}"`);
    expect(words(html)).toContain(WRITE_ROLE_TEXT);
    expect(words(html)).not.toContain("You can write drafts and read them");
  });

  it("a Researcher and an Admin may write; the Researcher is also told what they cannot decide", () => {
    for (const roles of [["researcher"], ["admin"], ["reviewer", "researcher"]] as Role[][]) expect(disabled(controls(roles), "Write a draft")).toBe(false);
    expect(words(controls(["researcher"]))).toContain("You can write drafts and read them. Only a reviewer or admin can approve, edit, reject or copy one.");
    expect(words(controls(["admin"]))).not.toContain("Only a reviewer or admin can approve");
  });

  it("the company's own reason still shows for someone who may write, and the role reason comes first for someone who may not", () => {
    expect(words(controls(["admin"], "This company is on hold. Release the hold before writing a draft."))).toContain("on hold");
    expect(words(controls(["reviewer"], "This company is on hold."))).toContain(WRITE_ROLE_TEXT);
    expect(words(controls(["reviewer"], "This company is on hold."))).not.toContain("on hold");
  });

  it("there is still no send button or bulk button next to it", () => {
    for (const roles of [["admin"], ["reviewer"], ["researcher"]] as Role[][]) expect(controls(roles)).not.toMatch(/\bsend\b|approve all|bulk/i);
  });
});

describe("the navigation (decision 16)", () => {
  it("has Approvals right after Companies, for every role", () => {
    for (const roles of [["admin"], ["reviewer"], ["researcher"]] as Role[][]) {
      const labels = navFor(roles).map((n) => n.label);
      expect(labels).toContain("Approvals");
      expect(labels.indexOf("Approvals")).toBe(labels.indexOf("Companies") + 1);
      expect(navFor(roles).find((n) => n.label === "Approvals")?.href).toBe("/approvals");
    }
  });
});
