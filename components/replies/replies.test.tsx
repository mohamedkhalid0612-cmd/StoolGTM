/**
 * The Replies screen of CR-018 phases F3 and F4, drawn to static markup (react-dom/server; the project has no browser test environment): every state of the page (loading, empty for each
 * switch, error with Try again, the list, Load more), the words of every class, state and hand-over reason, the answer link, the one action and its note, the Researcher's note with no
 * request, the links in the menus, and the button's rule as a plain function (one PUT, no optimistic update, the server's sentence on a refusal).
 *
 * PRIVACY: a reply's text is drawn as TEXT. A reply that holds tags (`<b>`, `<script>`) must show the characters, never markup; these tests fail if it ever becomes markup. Owner: WS-FE.
 */
import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { ReactElement } from "react";
import { HAND_OVER_REASONS, HAND_OVER_WORDS, type ReplyView } from "@/lib/contracts/replies";
import type { MeResponse } from "@/lib/contracts/org";
import type { Role } from "@/lib/contracts/status";
import { ApiClientError } from "@/lib/ui/api";
import { can } from "@/lib/ui/permissions";
import { HANDLED_FAILED, HANDLED_GONE, HANDLED_LABEL, NO_LINKEDIN_WRITE_NOTE, REPLIES_RESEARCHER_NOTE, REPLIES_RESEARCHER_TITLE, REPLY_TEXT_REMOVED } from "@/lib/ui/replies";
import { MenuSheet } from "@/components/shell/MenuSheet";
import { SessionContext, type Session } from "@/components/shell/SessionProvider";
import { navFor } from "@/components/shell/nav";
import { markReplyHandled } from "./handled";
import { ReplyCard, ReplyClassChip, ReplyStateChip } from "./ReplyCard";
import { RepliesBody, RepliesEmpty, RepliesFilter, RepliesForResearchers, RepliesPage } from "./RepliesView";

vi.mock("next/navigation", () => ({
  usePathname: () => "/replies",
  useRouter: () => ({ replace() {}, push() {}, refresh() {}, prefetch() {} }),
  useSearchParams: () => new URLSearchParams(),
}));

const NOW = new Date("2026-12-16T12:00:00.000Z");
const ago = (ms: number) => new Date(NOW.getTime() - ms).toISOString();
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

