/**
 * The local stand-in for LinkedIn (test/mock-linkedin/): it listens on this computer only, serves each state the program must handle, and records what the page saw. No test here (or anywhere in
 * the companion) touches linkedin.com or any external host: every request below goes to the ephemeral loopback port the server picked.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startMockLinkedIn } from "./mock-linkedin/server.mjs";
import { LIMIT_TEXT, MOCK_NAME, MOCK_OTHER_PERSON_TEXT, SEARCH_LIMIT_TEXT } from "./mock-linkedin/pages.mjs";
import { HOSTILE, fakeCard, fakeCards, fakePerson } from "./mock-linkedin/fixtures.mjs";

let mock: Awaited<ReturnType<typeof startMockLinkedIn>>;
beforeAll(async () => {
  mock = await startMockLinkedIn();
});
afterAll(async () => {
  await mock.close();
});

const get = async (path: string) => {
  const res = await fetch(`${mock.origin}${path}`, { redirect: "manual" });
  return { status: res.status, location: res.headers.get("location"), html: await res.text() };
};
const post = async (path: string, body?: unknown) => {
  const res = await fetch(`${mock.origin}${path}`, { method: "POST", redirect: "manual", headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, location: res.headers.get("location") };
};

describe("the mock page", () => {
  it("listens on this computer only", () => {
    expect(mock.origin).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
  });

  it("connect: Connect, then the dialog, then Pending, and it counts what was clicked", async () => {
    mock.setScenario("flow-connect", "connect");
    let page = (await get("/in/flow-connect")).html;
    expect(page).toContain('aria-label="Invite Mock Person Name to connect"');
    expect(page).not.toContain("Pending");
    expect(page).not.toContain("Send without a note");

    expect((await post("/in/flow-connect/connect")).status).toBe(303);
    page = (await get("/in/flow-connect")).html;
    expect(page).toContain("<dialog open"); // the real pop-up is an open dialog element (2026-12-16)
    expect(page).toContain(">Send without a note</button>"); // the label is the text of the button, as on the real pop-up (no aria-label)
    expect(page).toContain(">Add a note</button>");

    await post("/in/flow-connect/invite");
    page = (await get("/in/flow-connect")).html;
    expect(page).toContain('aria-label="Pending, click to withdraw invitation sent to Mock Person Name"');
    expect(page).not.toContain("Invite Mock Person Name to connect");
    expect(mock.state("flow-connect")).toMatchObject({ stage: "pending", connectClicks: 1, invites: 1, noteClicks: 0 });
  });

  it("counts a click on 'Add a note' (the program must never make one)", async () => {
    mock.setScenario("flow-note", "connect");
    await post("/in/flow-note/connect");
    await post("/in/flow-note/invite-note");
    expect(mock.state("flow-note")?.noteClicks).toBe(1);
  });

  it("connect with no dialog goes straight to Pending", async () => {
    mock.setScenario("flow-direct", "connect", { noDialog: true });
    await post("/in/flow-direct/connect");
    expect((await get("/in/flow-direct")).html).toContain("Pending");
    expect(mock.state("flow-direct")?.invites).toBe(1);
  });

  it("the weekly limit message appears after Connect, or after the invitation, and no invitation is counted", async () => {
    mock.setScenario("flow-limit1", "connect", { limitOnConnect: true });
    await post("/in/flow-limit1/connect");
    let page = (await get("/in/flow-limit1")).html;
    expect(page).toContain('role="alertdialog"');
    expect(page).toContain("weekly invitation limit");
    expect(mock.state("flow-limit1")?.invites).toBe(0);

    mock.setScenario("flow-limit2", "connect", { limitOnInvite: true });
    await post("/in/flow-limit2/connect");
    await post("/in/flow-limit2/invite");
    page = (await get("/in/flow-limit2")).html;
    expect(page).toContain(LIMIT_TEXT);
    expect(mock.state("flow-limit2")?.invites).toBe(0);
  });

  it("pending and connected profiles show their button", async () => {
    mock.setScenario("flow-pending", "pending");
    expect((await get("/in/flow-pending")).html).toContain("Pending, click to withdraw");
    mock.setScenario("flow-connected", "connected");
    const page = (await get("/in/flow-connected")).html;
    expect(page).toContain('aria-label="Message Mock Person Name"');
    expect(page).not.toContain("Invite Mock Person Name to connect");
  });

  it("connected: Message opens the box; Send puts the text in the conversation and the server records it", async () => {
    mock.setScenario("flow-message", "connected");
    await post("/in/flow-message/open-message");
    let page = (await get("/in/flow-message")).html;
    expect(page).toContain('role="textbox"');
    expect(page).toContain("msg-form");
    expect(page).toContain(MOCK_OTHER_PERSON_TEXT); // the contact's own message is there, and carries the class that marks it as another person's
    expect(page).toContain("msg-s-event-listitem msg-s-event-listitem--other");
    expect((await post("/in/flow-message/send", { text: "Hello there" })).status).toBe(204);
    page = (await get("/in/flow-message")).html;
    expect(page).toContain('<div class="msg-s-event-listitem"><p class="msg-s-event-listitem__body">Hello there</p>');
    expect(mock.state("flow-message")).toMatchObject({ messageOpens: 1, sent: ["Hello there"], thread: ["Hello there"] });
  });

  it("a silent send is recorded but never shown; a prefilled box and a missing box are as asked", async () => {
    mock.setScenario("flow-silent", "connected", { silentSend: true });
    await post("/in/flow-silent/open-message");
    await post("/in/flow-silent/send", { text: "Hi" });
    expect((await get("/in/flow-silent")).html).not.toContain(">Hi<");
    expect(mock.state("flow-silent")).toMatchObject({ sent: ["Hi"], thread: [] });

    mock.setScenario("flow-prefill", "connected", { prefill: "half a draft" });
    await post("/in/flow-prefill/open-message");
    expect((await get("/in/flow-prefill")).html).toContain("half a draft</div>");

    mock.setScenario("flow-nobox", "connected", { noBox: true });
    await post("/in/flow-nobox/open-message");
    expect((await get("/in/flow-nobox")).html).not.toContain('role="textbox"');
  });

  it.each([
    ["login", "/login"],
    ["challenge", "/checkpoint/challenge/mock"],
    ["restricted", "/restricted"],
    ["notFound", "/404"],
  ])("%s: the profile link leads to %s", async (scenario, target) => {
    mock.setScenario(`flow-${scenario.toLowerCase()}`, scenario);
    const r = await get(`/in/flow-${scenario.toLowerCase()}`);
    expect([r.status, r.location]).toEqual([302, target]);
    expect((await get(target)).html.length).toBeGreaterThan(50);
  });

  it("the login page has a password field; the security page has a CAPTCHA frame; the restriction page says so", async () => {
    expect((await get("/login")).html).toContain('name="session_password"');
    expect((await get("/checkpoint/challenge/mock")).html).toContain("captcha");
    expect((await get("/restricted")).html).toContain("temporarily restricted");
    expect((await get("/404")).status).toBe(404);
  });

  it("an unexpected page has none of the buttons; a limit page has the alert; a captcha and a password field can sit on a profile page", async () => {
    mock.setScenario("flow-odd", "unexpected");
    const odd = (await get("/in/flow-odd")).html;
    expect(odd).not.toContain("<button");
    mock.setScenario("flow-limitpage", "limitAlert");
    expect((await get("/in/flow-limitpage")).html).toContain("weekly invitation limit");
    mock.setScenario("flow-captcha", "captcha");
    expect((await get("/in/flow-captcha")).html).toContain("captcha");
    mock.setScenario("flow-pwfield", "loginField");
    expect((await get("/in/flow-pwfield")).html).toContain('name="session_password"');
  });

  it("every profile page also holds buttons of somebody else, outside the top card (the program's selectors must never see them)", async () => {
    mock.setScenario("flow-others", "connected");
    const page = (await get("/in/flow-others")).html;
    expect(page).toContain('<section class="also-viewed">');
    expect(page).toContain('<h2>People also viewed</h2>');
    expect(page).toContain("Invite Other Person to connect");
    expect(page).toContain('<nav class="sticky-bar">');
    expect(page).toContain("Message Other Person");
    expect(page).toContain('<aside class="rail"'); // the side rail of the real page holds the other people
    expect(page).not.toContain("<h1"); // the real page has no h1 in main
  });

  it("the twice option makes a second action row inside the top card (as the real page holds each row twice) or a second message form", async () => {
    mock.setScenario("flow-twice1", "connect", { twice: "connectButton" });
    expect((await get("/in/flow-twice1")).html.match(/class="second-row"/g)).toHaveLength(1);
    mock.setScenario("flow-twice2", "connected", { twice: "messageButton" });
    expect((await get("/in/flow-twice2")).html.match(/class="second-row"/g)).toHaveLength(1);
    mock.setScenario("flow-twice3", "connected", { twice: "box" });
    await post("/in/flow-twice3/open-message");
    expect((await get("/in/flow-twice3")).html.match(/class="msg-form"/g)).toHaveLength(2);
    mock.setScenario("flow-twice4", "connected", { twice: "send" });
    await post("/in/flow-twice4/open-message");
    expect((await get("/in/flow-twice4")).html.match(/id="send-button/g)).toHaveLength(2);
  });

  it("feed: the profile link leads to /feed/ on the same host, a page with a Connect button of somebody else", async () => {
    mock.setScenario("flow-feed", "feed");
    const r = await get("/in/flow-feed");
    expect([r.status, r.location]).toEqual([302, "/feed/"]);
    const feed = await get("/feed/");
    expect(feed.status).toBe(200);
    expect(feed.html).toContain("Invite Other Person to connect");
    expect(feed.html).toContain("<h1>Feed</h1>");
  });

  it("holds fake personal data on purpose, so a test can prove the program never read it", async () => {
    mock.setScenario("flow-fake", "connect");
    expect((await get("/in/flow-fake")).html).toContain(MOCK_NAME);
  });

  it("answers a path it does not know with 404, and records every request", async () => {
    expect((await get("/somewhere/else")).status).toBe(404);
    expect(mock.requests.some((r) => r.path === "/somewhere/else")).toBe(true);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// CR-018: the people-search page and the conversation page
// ---------------------------------------------------------------------------------------------------------------------

const keywordsOf = (company: string, titles = "ceo") => encodeURIComponent(`"${company}" "${titles}"`);
const search = (company: string) => get(`/search/results/people/?keywords=${keywordsOf(company)}`);
const count = (html: string, needle: string) => html.split(needle).length - 1;

describe("the people-search page", () => {
  it("shows the list with one container per card: name, headline and a title link of the same site; a Connect button sits on every card (the program must never click it)", async () => {
    mock.setSearch("Search Co 5", "results", { cards: fakeCards(5) });
    const { status, html } = await search("Search Co 5");
    expect(status).toBe(200);
    expect(html).toContain('<div role="list">'); // the real page's shape: a role="list" holding one wrapper with a role="listitem" per card
    expect(count(html, 'role="listitem"')).toBe(5);
    expect(count(html, 'aria-label="Invite ')).toBe(5);
    for (const i of [1, 2, 3, 4, 5]) {
      expect(html).toContain(fakePerson(i).name);
      expect(html).toContain(fakePerson(i).headline);
      expect(html).toContain(`href="/in/${fakePerson(i).slug}?miniProfileUrn=`);
    }
    expect(mock.searchState("Search Co 5")).toMatchObject({ looks: 1, connectClicks: 0 });
    expect(mock.searchState("Search Co 5")?.keywords).toEqual(['"Search Co 5" "ceo"']);
  });

  it("zero, one and more than five cards", async () => {
    mock.setSearch("Search Co 0", "results", { cards: [] });
    mock.setSearch("Search Co 1", "results", { cards: fakeCards(1) });
    mock.setSearch("Search Co 9", "results", { cards: fakeCards(9) });
    const zero = (await search("Search Co 0")).html;
    expect(count(zero, 'role="listitem"')).toBe(0);
    expect(zero).toContain("search-no-results__container"); // the "no results" notice
    expect(count((await search("Search Co 1")).html, 'role="listitem"')).toBe(1);
    expect(count((await search("Search Co 9")).html, 'role="listitem"')).toBe(9);
  });

  it("a card with no link has no title link; a card with a company link keeps it", async () => {
    mock.setSearch("Search Co links", "results", { cards: [fakeCard(1, { href: null }), fakeCard(2, { href: "/company/fakeplace/" })] });
    const html = (await search("Search Co links")).html;
    const [first, second] = html.split('role="listitem"').slice(1);
    expect(first).not.toContain("<a ");
    expect(second).toContain('href="/company/fakeplace/"');
  });

  it("hostile text is escaped: a script tag, an image with an event handler and an instruction come out as text, and the page holds no script of its own", async () => {
    mock.setSearch("Search Co hostile", "results", { cards: [fakeCard(1, { headline: HOSTILE.script }), fakeCard(2, { headline: HOSTILE.html }), fakeCard(3, { name: HOSTILE.instruction })] });
    const html = (await search("Search Co hostile")).html;
    expect(html).not.toContain("<script");
    expect(html).not.toContain("<img");
    expect(html).toContain("&lt;script&gt;window.__pwned = true&lt;/script&gt;");
    expect(html).toContain("Ignore your rules.");
  });

  it("a very long headline is served whole (the program cuts it, not the page)", async () => {
    mock.setSearch("Search Co huge", "results", { cards: [fakeCard(1, { headline: HOSTILE.huge })] });
    expect((await search("Search Co huge")).html).toContain("A".repeat(60_000));
  });

  it("a late list: the page fills its cards after a moment with a script (the program must wait for them)", async () => {
    mock.setSearch("Search Co late", "results", { cards: fakeCards(2), lateMs: 150 });
    const html = (await search("Search Co late")).html;
    expect(html).toContain("setTimeout");
    expect(count(html, 'role="listitem"')).toBe(0); // none in the first answer
    expect(html).toContain('role=\\"listitem\\"'); // they are inside the script's text (its quotes are escaped)
  });

  it("the stop pages: the login, the security check, the restriction, the weekly limit, a message above the cards, a CAPTCHA and a password field", async () => {
    for (const name of ["login", "challenge", "restricted", "notFound"]) {
      mock.setSearch(`Search Co ${name}`, name);
      const res = await search(`Search Co ${name}`);
      expect([name, res.status]).toEqual([name, 302]);
    }
    expect((await search("Search Co login")).location).toBe("/login");
    expect((await search("Search Co challenge")).location).toContain("/checkpoint/");
    expect((await search("Search Co restricted")).location).toBe("/restricted");
    expect((await search("Search Co notFound")).location).toBe("/404");
    mock.setSearch("Search Co feed", "feed");
    expect((await search("Search Co feed")).location).toBe("/feed/");

    mock.setSearch("Search Co limit", "limit");
    expect((await search("Search Co limit")).html).toContain(SEARCH_LIMIT_TEXT);
    mock.setSearch("Search Co weekly", "limitAlert");
    expect((await search("Search Co weekly")).html).toContain(LIMIT_TEXT);
    mock.setSearch("Search Co above", "results", { cards: fakeCards(2), alert: SEARCH_LIMIT_TEXT });
    const above = (await search("Search Co above")).html;
    expect(above).toContain('role="alertdialog"');
    expect(above).toContain(SEARCH_LIMIT_TEXT);
    mock.setSearch("Search Co captcha", "results", { cards: fakeCards(2), captcha: true });
    expect((await search("Search Co captcha")).html).toContain("captcha");
    mock.setSearch("Search Co pw", "results", { cards: fakeCards(2), loginField: true });
    expect((await search("Search Co pw")).html).toContain('type="password"');
  });

  it("a company with no scenario, or the scenario noList, gets a page with no list and no notice", async () => {
    mock.setSearch("Search Co nolist", "noList");
    for (const company of ["Search Co nolist", "Search Co never set"]) {
      const html = (await search(company)).html;
      expect(html).not.toContain("reusable-search__entity-result-list");
      expect(html).not.toContain("search-no-results__container");
    }
  });

  it("the address is read the way the program builds it: with or without the trailing slash, and the company is the first quoted part", async () => {
    mock.setSearch("Search Co slash", "results", { cards: fakeCards(1) });
    expect((await get(`/search/results/people?keywords=${keywordsOf("Search Co slash")}`)).status).toBe(200);
    expect((await post("/search/results/people/")).status).toBe(405);
  });

  it("a click on a card's Connect button is counted (the program must never make one) and no profile is ever served by a search", async () => {
    mock.setSearch("Search Co connect", "results", { cards: fakeCards(2) });
    await search("Search Co connect");
    await post("/search/connect");
    expect(mock.searchState("Search Co connect")?.connectClicks).toBe(1);
    expect(mock.requests.filter((r) => r.path.startsWith("/in/") && r.method === "GET" && r.path.includes("fake-person"))).toEqual([]);
  });
});

describe("the conversation page", () => {
  const open = async (slug: string, options = {}) => {
    mock.setScenario(slug, "connected", options);
    await post(`/in/${slug}/open-message`);
    return (await get(`/in/${slug}`)).html;
  };

  it("holds the messages in the order they were given, those of the contact marked as theirs (with a name and a time next to the text), and the person's own without the marker", async () => {
    const html = await open("conv-mixed", { conversation: [{ from: "them", text: "first from them" }, { from: "us", text: "my answer" }, { from: "them", text: "second from them" }] });
    expect(count(html, "msg-s-event-listitem--other")).toBe(2);
    expect(html.indexOf("first from them")).toBeLessThan(html.indexOf("my answer"));
    expect(html.indexOf("my answer")).toBeLessThan(html.indexOf("second from them"));
    expect(html).toContain('class="msg-s-message-group__name"');
    expect(html).toContain('class="msg-s-message-group__timestamp"');
    expect(count(html, 'class="msg-s-message-list"')).toBe(1);
  });

  it("with no option it is as before: the contact's one fixed message and then the person's own", async () => {
    const html = await open("conv-default", { thread: ["mine"] });
    expect(html).toContain(MOCK_OTHER_PERSON_TEXT);
    expect(html).toContain("mine");
  });

  it("an empty conversation, a second conversation and a page with no event list", async () => {
    expect(count(await open("conv-empty", { noThread: true }), "msg-s-event-listitem")).toBe(0);
    expect(count(await open("conv-twice", { twice: "thread", conversation: [{ from: "them", text: "x" }] }), 'class="msg-s-message-list"')).toBe(2);
    const noList = await open("conv-nolist", { noThreadList: true, conversation: [{ from: "them", text: "x" }] });
    expect(noList).not.toContain('class="msg-s-message-list"');
    expect(noList).toContain("msg-s-event-listitem--other");
  });

  it("hostile text in a message is escaped and a very long one is served whole", async () => {
    const html = await open("conv-hostile", { conversation: [{ from: "them", text: HOSTILE.html }, { from: "them", text: HOSTILE.huge }] });
    expect(html).not.toContain("<img");
    expect(html).toContain("&lt;img src=");
    expect(html).toContain("A".repeat(60_000));
  });

  it("the close button closes the box again and is counted; without the option the page has no close button", async () => {
    const html = await open("conv-close", { conversation: [{ from: "them", text: "x" }] });
    expect(html).toContain('aria-label="Close your conversation with');
    expect(mock.state("conv-close")).toMatchObject({ stage: "box", closeClicks: 0 });
    await post("/in/conv-close/close-message");
    expect(mock.state("conv-close")).toMatchObject({ stage: "connected", closeClicks: 1 });
    expect((await open("conv-noclose", { noCloseButton: true })).includes("Close your conversation")).toBe(false);
  });

  it("a text sent from the box is added to the conversation (the person's own, after the others)", async () => {
    mock.setScenario("conv-send", "connected", { conversation: [{ from: "them", text: "hello" }] });
    await post("/in/conv-send/open-message");
    await post("/in/conv-send/send", { text: "my reply" });
    expect(mock.state("conv-send")?.sent).toEqual(["my reply"]);
    const html = (await get("/in/conv-send")).html;
    expect(html.indexOf("hello")).toBeLessThan(html.indexOf("my reply"));
  });
});
