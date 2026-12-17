/**
 * The shell pieces of CR-018 phases F3 and F4, drawn to static markup: the Replies link (in the phone menu and in the account menu, for a Reviewer or an Admin only, never as a new top
 * navigation tab), and the two new bell items (a reply that needs you and a booked meeting) with their icon, their words and their link. A bell item never carries a reply's text, a
 * contact's name or a link to a profile: every role reads the bell. Owner: WS-FE.
 */
import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { HAND_OVER_REASONS, HAND_OVER_WORDS } from "@/lib/contracts/replies";
import type { NotificationItem } from "@/lib/contracts/notifications";
import { describeNotification } from "@/lib/ui/shell-notifications";
import { navFor } from "./nav";
import { MenuSheet } from "./MenuSheet";
import { NotificationsPanelBody } from "./NotificationsBell";
import type { NotificationsModel } from "./useNotifications";

vi.mock("next/navigation", () => ({
  usePathname: () => "/dashboard",
  useRouter: () => ({ replace() {}, push() {}, refresh() {}, prefetch() {} }),
}));

const NOW = new Date("2026-12-16T12:00:00.000Z");
const HOUR = 3_600_000;
const uuid = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");
const DASHES = /[\u2013\u2014]/;

const reply = (reasons: Extract<NotificationItem, { kind: "reply_needs_you" }>["reasons"], isRead = false): NotificationItem => ({
  key: `reply_needs_you:${uuid(7)}`,
  kind: "reply_needs_you",
  at: new Date(NOW.getTime() - 3 * HOUR).toISOString(),
  read: isRead,
  actor: null,
  company: { id: uuid(100), name: "Brightfield Packaging" },
  reply_id: uuid(7),
  reasons,
});
const meeting = (): NotificationItem => ({
  key: `meeting_booked:${uuid(8)}`,
  kind: "meeting_booked",
  at: new Date(NOW.getTime() - 2 * HOUR).toISOString(),
  read: false,
  actor: null,
  company: { id: uuid(101), name: "Riverside Cold Storage" },
  outreach_id: uuid(8),
});

describe("the words of the two new bell items", () => {
  it("a reply that needs you: the company in bold, the first reason in the contract's words, the time, a link to Replies", () => {
    const v = describeNotification(reply(["PRICE_OR_CONTRACT"]), NOW);
    expect(v.sentence).toBe("Brightfield Packaging replied and needs you");
    expect(v.parts).toEqual([{ text: "Brightfield Packaging", strong: true }, { text: " replied and needs you" }]);
    expect(v.detail).toBe(`${HAND_OVER_WORDS.PRICE_OR_CONTRACT} · 3 h ago`);
    expect(v.href).toBe("/replies");
    expect(v.icon).toBe("reply");
    expect(v.unread).toBe(true);
  });

  it("more than one reason says how many more, in plain words", () => {
    const v = describeNotification(reply(["COMPLAINT", "LEGAL_OR_PRIVACY", "UNCLEAR"]), NOW);
    expect(v.detail).toBe(`${HAND_OVER_WORDS.COMPLAINT} And 2 more. · 3 h ago`);
  });

  it("every hand-over reason has words in the grey line", () => {
    for (const r of HAND_OVER_REASONS) expect(describeNotification(reply([r]), NOW).detail, r).toContain(HAND_OVER_WORDS[r]);
  });

  it("a booked meeting: the company, the time, a link to the company page", () => {
    const v = describeNotification(meeting(), NOW);
    expect(v.sentence).toBe("A meeting was booked with Riverside Cold Storage");
    expect(v.detail).toBe("2 h ago");
    expect(v.href).toBe(`/companies/${uuid(101)}`);
    expect(v.icon).toBe("meeting");
  });

  it("an item carries no id of a person, no contact name and no dash", () => {
    for (const item of [reply(["ARE_YOU_A_BOT"]), meeting()]) {
      const v = describeNotification(item, NOW);
      expect(`${v.sentence} ${v.detail} ${v.href}`).not.toMatch(DASHES);
      expect(`${v.sentence} ${v.detail}`).not.toMatch(/linkedin\.com|https?:/);
    }
  });
});

describe("the bell panel draws both", () => {
  const model = (items: NotificationItem[]): NotificationsModel => ({
    status: "ready",
    items,
    unread: items.filter((i) => !i.read).length,
    asOf: NOW.toISOString(),
    windowDays: 30,
    actionError: null,
    refresh: async () => {},
    retry: async () => {},
    markRead() {},
    markAllRead: async () => {},
  });

  it("rows link to the Replies page and to the company, in bold company names", () => {
    const out = renderToStaticMarkup(<NotificationsPanelBody model={model([reply(["NOT_ENGLISH"]), meeting()])} onPick={() => {}} />);
    expect(out).toContain('href="/replies"');
    expect(out).toContain(`href="/companies/${uuid(101)}"`);
    expect(out).toContain("<b>Brightfield Packaging</b>");
    expect(out).toContain("<b>Riverside Cold Storage</b>");
    expect(out).toContain(HAND_OVER_WORDS.NOT_ENGLISH);
  });
});

describe("the Replies link", () => {
  const sheet = (roles: string[]) =>
    renderToStaticMarkup(<MenuSheet open={false} onClose={() => {}} items={navFor(roles as never)} pathname="/dashboard" orgName="Agency" email="sam@agency.example" roles={roles} signingOut={false} onSignOut={() => {}} />);

  it("the phone menu has it for a Reviewer and an Admin, and not for a Researcher", () => {
    for (const roles of [["reviewer"], ["admin"], ["researcher", "reviewer"]]) {
      const out = sheet(roles);
      expect(out, roles.join()).toContain('href="/replies"');
      expect(out, roles.join()).toContain("Replies");
    }
    expect(sheet(["researcher"])).not.toContain('href="/replies"');
  });

  it("it is not a top navigation tab for any role (the header has no room)", () => {
    for (const roles of [["researcher"], ["reviewer"], ["admin"]] as const) expect(navFor([...roles]).map((n) => n.href)).not.toContain("/replies");
  });

  it("the account menu has it under the same rule (it draws its links only when open, so the rule is read from the source)", () => {
    const src = read("./AccountMenu.tsx");
    expect(src).toContain("{canSeeReplies(roles) ? (");
    expect(src).toContain("href={REPLIES_HREF}");
    expect(src).toContain("{REPLIES_LINK_LABEL}");
  });
});
