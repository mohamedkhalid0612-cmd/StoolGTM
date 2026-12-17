import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { createRef } from "react";
import type { MeResponse } from "@/lib/contracts/org";
import type { Role } from "@/lib/contracts/status";
import { can } from "@/lib/ui/permissions";
import { buildSeedFeed, viewFor } from "@/lib/ui/mocks/notifications";
import { SessionContext, type Session } from "./SessionProvider";
import { AppShell } from "./AppShell";
import { navFor } from "./nav";
import { SearchDialog } from "./SearchDialog";
import { NotificationsBell, NotificationsPanelBody } from "./NotificationsBell";
import type { NotificationsModel } from "./useNotifications";

const state = vi.hoisted(() => ({ model: null as unknown, wide: true }));

vi.mock("next/navigation", () => ({
  usePathname: () => "/dashboard",
  useRouter: () => ({ replace() {}, push() {}, refresh() {}, prefetch() {} }),
}));
vi.mock("./useNotifications", () => ({ useNotifications: () => state.model }));
vi.mock("./useMediaQuery", () => ({ useIsWide: () => state.wide }));

const NOW = Date.parse("2026-12-08T12:00:00.000Z");
const board = viewFor(buildSeedFeed("notifications", "u_1", NOW), "u_1", NOW);

function model(over: Partial<NotificationsModel> = {}): NotificationsModel {
  return {
    status: "ready",
    items: board.items,
    unread: board.unread,
    asOf: new Date(NOW).toISOString(),
    windowDays: 30,
    actionError: null,
    refresh: async () => {},
    retry: async () => {},
    markRead() {},
    markAllRead: async () => {},
    ...over,
  };
}

function session(roles: Role[]): Session {
  const me: MeResponse = { user: { id: "u1", email: "sam@agency.example" }, org: { id: "o1", name: "Agency" }, roles };
  return { state: { status: "ready", me }, me, isAdmin: can(roles, "admin"), refresh: async () => {} };
}

const count = (haystack: string, needle: string) => haystack.split(needle).length - 1;

describe("the bell in the top bar (App frame board row 8)", () => {
  it("says 'Notifications, 3 unread' and shows the number", () => {
    state.model = model();
    state.wide = true;
    const html = renderToStaticMarkup(<NotificationsBell />);
    expect(html).toContain('aria-label="Notifications, 3 unread"');
    expect(html).toContain(">3</i>");
    expect(html).toContain('aria-haspopup="dialog"');
    expect(html).toContain('aria-expanded="false"');
  });

  it("shows no number when everything is read, and 99+ above 99 (the full number stays in the name)", () => {
    state.model = model({ unread: 0 });
    expect(renderToStaticMarkup(<NotificationsBell />)).toContain('aria-label="Notifications"');
    state.model = model({ unread: 120 });
    const many = renderToStaticMarkup(<NotificationsBell />);
    expect(many).toContain('aria-label="Notifications, 120 unread"');
    expect(many).toContain(">99+</i>");
  });

  it("shows no number while loading or after an error", () => {
    for (const status of ["loading", "error"] as const) {
      state.model = model({ status, items: [], unread: 5 });
      const html = renderToStaticMarkup(<NotificationsBell />);
      expect(html).toContain('aria-label="Notifications"');
      expect(html).not.toContain("unread");
    }
  });

  it("is 44 px round (the library's IconButton)", () => {
    state.model = model();
    expect(renderToStaticMarkup(<NotificationsBell />)).toContain("size-11");
  });

  it("on a phone the closed panel is a dialog named Notifications and holds nothing yet", () => {
    state.model = model();
    state.wide = false;
    const html = renderToStaticMarkup(<NotificationsBell />);
    state.wide = true;
    expect(html).toContain('<dialog');
    expect(html).toContain('aria-label="Notifications"');
    expect(html).not.toContain("Mark all as read");
  });
});