function session(roles: Role[]): Session {
  const me: MeResponse = { user: { id: "u_1", email: "sam@agency.example" }, org: { id: "o1", name: "Agency" }, roles };
  return { state: { status: "ready", me }, me, isAdmin: can(roles, "admin"), refresh: async () => {} };
}
/** Markup with the quote characters React escapes turned back into text. Angle brackets and ampersands in the person's words stay escaped (that is what is under test). */
const plain = (markup: string) => markup.replace(/&#x27;/g, "'").replace(/&quot;/g, '"');
const as = (roles: Role[], node: ReactElement) => plain(renderToStaticMarkup(<SessionContext.Provider value={session(roles)}>{node}</SessionContext.Provider>));
const html = (node: ReactElement) => plain(renderToStaticMarkup(node));
const text = (markup: string) => markup.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ");

const reply = (over: Partial<ReplyView> = {}): ReplyView => ({
  id: "00000000-0000-4000-c000-000000000001",
  company: { id: "co_1", name: "Brightfield Packaging" },
  contact_id: "ct_1",
  contact_name: "Maya Okafor",
  received_at: ago(3 * HOUR),
  text: "What does it cost for a team of 40?",
  state: "HANDED_OVER",
  class: "INTERESTED",
  hand_over: ["PRICE_OR_CONTRACT"],
  answer_draft_id: null,
  expires_at: ago(-27 * DAY),
  ...over,
});

const body = (over: Partial<Parameters<typeof RepliesBody>[0]> = {}) =>
  html(
    <RepliesBody
      filter="needs_you"
      items={[reply()]}
      total={1}
      hasMore={false}
      loadingMore={false}
      error={null}
      now={NOW}
      onMore={() => {}}
      onRetry={() => {}}
      onChanged={() => {}}
      {...over}
    />,
  );

describe("one reply", () => {
  it("shows the company as a link, the contact, when it arrived, the class and the state in words, and the text", () => {
    const out = html(<ReplyCard reply={reply()} now={NOW} />);
    expect(out).toContain('href="/companies/co_1"');
    expect(out).toContain("Brightfield Packaging");
    expect(out).toContain("Maya Okafor");
    expect(out).toContain("3 h ago");
    expect(out).toContain("Interested");
    expect(out).toContain("Waiting for you");
    expect(out).toContain("What does it cost for a team of 40?");
    expect(out).toContain('aria-label="Reply from Brightfield Packaging"');
  });

  it("shows why it needs a person, in the contract's own words, one line for each reason", () => {
    const out = html(<ReplyCard reply={reply({ hand_over: ["PRICE_OR_CONTRACT", "NOT_ENGLISH"] })} now={NOW} />);
    expect(out).toContain("Why it needs you");
    expect(out).toContain(HAND_OVER_WORDS.PRICE_OR_CONTRACT);
    expect(out).toContain(HAND_OVER_WORDS.NOT_ENGLISH);
  });

  it("every reason of the contract has its own sentence on the card, the two added later (not allowed to write, could not record a meeting) included", () => {
    for (const reason of HAND_OVER_REASONS) {
      const out = html(<ReplyCard reply={reply({ hand_over: [reason] })} now={NOW} />);
      expect(out, reason).toContain(HAND_OVER_WORDS[reason]);
      expect(HAND_OVER_WORDS[reason], reason).not.toMatch(/[\u2013\u2014]/);
    }
    expect(HAND_OVER_REASONS).toContain("NOT_ALLOWED");
    expect(HAND_OVER_REASONS).toContain("CANNOT_RECORD");
    expect(HAND_OVER_REASONS).toContain("ANSWERING_OFF");
    expect(html(<ReplyCard reply={reply({ class: "INTERESTED", hand_over: ["ANSWERING_OFF"] })} now={NOW} />)).toContain("automatic answers are off. Please reply to them yourself.");
    expect(html(<ReplyCard reply={reply({ state: "CLASSIFIED", hand_over: [] })} now={NOW} />)).toContain("Autopilot is working on this reply.");
    expect(html(<ReplyCard reply={reply({ hand_over: ["NOT_ALLOWED", "CANNOT_RECORD"] })} now={NOW} />)).toContain(HAND_OVER_WORDS.CANNOT_RECORD);
  });

  it("a reply with no reason has no 'Why it needs you' block", () => {
    expect(html(<ReplyCard reply={reply({ state: "CLOSED", hand_over: [], class: "NOT_NOW" })} now={NOW} />)).not.toContain("Why it needs you");
  });

  it("a reply that waits for a person has the one action, and says that the product does not write to LinkedIn", () => {
    const out = html(<ReplyCard reply={reply()} now={NOW} />);
    expect(out).toContain(HANDLED_LABEL);
    expect(out).toContain(NO_LINKEDIN_WRITE_NOTE);
    expect(out.split(HANDLED_LABEL).length - 1).toBe(1);
  });

  it("no other state has the action", () => {
    for (const state of ["NEW", "CLASSIFIED", "ANSWERED", "CLOSED"] as const) {
      const out = html(<ReplyCard reply={reply({ state, hand_over: [] })} now={NOW} />);
      expect(out, state).not.toContain(HANDLED_LABEL);
      expect(out, state).not.toContain(NO_LINKEDIN_WRITE_NOTE);
    }
  });

  it("while it waits for the server the button is busy; after the server answered the card says it is closed", () => {
    expect(html(<ReplyCard reply={reply()} now={NOW} phase={{ kind: "busy" }} />)).toMatch(/aria-busy="true"|Closing/);
    const done = html(<ReplyCard reply={reply({ state: "CLOSED" })} now={NOW} phase={{ kind: "done" }} />);
    expect(done).toContain("Marked as dealt with. This reply is closed.");
    expect(done).toContain('role="status"');
    expect(done).not.toContain(HANDLED_LABEL);
  });

  it("a refusal shows the server's sentence and the button stays", () => {
    const out = html(<ReplyCard reply={reply()} now={NOW} phase={{ kind: "error", message: "This reply is not waiting for you, so there is nothing to change." }} />);
    expect(out).toContain("This reply is not waiting for you, so there is nothing to change.");
    expect(out).toContain(HANDLED_LABEL);
  });

  it("links to the answer Autopilot wrote when there is one, in Approvals", () => {
    const withAnswer = html(<ReplyCard reply={reply({ state: "ANSWERED", answer_draft_id: "11111111-1111-4111-8111-111111111111", hand_over: [] })} now={NOW} />);
    expect(withAnswer).toContain('href="/approvals/11111111-1111-4111-8111-111111111111"');
    expect(withAnswer).toContain("Open the answer");
    expect(html(<ReplyCard reply={reply()} now={NOW} />)).not.toContain("Open the answer");
  });

  it("a text that was removed after 30 days says so, and there is no quote block", () => {
    const out = html(<ReplyCard reply={reply({ text: null, state: "CLOSED", class: "NOT_NOW", hand_over: [], received_at: ago(40 * DAY) })} now={NOW} />);
    expect(out).toContain(REPLY_TEXT_REMOVED);
    expect(out).not.toContain("<blockquote");
  });

  it("the reply's text is drawn as TEXT: tags show as words and never become markup", () => {
    const hostile = 'Hi <b>there</b>, see <a href="https://example.test/x">this</a> <script>alert("x")</script> <img src=x onerror=alert(1)>';
    const out = html(<ReplyCard reply={reply({ text: hostile })} now={NOW} />);
    expect(out).toContain("&lt;b&gt;there&lt;/b&gt;");
    expect(out).toContain("&lt;script&gt;");
    expect(out).toContain("&lt;img src=x onerror=alert(1)&gt;");
    // The only elements that could carry the person's words as markup are absent.
    expect(out).not.toContain("<script");
    expect(out).not.toContain("<img");
    expect(out).not.toMatch(/<a [^>]*href="https:\/\/example\.test/); // no link element made from the person's words (the text itself may show the characters)
    expect(out).not.toMatch(/<b>there/);
    // The text sits in one quote block, as a text node.
    expect(out).toContain('data-personal="reply-text"');
  });

  it("the contact's name is drawn as text too", () => {
    const out = html(<ReplyCard reply={reply({ contact_name: "<i>Maya</i>" })} now={NOW} />);
    expect(out).toContain("&lt;i&gt;Maya&lt;/i&gt;");
    expect(out).not.toContain("<i>Maya");
  });

  it("the words have no em dash or en dash", () => {
    const out = text(html(<ReplyCard reply={reply({ answer_draft_id: "x" })} now={NOW} />));
    expect(out).not.toMatch(/[–—]/);
  });

  it("the chips say the class and the state in words, and a reply not read yet says so", () => {
    expect(html(<ReplyClassChip value="UNSUBSCRIBE" />)).toContain("Asked us to stop");
    expect(html(<ReplyClassChip value={null} />)).toContain("Not read yet");
    expect(html(<ReplyStateChip state="ANSWERED" />)).toContain("Answered automatically");
  });
});

describe("the list under the switch", () => {
  it("shows a summary line and the replies, newest first, with no checkbox and no button for several", () => {
    const out = body({ items: [reply({ id: "a" }), reply({ id: "b", company: { id: "co_2", name: "Marlow Dairy" } })], total: 2 });
    expect(out).toContain("2 replies waiting for you, newest first");
    expect(out).toContain('aria-label="Replies, newest first"');
    expect(out).not.toContain('type="checkbox"');
    expect(out).not.toMatch(/all replies|every reply|select all/i);
  });

  it("is a skeleton while the first page loads and says what it is loading", () => {
    expect(body({ items: null })).toContain("Loading the replies");
  });

  it("an empty 'Needs you' says so and offers to show all; an empty 'All' says no replies yet", () => {
    const needs = body({ items: [], total: 0, onShowAll: () => {} });
    expect(needs).toContain("Nothing needs you");
    expect(needs).toContain("Show all replies");
    const all = html(<RepliesEmpty filter="all" onShowAll={() => {}} />);
    expect(all).toContain("No replies yet");
    expect(all).not.toContain("Show all replies");
  });

  it("a failed first page shows the sentence and Try again, and no list", () => {
    const out = body({ items: null, error: "We could not load the replies." });
    expect(out).toContain("We could not load the replies.");
    expect(out).toContain("Try again");
    expect(out).not.toContain('aria-label="Replies, newest first"');
  });

  it("Load more appears while there is another page, and a failed later page keeps the list with Try again", () => {
    expect(body({ hasMore: true, total: 45 })).toContain("Load more");
    expect(body({ hasMore: false })).not.toContain("Load more");
    const failed = body({ hasMore: true, total: 45, error: "Something went wrong." });
    expect(failed).toContain("Something went wrong.");
    expect(failed).toContain('aria-label="Replies, newest first"');
    expect(failed).not.toContain("Load more");
  });

  it("part of the list says how many are shown of how many", () => {
    expect(body({ hasMore: true, total: 45, items: Array.from({ length: 20 }, (_, i) => reply({ id: `r${i}` })) })).toContain("Showing 20 of 45 replies, newest first");
  });

  it("the switch has its two choices as a labelled group", () => {
    const out = html(<RepliesFilter value="needs_you" onChange={() => {}} />);
    expect(out).toContain("Needs you");
    expect(out).toContain("All");
    expect(out).toContain("Which replies to show");
  });
});

describe("roles", () => {
  it("a Reviewer and an Admin get the page with the loader (no reply yet: it is loading)", () => {
    for (const roles of [["reviewer"], ["admin"]] as Role[][]) {
      const out = as(roles, <RepliesPage />);
      expect(out, roles[0]).toContain("Replies");
      expect(out, roles[0]).toContain("Loading the replies");
      expect(out, roles[0]).toContain("Needs you");
      expect(out, roles[0]).not.toContain(REPLIES_RESEARCHER_TITLE);
    }
  });

  it("a Researcher gets one note, no switch, no loader and no list", () => {
    const out = as(["researcher"], <RepliesPage />);
    expect(out).toContain(REPLIES_RESEARCHER_TITLE);
    expect(out).toContain(REPLIES_RESEARCHER_NOTE);
    expect(out).not.toContain("Loading the replies");
    expect(out).not.toContain("Which replies to show");
    expect(out).not.toContain('aria-label="Replies, newest first"');
    expect(html(<RepliesForResearchers />)).toContain("Replies are for Reviewers and Admins");
  });

  it("the Replies link is in the phone menu for a Reviewer and an Admin and not for a Researcher, and the top navigation has no new pill", () => {
    for (const roles of [["admin"], ["reviewer"], ["researcher"]] as Role[][]) expect(navFor(roles).some((i) => i.href === "/replies"), roles.join()).toBe(false);
    const menu = (roles: Role[]) => html(<MenuSheet open={false} onClose={() => {}} items={navFor(roles)} pathname="/" orgName="Agency" email="sam@agency.example" roles={roles} signingOut={false} onSignOut={() => {}} />);
    expect(menu(["reviewer"])).toContain('href="/replies"');
    expect(menu(["admin"])).toContain('href="/replies"');
    expect(menu(["researcher"])).not.toContain('href="/replies"');
  });
});

describe("pressing 'I dealt with this on LinkedIn' (one request, no optimistic update)", () => {
  it("makes exactly one request, and shows the reply the server answered with", async () => {
    const closed = reply({ state: "CLOSED" });
    const markHandled = vi.fn().mockResolvedValue(closed);
    const result = await markReplyHandled("abc", { markHandled });
    expect(markHandled).toHaveBeenCalledTimes(1);
    expect(markHandled).toHaveBeenCalledWith("abc");
    expect(result).toEqual({ ok: true, reply: closed });
  });

  it("a refusal gives the server's own sentence and no reply, so nothing on the screen changes", async () => {
    const markHandled = vi.fn().mockRejectedValue(new ApiClientError(409, "CONFLICT", "This reply is not waiting for a person."));
    const result = await markReplyHandled("abc", { markHandled });
    expect(result).toEqual({ ok: false, message: "This reply is not waiting for a person." });
  });

  it("the server's bare 404 'Not found' is said in plain words, and nothing was changed", async () => {
    const markHandled = vi.fn().mockRejectedValue(new ApiClientError(404, "NOT_FOUND", "Not found"));
    const result = await markReplyHandled("abc", { markHandled });
    expect(result).toEqual({ ok: false, message: HANDLED_GONE });
    expect(HANDLED_GONE).toMatch(/Nothing was changed/);
    expect(HANDLED_GONE).not.toMatch(/[\u2013\u2014]/);
  });

  it("an error with no words falls back to a plain sentence that says nothing was changed", async () => {
    const result = await markReplyHandled("abc", { markHandled: vi.fn().mockRejectedValue("boom") });
    expect(result).toEqual({ ok: false, message: HANDLED_FAILED });
    expect(HANDLED_FAILED).toMatch(/Nothing was changed/);
  });
});