describe("the panel's states", () => {
  const render = (m: NotificationsModel, onClose?: () => void) => renderToStaticMarkup(<NotificationsPanelBody model={m} onPick={() => {}} onClose={onClose} />);

  it("a list: sentences in bold names, the grey line, links, three unread rows and Mark all as read", () => {
    const html = render(model());
    expect(html).toContain("Mark all as read");
    expect(html).toContain("Notifications</h2>");
    expect(html).toContain("<b>Draycott Chilled Foods</b>");
    expect(html).toContain("Researched · 1 h ago");
    expect(html).toContain("Import ");
    expect(html).toContain("<b>trade-show-leads.csv</b>");
    expect(html).toContain("14 accepted, 2 on hold, 1 duplicate, 1 rejected · 1 h ago");
    expect(html).toContain("<b>22 companies shortlisted</b>");
    expect(html).toContain("Shortlist ready to confirm · 1 h ago");
    expect(html).toContain('href="/companies/co_sample_draycott"');
    expect(html).toContain('href="/discover"');
    expect(html).toContain("Holtby Cold Chain");
    expect(html).toContain("was put on hold by a teammate");
    expect(html).toContain("Offers selected for ICP version 4");
    expect(count(html, "Unread: ")).toBe(3); // read in words, not only by colour and dot
    expect(count(html, "<li>")).toBe(10);
    expect(html).toContain("Showing the last 30 days");
  });

  it("everything read: no Mark all as read and no 'Unread:'", () => {
    const html = render(model({ unread: 0, items: board.items.map((i) => ({ ...i, read: true })) }));
    expect(html).not.toContain("Mark all as read");
    expect(html).not.toContain("Unread: ");
    expect(count(html, "<li>")).toBe(10);
  });

  it("empty: No notifications yet, with the window in words", () => {
    const html = render(model({ items: [], unread: 0 }));
    expect(html).toContain("No notifications yet");
    expect(html).toContain("from the last 30 days show here");
    expect(html).not.toContain("<li>");
  });

  it("loading: a status line and three grey placeholder rows", () => {
    const html = render(model({ status: "loading", items: [], unread: 0 }));
    expect(html).toContain("Loading notifications…");
    expect(html).toContain('role="status"');
    expect(count(html, "animate-pulse")).toBeGreaterThanOrEqual(3);
    expect(html).toContain("motion-reduce:animate-none");
  });

  it("error: says what happened and offers Try again, as an alert", () => {
    const html = render(model({ status: "error", items: [], unread: 0 }));
    expect(html).toContain("We could not load your notifications.");
    expect(html).toContain("Try again");
    expect(html).toContain('role="alert"');
    expect(html).not.toContain("Mark all as read");
  });

  it("a failed mark-as-read shows its message above the list and keeps the list", () => {
    const html = render(model({ actionError: "We could not reach the server. Check your connection and try again." }));
    expect(html).toContain("We could not reach the server.");
    expect(html).toContain('role="alert"');
    expect(count(html, "<li>")).toBe(10);
  });

  it("a Close button only when the panel has its own (the phone's)", () => {
    expect(render(model())).not.toContain("Close notifications");
    expect(render(model(), () => {})).toContain('aria-label="Close notifications"');
  });

  it("a follow-up that is due (CR-015 phase B): its words, the company as plain text, a link to the Due list, and an icon that is not the only signal", () => {
    const item = {
      kind: "follow_up_due",
      key: "follow_up_due:00000000-0000-4000-9000-000000000001",
      at: "2026-12-07T00:00:00.000Z",
      read: false,
      actor: null,
      company: { id: "co_1", name: "Harbour <b>Cold</b> Chain" },
      outreach_id: "00000000-0000-4000-9000-000000000001",
      channel: "linkedin",
      follow_up_on: "2026-12-07",
    } as (typeof board.items)[number];
    const html = render(model({ items: [item], unread: 1 }));
    expect(html).toContain("Follow-up due: ");
    expect(html).toContain("<b>Harbour &lt;b&gt;Cold&lt;/b&gt; Chain</b>");
    expect(html).not.toContain("<b>Cold</b>");
    expect(html).toContain("LinkedIn message, follow-up date 7 Dec 2026 · Yesterday");
    expect(html).toContain('href="/outreach?filter=due"');
    expect(html).toContain("Unread: ");
    expect(html).not.toContain("\u2014");
  });

  it("the LinkedIn companion (CR-016 phase E2): a stop and an accepted request, with the company as plain text, an icon that is not the only signal, and no person's name", () => {
    const stop = {
      kind: "linkedin_needs_person",
      key: "linkedin_needs_person:00000000-0000-4000-9000-000000000011",
      at: "2026-12-08T11:48:00.000Z",
      read: false,
      actor: null,
      company: { id: "co_1", name: "Harbour <b>Cold</b> Chain" },
      task_id: "00000000-0000-4000-9000-000000000011",
      task_kind: "MESSAGE",
      code: "LOGIN_NEEDED",
    } as (typeof board.items)[number];
    const accepted = {
      kind: "linkedin_connection_accepted",
      key: "linkedin_connection_accepted:00000000-0000-4000-9000-000000000012",
      at: "2026-12-08T10:00:00.000Z",
      read: true,
      actor: null,
      company: { id: "co_2", name: "Marlow Dairy" },
      contact_id: "00000000-0000-4000-9000-000000000012",
    } as (typeof board.items)[number];
    const html = render(model({ items: [stop, accepted], unread: 1 }));
    expect(html).toContain("The LinkedIn companion stopped at ");
    expect(html).toContain("<b>Harbour &lt;b&gt;Cold&lt;/b&gt; Chain</b>");
    expect(html).toContain(": a person is needed");
    expect(html).toContain("Login needed. Log in to LinkedIn in the companion&#x27;s window. · 12 min ago");
    expect(html).toContain('href="/linkedin?state=finished"');
    expect(html).toContain("A contact accepted your request at ");
    expect(html).toContain("<b>Marlow Dairy</b>");
    expect(html).toContain('href="/companies/co_2#linkedin-contacts"');
    expect(count(html, "Unread: ")).toBe(1);
    expect(count(html, "<li>")).toBe(2);
    expect(html).not.toContain("<b>Cold</b>");
    expect(html).not.toMatch(/https?:\/\/(?!www\.w3\.org)/);
    expect(html).not.toMatch(/[\u2014\u2013]/);
  });

  it("a company name that looks like markup is shown as text", () => {
    const item = { ...board.items[0], company: { id: "c1", name: "<img src=x onerror=alert(1)>" } } as (typeof board.items)[number];
    const html = render(model({ items: [item], unread: 1 }));
    expect(html).not.toContain("<img src=x");
    expect(html).toContain("&lt;img src=x onerror=alert(1)&gt;");
  });
});

describe("the search dialog (App frame board rows 6 and 7)", () => {
  const pages = navFor(["admin"]);
  const render = (open: boolean) => renderToStaticMarkup(<SearchDialog open={open} onClose={() => {}} returnFocusRef={createRef<HTMLButtonElement>()} pages={pages} />);

  it("closed: a dialog named Search with nothing inside", () => {
    const html = render(false);
    expect(html).toContain('<dialog aria-label="Search"');
    expect(html).not.toContain("<input");
  });

  it("open: a combobox over a listbox, the first hint, and a Close button for each size", () => {
    const html = render(true);
    expect(html).toContain('role="combobox"');
    expect(html).toContain('aria-label="Search companies and pages"');
    expect(html).toContain('aria-autocomplete="list"');
    expect(html).toContain('aria-expanded="false"'); // nothing to choose yet
    expect(html).toContain("Type part of a company name or website address, or a page name.");
    expect(html).toContain('placeholder="Search companies and pages"');
    expect(html).toContain("Esc");
    expect(count(html, 'aria-label="Close search"')).toBe(2); // the round button from 768 px, the text button on a phone
    expect(html).toContain('role="status"');
    expect(html).not.toContain('role="listbox"');
  });

  it("is a full-screen sheet on a phone and a 640 px box from 768 px", () => {
    const html = render(false);
    expect(html).toContain("h-dvh");
    expect(html).toContain("md:w-[640px]");
    expect(html).toContain("md:h-fit");
  });
});

describe("the app shell's top bar", () => {
  const shell = (roles: Role[]) => {
    state.model = model();
    return renderToStaticMarkup(
      <SessionContext.Provider value={session(roles)}>
        <AppShell>page</AppShell>
      </SessionContext.Provider>,
    );
  };

  it("has Search, then the bell, then your initials, then the Menu button for narrow screens", () => {
    const html = shell(["admin"]);
    const search = html.indexOf('aria-label="Search"');
    const bell = html.indexOf('aria-label="Notifications, 3 unread"');
    const account = html.indexOf("SA");
    const menu = html.indexOf('aria-label="Menu"');
    expect(search).toBeGreaterThan(0);
    expect(bell).toBeGreaterThan(search);
    expect(menu).toBeGreaterThan(bell);
    expect(account).toBeGreaterThan(0);
  });

  it("the search button names its shortcut and opens a dialog", () => {
    const html = shell(["reviewer"]);
    expect(html).toContain('aria-keyshortcuts="Control+K Meta+K"');
    expect(html).toContain('aria-haspopup="dialog"');
  });

  it("every role gets Search and the bell; the closed search lists no pages, so a reviewer still sees no Members", () => {
    for (const role of ["admin", "researcher", "reviewer"] as const) {
      const html = shell([role]);
      expect(html).toContain('aria-label="Search"');
      expect(html).toContain('aria-label="Notifications, 3 unread"');
    }
    expect(shell(["reviewer"])).not.toContain("Members");
    expect(shell(["researcher"])).not.toContain("Members");
    expect(shell(["admin"])).toContain("Members");
  });
});
