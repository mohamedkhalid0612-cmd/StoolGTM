/**
 * The real adapter (src/browser-playwright.mjs) against the local mock page, on 127.0.0.1 only, with the explicit allow-origin rule. It launches the Chrome that is installed on this computer, headless
 * (headless exists for these tests only: the real run is always headed), with a THROW-AWAY profile folder in the operating system's temp folder that is deleted afterwards. Never the person's real
 * profile, never a folder inside the repository. Every browser opened here is closed here.
 *
 * Skipped (with the reason printed) when the browser library cannot be loaded or no Chrome can be found. The tests that need neither (the launch options, the "library missing" error, the
 * extension check) always run, against a stand-in for the library.
 */
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { BrowserLibraryMissingError, BrowserStartError, ElementNotUniqueError, isPlaywrightAvailable, loadPlaywright, openPlaywrightBrowser } from "../src/browser-playwright.mjs";
import { ELEMENTS, ELEMENT_NAMES, TIMING } from "../src/selectors.mjs";
import { runStep } from "../src/tasks/index.mjs";
import { MOCK_NAME, MOCK_OTHER_PERSON_TEXT, SEARCH_LIMIT_TEXT } from "./mock-linkedin/pages.mjs";
import { startMockLinkedIn } from "./mock-linkedin/server.mjs";
import { HOSTILE, fakeCard, fakeCards, fakePerson, fakeProfileUrl, profileUrlFor } from "./mock-linkedin/fixtures.mjs";
import { FIND_COMPANY, FIND_TITLES, TEXT, lease, makeTask, memorySentLog, sha256, type Kind } from "./support/kit";

const CHROME_CANDIDATES: Record<string, string[]> = {
  win32: ["C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe", "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe"],
  darwin: ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"],
  linux: ["/usr/bin/google-chrome", "/usr/bin/google-chrome-stable"],
};
const chromePath = (CHROME_CANDIDATES[process.platform] ?? []).find((p) => existsSync(p)) ?? null;
const libraryAvailable = await isPlaywrightAvailable();
const skipReason = !libraryAvailable ? "the browser library cannot be loaded" : chromePath === null ? "no installed Chrome was found" : null;
if (skipReason) console.warn(`browser-playwright.test.ts: the tests against a real browser are skipped: ${skipReason}`);

// ---------------------------------------------------------------------------------------------------------------------
// Always run: the adapter against a stand-in for the library
// ---------------------------------------------------------------------------------------------------------------------

function fakeLibrary(o: { extensionWorker?: boolean; launchFails?: boolean } = {}) {
  const log: { launched?: { dir: string; options: Record<string, unknown> }; closed: number } = { closed: 0 };
  const context = {
    pages: () => [],
    newPage: async () => ({}),
    backgroundPages: () => [],
    serviceWorkers: () => (o.extensionWorker ? [{ url: () => "chrome-extension://abcdef/background.js" }] : []),
    close: async () => {
      log.closed += 1;
    },
  };
  const chromium = {
    launchPersistentContext: async (dir: string, options: Record<string, unknown>) => {
      if (o.launchFails) throw new Error(`Executable doesn't exist at ${dir}\\secret\\chrome.exe`);
      log.launched = { dir, options };
      return context;
    },
  };
  return { chromium, log };
}

describe("the adapter and the browser library", () => {
  it("says plainly that the library is missing when it cannot be loaded, and breaks nothing", async () => {
    const failing = async () => {
      throw new Error("Cannot find package");
    };
    await expect(loadPlaywright(failing)).rejects.toBeInstanceOf(BrowserLibraryMissingError);
    expect(await isPlaywrightAvailable(failing)).toBe(false);
    await expect(openPlaywrightBrowser({ profileDir: "x", loader: () => loadPlaywright(failing) })).rejects.toThrow(/not installed yet/);
    await expect(loadPlaywright(async () => ({ nonsense: true }))).rejects.toBeInstanceOf(BrowserLibraryMissingError);
  });

  const OWN_OPTIONS = { acceptDownloads: false, chromiumSandbox: true, handleSIGINT: false, handleSIGTERM: false, handleSIGHUP: false, timeout: 60_000 };

  it("starts the person's installed Chrome with a dedicated profile folder, visible, with the sandbox kept ON, and without the library taking over the stop signals", async () => {
    const { chromium, log } = fakeLibrary();
    const port = await openPlaywrightBrowser({ profileDir: "PROFILE", loader: async () => chromium });
    expect(log.launched?.dir).toBe("PROFILE");
    // exactly these options and no others: no argument list, no proxy, no user agent, no viewport
    expect(log.launched?.options).toEqual({ headless: false, channel: "chrome", ...OWN_OPTIONS });
    await port.close();
    expect(log.closed).toBe(1);
  });

  it("uses the program named in the settings instead of the channel", async () => {
    const { chromium, log } = fakeLibrary();
    await openPlaywrightBrowser({ profileDir: "PROFILE", chromePath: "C:\\Chrome\\chrome.exe", loader: async () => chromium });
    expect(log.launched?.options).toEqual({ headless: false, executablePath: "C:\\Chrome\\chrome.exe", ...OWN_OPTIONS });
  });

  it("headless is opt-in (for these tests only)", async () => {
    const { chromium, log } = fakeLibrary();
    await openPlaywrightBrowser({ profileDir: "PROFILE", headless: true, loader: async () => chromium });
    expect(log.launched?.options.headless).toBe(true);
  });

  it("does not run when an extension is active in the window, and closes it again", async () => {
    const { chromium, log } = fakeLibrary({ extensionWorker: true });
    await expect(openPlaywrightBrowser({ profileDir: "PROFILE", loader: async () => chromium })).rejects.toThrow(BrowserStartError);
    expect(log.closed).toBe(1);
  });

  it("a Chrome that cannot be started gives a plain sentence without the path or the library's text", async () => {
    const { chromium } = fakeLibrary({ launchFails: true });
    const error = await openPlaywrightBrowser({ profileDir: "PROFILE", loader: async () => chromium }).catch((e) => e);
    expect(error).toBeInstanceOf(BrowserStartError);
    expect(error.message).not.toContain("secret");
    expect(error.message).toContain("Chrome could not be started");
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// The real browser against the mock page
// ---------------------------------------------------------------------------------------------------------------------

describe.skipIf(skipReason !== null)("the real adapter against the local mock page", () => {
  let mock: Awaited<ReturnType<typeof startMockLinkedIn>>;
  let profileDir: string;
  let port: Awaited<ReturnType<typeof openPlaywrightBrowser>>;
  const reads: Record<string, { texts: string[] }>[] = [];
  const clicks: string[] = [];
  const saved = { ...TIMING };
  let n = 0;
  const KINDS_UNDER_TEST: Kind[] = ["CONNECT", "CHECK_CONNECTION", "MESSAGE"];

  const open = (dir: string, allowOrigin: string | null) => openPlaywrightBrowser({ profileDir: dir, chromePath, allowOrigin, headless: true });

  beforeAll(async () => {
    TIMING.settleMs = 300;
    TIMING.confirmPollMs = 300;
    TIMING.listPollMs = 200; // CR-018: the waits for a list of people and for a conversation, short for the tests
    TIMING.threadPollMs = 200;
    mock = await startMockLinkedIn();
    profileDir = await mkdtemp(join(tmpdir(), "stoolgtm-pw-test-"));
    port = await open(profileDir, mock.origin);
  }, 90_000);

  afterAll(async () => {
    Object.assign(TIMING, saved);
    await port?.close();
    await mock?.close();
    if (profileDir) await rm(profileDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }, 60_000);

  const scenario = (name: string, options: Record<string, unknown> = {}) => {
    const slug = `ad-${(n += 1)}`;
    mock.setScenario(slug, name, options);
    return slug;
  };

  /** A port that remembers every read, to prove afterwards what the program looked at. */
  const recording = () => ({
    open: (url: string) => port.open(url),
    location: () => port.location(),
    click: (name: string) => (clicks.push(name), port.click(name)),
    type: (name: string, text: string) => port.type(name, text),
    close: () => port.close(),
    read: async (names: string[], options?: { countOnly?: boolean; slug?: string }) => {
      const seen = await port.read(names, options);
      reads.push(seen);
      return seen;
    },
    readCards: (limit: number) => port.readCards(limit),
  });

  const step = (kind: Kind, slug: string, o: { rehearse?: boolean; task?: Partial<ReturnType<typeof makeTask>> } = {}) =>
    runStep({
      port: recording(),
      task: makeTask(kind, { profile_url: profileUrlFor(slug), ...o.task }),
      rehearse: o.rehearse ?? false,
      allowOrigin: mock.origin,
      lease: lease(),
      sleep: (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)),
      sentLog: memorySentLog(),
    });

  it("reads the state of named elements: present, visible, enabled, and a count", async () => {
    const slug = scenario("connect");
    await port.open(`${mock.origin}/in/${slug}`);
    expect(await port.location()).toEqual({ origin: mock.origin, path: `/in/${slug}` });
    const seen = await port.read(["connectButton", "pendingButton", "messageButton", "messageBox"]);
    expect(seen.connectButton).toMatchObject({ present: true, visible: true, enabled: true, count: 1 });
    expect(seen.pendingButton).toMatchObject({ present: false, visible: false, count: 0 });
    expect(seen.messageButton.present).toBe(false);
    expect(seen.messageBox.present).toBe(false);
    for (const name of ELEMENT_NAMES.filter((e) => !("text" in ELEMENTS[e as keyof typeof ELEMENTS]))) {
      expect((await port.read([name], { slug }))[name].texts, name).toEqual([]);
    }
  });

  it("refuses to open an address that is not on an allowed origin, before any request is made", async () => {
    const before = mock.requests.length;
    await expect(port.open("https://elsewhere.example/in/abc")).rejects.toThrow(/allowed origin/);
    await expect(port.open("http://127.0.0.1:1/in/abc")).rejects.toThrow(/allowed origin/);
    expect(mock.requests.length).toBe(before);
  });

  it("an unknown element name is refused", async () => {
    await expect(port.read(["notAnElement"])).rejects.toThrow(/unknown element/);
  });

  describe("the right person and exactly one match, in the real browser", () => {
    it("buttons of other people outside the top card are not seen: Connect on a connect profile and Message on a connected one match exactly once", async () => {
      const connect = scenario("connect");
      await port.open(`${mock.origin}/in/${connect}`);
      // the page also holds "Invite Other Person to connect" (a "People also viewed" card, in a section without an h1)
      expect((await port.read(["connectButton"])).connectButton.count).toBe(1);
      const connected = scenario("connected");
      await port.open(`${mock.origin}/in/${connected}`);
      // ... and a sticky bar outside the main part with "Message Other Person"
      expect((await port.read(["messageButton"])).messageButton.count).toBe(1);
    });

    it.each(KINDS_UNDER_TEST)("%s: a profile link that lands on /feed/ (same host) with a Connect button in it: refused, nothing clicked", async (kind) => {
      const slug = scenario("feed");
      await port.open(`${mock.origin}/in/${slug}`);
      expect(await port.location()).toEqual({ origin: mock.origin, path: "/feed/" });
      // without the path rule the program WOULD have found exactly one Connect button here: it is somebody else's
      expect((await port.read(["connectButton"])).connectButton.count).toBe(1);
      clicks.length = 0;
      const o = await step(kind, slug);
      expect(o.result).toEqual({ outcome: "NEEDS_PERSON", code: "PAGE_NOT_AS_EXPECTED" });
      expect(clicks).toEqual([]);
    });

    it("two Connect buttons (a second action row in the top card): the count is 2 and CONNECT stops without a click", async () => {
      const slug = scenario("connect", { twice: "connectButton" });
      await port.open(`${mock.origin}/in/${slug}`);
      expect((await port.read(["connectButton"])).connectButton.count).toBe(2);
      clicks.length = 0;
      const o = await step("CONNECT", slug);
      expect(o.result).toEqual({ outcome: "NEEDS_PERSON", code: "PAGE_NOT_AS_EXPECTED" });
      expect(o.counts?.connectButton).toBe(2);
      expect(clicks).toEqual([]);
      expect(mock.state(slug)).toMatchObject({ connectClicks: 0, invites: 0 });
    });

    it("CHECK_CONNECTION with two Connect buttons gives no answer about the contact", async () => {
      const slug = scenario("connect", { twice: "connectButton" });
      expect((await step("CHECK_CONNECTION", slug)).result).toEqual({ outcome: "NEEDS_PERSON", code: "PAGE_NOT_AS_EXPECTED" });
    });

    it("the adapter itself refuses to click or type into a unique element that matches twice, or not at all", async () => {
      const slug = scenario("connect", { twice: "connectButton" });
      await port.open(`${mock.origin}/in/${slug}`);
      const twice = await port.click("connectButton").catch((e) => e);
      expect(twice).toBeInstanceOf(ElementNotUniqueError);
      expect(twice.count).toBe(2);
      expect(mock.state(slug)?.connectClicks).toBe(0);
      const none = await port.click("sendWithoutNoteButton").catch((e) => e);
      expect(none).toBeInstanceOf(ElementNotUniqueError);
      expect(none.count).toBe(0);
      const typing = await port.type("messageBox", "text").catch((e) => e);
      expect(typing).toBeInstanceOf(ElementNotUniqueError);
    });

    it("MESSAGE with two message boxes stops before typing", async () => {
      const slug = scenario("connected", { twice: "box" });
      const o = await step("MESSAGE", slug);
      expect(o.result).toEqual({ outcome: "NEEDS_PERSON", code: "PAGE_NOT_AS_EXPECTED" });
      expect(mock.state(slug)).toMatchObject({ messageOpens: 1, sent: [] });
    });

    it("MESSAGE with two Send buttons: the text is typed, then removed again, and Send is not pressed", async () => {
      const slug = scenario("connected", { twice: "send" });
      const o = await step("MESSAGE", slug);
      expect(o.result).toEqual({ outcome: "NEEDS_PERSON", code: "PAGE_NOT_AS_EXPECTED" });
      expect(mock.state(slug)?.sent).toEqual([]);
      expect((await port.read(["messageBox"])).messageBox.texts.map((t) => t.trim())).toEqual([""]);
    });

    it("a rehearsal reports the match counts it saw on the real page", async () => {
      const slug = scenario("connected");
      const o = await step("MESSAGE", slug, { rehearse: true });
      expect(o.result).toEqual({ outcome: "REHEARSED" });
      expect(o.counts).toMatchObject({ messageButton: 1, messageBox: 1, sendMessageButton: 1, pendingButton: 0, connectButton: 0 });
    });
  });

  describe("CONNECT", () => {
    it("clicks Connect and 'Send without a note', and the page ends up with Pending", async () => {
      const slug = scenario("connect");
      const o = await step("CONNECT", slug);
      expect(o.result).toEqual({ outcome: "DONE", code: "REQUESTED" });
      expect(mock.state(slug)).toMatchObject({ stage: "pending", connectClicks: 1, invites: 1, noteClicks: 0 });
    });

    it("an invitation without a dialog is confirmed by Pending", async () => {
      const slug = scenario("connect", { noDialog: true });
      expect((await step("CONNECT", slug)).result).toEqual({ outcome: "DONE", code: "REQUESTED" });
      expect(mock.state(slug)).toMatchObject({ connectClicks: 1, invites: 1 });
    });

    it("pending and connected profiles are only looked at", async () => {
      const pending = scenario("pending");
      expect((await step("CONNECT", pending)).result).toEqual({ outcome: "DONE", code: "ALREADY_PENDING" });
      const connected = scenario("connected");
      expect((await step("CONNECT", connected)).result).toEqual({ outcome: "DONE", code: "ALREADY_CONNECTED" });
      expect(mock.state(pending)).toMatchObject({ connectClicks: 0, invites: 0 });
      expect(mock.state(connected)).toMatchObject({ connectClicks: 0, invites: 0, messageOpens: 0 });
    });

    it("the weekly limit message after Connect or after the invitation stops the program", async () => {
      const a = scenario("connect", { limitOnConnect: true });
      expect((await step("CONNECT", a)).result).toEqual({ outcome: "NEEDS_PERSON", code: "RATE_LIMIT_MESSAGE" });
      expect(mock.state(a)).toMatchObject({ connectClicks: 1, invites: 0 });
      const b = scenario("connect", { limitOnInvite: true });
      expect((await step("CONNECT", b)).result).toEqual({ outcome: "NEEDS_PERSON", code: "RATE_LIMIT_MESSAGE" });
      expect(mock.state(b)).toMatchObject({ invites: 0, noteClicks: 0 });
    });

    it("a rehearsal never clicks Connect", async () => {
      const slug = scenario("connect");
      const o = await step("CONNECT", slug, { rehearse: true });
      expect(o.result).toEqual({ outcome: "REHEARSED" });
      expect(o.found).toEqual({ outcome: "DONE", code: "REQUESTED" });
      expect(mock.state(slug)).toMatchObject({ stage: "profile", connectClicks: 0, invites: 0 });
    });
  });

  describe("CHECK_CONNECTION", () => {
    it.each([
      ["pending", {}, "STILL_PENDING"],
      ["connect", {}, "NOT_CONNECTED"],
      ["connect", { openProfile: true }, "NOT_CONNECTED"],
      ["connected", {}, "ACCEPTED"],
      ["unexpected", {}, "UNKNOWN"],
    ])("a %s profile (%j) is reported as %s, and nothing is clicked", async (name, options, code) => {
      const slug = scenario(name, options);
      expect((await step("CHECK_CONNECTION", slug)).result).toEqual({ outcome: "DONE", code });
      expect(mock.state(slug)).toMatchObject({ connectClicks: 0, invites: 0, messageOpens: 0 });
    });
  });

  describe("every page that must stop the program", () => {
    it.each([
      ["login", "LOGIN_NEEDED"],
      ["loginField", "LOGIN_NEEDED"],
      ["challenge", "CHALLENGE_SHOWN"],
      ["captcha", "CHALLENGE_SHOWN"],
      ["restricted", "RESTRICTION_NOTICE"],
      ["notFound", "CONTACT_NOT_FOUND"],
      ["limitAlert", "RATE_LIMIT_MESSAGE"],
      ["unexpected", "PAGE_NOT_AS_EXPECTED"],
    ])("%s: CONNECT reports %s and clicks nothing", async (name, code) => {
      const slug = scenario(name);
      const o = await step("CONNECT", slug);
      expect(o.result).toEqual({ outcome: "NEEDS_PERSON", code });
      expect(o.keepOpen).toBe(true);
      expect(mock.state(slug)).toMatchObject({ connectClicks: 0, invites: 0, messageOpens: 0 });
    });

    it.each([
      ["login", "LOGIN_NEEDED"],
      ["challenge", "CHALLENGE_SHOWN"],
      ["restricted", "RESTRICTION_NOTICE"],
    ])("%s: MESSAGE reports %s, and nothing is opened, typed or sent", async (name, code) => {
      const slug = scenario(name);
      expect((await step("MESSAGE", slug)).result).toEqual({ outcome: "NEEDS_PERSON", code });
      expect(mock.state(slug)).toMatchObject({ messageOpens: 0, sent: [] });
    });
  });

  describe("MESSAGE", () => {
    it("types the approved text, presses Send once and sees the message in the conversation", async () => {
      const slug = scenario("connected");
      const o = await step("MESSAGE", slug);
      expect(o.result).toEqual({ outcome: "DONE", code: "DELIVERED", text_hash: sha256(TEXT) });
      expect(mock.state(slug)).toMatchObject({ messageOpens: 1, sent: [TEXT], thread: [TEXT] });
    });

    it("a message that never shows up in the conversation is an unknown delivery, and it was sent once", async () => {
      const slug = scenario("connected", { silentSend: true });
      const o = await step("MESSAGE", slug);
      expect(o.result).toEqual({ outcome: "NEEDS_PERSON", code: "DELIVERY_UNKNOWN" });
      expect(mock.state(slug)?.sent).toEqual([TEXT]);
    });

    it("an identical older message does not count as the new one", async () => {
      const slug = scenario("connected", { silentSend: true, thread: [TEXT] });
      expect((await step("MESSAGE", slug)).result).toEqual({ outcome: "NEEDS_PERSON", code: "DELIVERY_UNKNOWN" });
      const again = scenario("connected", { thread: [TEXT] });
      expect((await step("MESSAGE", again)).result).toEqual({ outcome: "DONE", code: "DELIVERED", text_hash: sha256(TEXT) });
      expect(mock.state(again)?.thread).toEqual([TEXT, TEXT]);
    });

    it("no message box after clicking Message: MESSAGE_BOX_NOT_FOUND, nothing sent", async () => {
      const slug = scenario("connected", { noBox: true });
      expect((await step("MESSAGE", slug)).result).toEqual({ outcome: "NEEDS_PERSON", code: "MESSAGE_BOX_NOT_FOUND" });
      expect(mock.state(slug)?.sent).toEqual([]);
    });

    it("a box that already holds text is never typed into", async () => {
      const slug = scenario("connected", { prefill: "half a draft of the person's own" });
      expect((await step("MESSAGE", slug)).result).toEqual({ outcome: "NEEDS_PERSON", code: "PAGE_NOT_AS_EXPECTED" });
      expect(mock.state(slug)?.sent).toEqual([]);
    });

    describe("on the messaging page the real LinkedIn opens (a full page, not a pop-up on the profile)", () => {
      it("types the approved text, presses Send once and sees the message, in a conversation with the contact", async () => {
        const slug = scenario("connected", { messagePage: true });
        const o = await step("MESSAGE", slug);
        expect(o.result).toEqual({ outcome: "DONE", code: "DELIVERED", text_hash: sha256(TEXT) });
        expect(mock.state(slug)).toMatchObject({ messageOpens: 1, sent: [TEXT], thread: [TEXT] });
      });

      it("a messaging page that builds itself slowly is waited for (fixed looks), then used", async () => {
        const slug = scenario("connected", { messagePage: true, lateBoxMs: 2500 });
        const o = await step("MESSAGE", slug);
        expect(o.result).toEqual({ outcome: "DONE", code: "DELIVERED", text_hash: sha256(TEXT) });
        expect(mock.state(slug)?.sent).toEqual([TEXT]);
      });

      it("a conversation whose card belongs to ANOTHER person is never typed into", async () => {
        const slug = scenario("connected", { messagePage: true, cardSlug: "somebody-else-99" });
        const o = await step("MESSAGE", slug);
        expect(o.result).toEqual({ outcome: "NEEDS_PERSON", code: "PAGE_NOT_AS_EXPECTED" });
        expect(mock.state(slug)?.sent).toEqual([]);
        expect(o.keepOpen).toBe(true);
      });

      it("a messaging page with no card that names the person is never typed into", async () => {
        const slug = scenario("connected", { messagePage: true, noPersonCard: true });
        const o = await step("MESSAGE", slug);
        expect(o.result).toEqual({ outcome: "NEEDS_PERSON", code: "PAGE_NOT_AS_EXPECTED" });
        expect(mock.state(slug)?.sent).toEqual([]);
      });

      it("a rehearsal opens the page, counts the box, the Send button and the card, and types and sends nothing", async () => {
        const slug = scenario("connected", { messagePage: true });
        const o = await step("MESSAGE", slug, { rehearse: true });
        expect(o.result).toEqual({ outcome: "REHEARSED" });
        expect(o.note).toMatch(/in a conversation with this contact/);
        expect(mock.state(slug)).toMatchObject({ messageOpens: 1, sent: [] });
      });

      it("a rehearsal on a conversation with another person stops and says so", async () => {
        const slug = scenario("connected", { messagePage: true, cardSlug: "somebody-else-99" });
        const o = await step("MESSAGE", slug, { rehearse: true });
        expect(o.result).toEqual({ outcome: "REHEARSED" });
        expect(o.found).toEqual({ outcome: "NEEDS_PERSON", code: "PAGE_NOT_AS_EXPECTED" });
      });
    });

    it("a profile that is not connected gets no message", async () => {
      const slug = scenario("connect");
      expect((await step("MESSAGE", slug)).result).toEqual({ outcome: "NEEDS_PERSON", code: "MESSAGE_BOX_NOT_FOUND" });
      expect(mock.state(slug)).toMatchObject({ messageOpens: 0, sent: [] });
    });

    it("a text that does not match its hash is refused before the browser is touched", async () => {
      const slug = scenario("connected");
      const before = mock.requests.length;
      const o = await step("MESSAGE", slug, { task: { text: `${TEXT} (changed)` } });
      expect(o.result).toEqual({ outcome: "FAILED", code: "UNEXPECTED_ERROR" });
      expect(mock.requests.length).toBe(before);
    });

    it("a rehearsal opens the box and types nothing, and presses nothing", async () => {
      const slug = scenario("connected");
      const o = await step("MESSAGE", slug, { rehearse: true });
      expect(o.result).toEqual({ outcome: "REHEARSED" });
      expect(o.found).toEqual({ outcome: "DONE", code: "DELIVERED", text_hash: sha256(TEXT) });
      expect(mock.state(slug)).toMatchObject({ messageOpens: 1, sent: [] });
    });
  });


  // -------------------------------------------------------------------------------------------------------------------
  // CR-018 phases F2 and F3: FIND_CONTACTS and CHECK_REPLY in the real browser
  // -------------------------------------------------------------------------------------------------------------------

  /** A port that remembers every call the new tasks make (kept apart from `reads`, which holds the three old tasks only). */
  const watched = (calls: { op: string; names?: string[]; countOnly?: boolean; name?: string; url?: string; limit?: number }[]) => ({
    open: (url: string) => (calls.push({ op: "open", url }), port.open(url)),
    location: () => port.location(),
    click: (name: string) => (calls.push({ op: "click", name }), port.click(name)),
    type: (name: string, text: string) => (calls.push({ op: "type", name }), port.type(name, text)),
    close: () => port.close(),
    read: (names: string[], options?: { countOnly?: boolean }) => (calls.push({ op: "read", names, countOnly: options?.countOnly === true }), port.read(names, options)),
    readCards: (limit: number) => (calls.push({ op: "readCards", limit }), port.readCards(limit)),
  });
  const company = () => `${FIND_COMPANY} ${(n += 1)}`;
  const newStep = (kind: "FIND_CONTACTS" | "CHECK_REPLY", task: Partial<ReturnType<typeof makeTask>>, o: { rehearse?: boolean } = {}) => {
    const calls: Parameters<typeof watched>[0] = [];
    const before = mock.requests.length;
    const outcome = runStep({
      port: watched(calls),
      task: makeTask(kind, task),
      rehearse: o.rehearse ?? false,
      allowOrigin: mock.origin,
      lease: lease(),
      sleep: (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)),
      sentLog: memorySentLog(),
    });
    return { calls, outcome, requestsSince: () => mock.requests.slice(before) };
  };
  const find = (name: string, o: { rehearse?: boolean; titles?: string[] } = {}) => newStep("FIND_CONTACTS", { company_name: name, title_keywords: o.titles ?? FIND_TITLES }, o);
  const reply = (slug: string, o: { rehearse?: boolean } = {}) => newStep("CHECK_REPLY", { profile_url: profileUrlFor(slug) }, o);
  const stored = (i: number) => ({ name: fakePerson(i).name, headline: fakePerson(i).headline, profile_url: fakeProfileUrl(i) });

  describe("FIND_CONTACTS", () => {
    it("opens the one people-search address, reads the five cards of the first page (name, headline, profile link of the stored form) and clicks nothing", async () => {
      const co = company();
      mock.setSearch(co, "results", { cards: fakeCards(5) });
      const { calls, outcome, requestsSince } = find(co);
      const o = await outcome;
      expect(o.result).toEqual({ outcome: "DONE", code: "FOUND", candidates: [1, 2, 3, 4, 5].map(stored) });
      expect(calls.filter((c) => c.op === "open")).toHaveLength(1);
      expect(calls.some((c) => c.op === "click" || c.op === "type")).toBe(false);
      expect(calls.filter((c) => c.op === "readCards")).toEqual([{ op: "readCards", limit: 5 }]);
      expect(requestsSince().map((r) => r.path)).toEqual(["/search/results/people/"]); // no profile, no other page
      expect(mock.searchState(co)).toMatchObject({ looks: 1, connectClicks: 0 });
      expect(mock.searchState(co)?.keywords).toEqual([`"${co}" ("head of people" OR "hr director")`]);
    });

    it("more than five cards: only the first five", async () => {
      const co = company();
      mock.setSearch(co, "results", { cards: fakeCards(9) });
      const o = await find(co).outcome;
      expect((o.result as { candidates: unknown[] }).candidates).toEqual([1, 2, 3, 4, 5].map(stored));
    });

    it("reads a name and headline when the title is a profile link with a verification badge", async () => {
      const co = company();
      mock.setSearch(co, "results", { cards: [{ ...fakeCard(1), titleLink: true }] });
      const { calls, outcome } = find(co);
      expect((await outcome).result).toEqual({ outcome: "DONE", code: "FOUND", candidates: [stored(1)] });
      expect(calls.some((call) => call.op === "click" || call.op === "type")).toBe(false);
    });

    it("one card, and no card (the 'no results' notice) -> FOUND with one, NONE_FOUND", async () => {
      const one = company();
      const none = company();
      mock.setSearch(one, "results", { cards: fakeCards(1) });
      mock.setSearch(none, "results", { cards: [] });
      expect((await find(one).outcome).result).toEqual({ outcome: "DONE", code: "FOUND", candidates: [stored(1)] });
      const { calls, outcome } = find(none);
      expect((await outcome).result).toEqual({ outcome: "DONE", code: "NONE_FOUND" });
      expect(calls.some((c) => c.op === "readCards")).toBe(false);
    });

    it("cards without a link, with a company link or a link to another site are dropped", async () => {
      const co = company();
      mock.setSearch(co, "results", {
        cards: [fakeCard(1, { href: null }), fakeCard(2, { href: "/company/fakeplace-test-clinics/" }), fakeCard(3, { href: "https://evil.example/in/fake-person-103" }), fakeCard(4), fakeCard(5, { href: `${mock.origin}/in/FAKE-PERSON-105/` })],
      });
      const o = await find(co).outcome;
      expect((o.result as { candidates: unknown[] }).candidates).toEqual([stored(4), stored(5)]);
    });

    it("hostile text stays text: a script tag, markup and an instruction come back as the same words; a huge name and headline are cut at 120 and 220 characters", async () => {
      const co = company();
      mock.setSearch(co, "results", { cards: [fakeCard(1, { headline: HOSTILE.script }), fakeCard(2, { headline: HOSTILE.html }), fakeCard(3, { name: HOSTILE.instruction }), fakeCard(4, { name: HOSTILE.huge, headline: HOSTILE.huge })] });
      const { calls, outcome } = find(co);
      const o = await outcome;
      const c = (o.result as { candidates: { name: string; headline: string }[] }).candidates;
      expect(c[0].headline).toBe(HOSTILE.script);
      expect(c[1].headline).toBe(HOSTILE.html);
      expect(c[2].name).toBe(HOSTILE.instruction.slice(0, 120).trim());
      expect([c[3].name.length, c[3].headline.length]).toEqual([120, 220]);
      expect(Object.keys(o.result).sort()).toEqual(["candidates", "code", "outcome"]);
      expect(calls.some((x) => x.op === "click" || x.op === "type")).toBe(false);
      expect(mock.searchState(co)?.connectClicks).toBe(0);
    });

    it("a list that fills in after a moment is waited for", async () => {
      const co = company();
      mock.setSearch(co, "results", { cards: fakeCards(2), lateMs: 500 });
      const o = await find(co).outcome;
      expect((o.result as { candidates: unknown[] }).candidates).toEqual([1, 2].map(stored));
    });

    it("the address is encoded: a company name with quotes, ampersands and a hash arrives as one keywords value", async () => {
      const co = `Fake & Sons "Best" #${(n += 1)}`;
      const cleaned = co.replace(/"/g, "").replace(/\s+/g, " ");
      mock.setSearch(cleaned, "results", { cards: fakeCards(1) });
      const o = await find(co, { titles: ["head & chief", 'a "quoted" title'] }).outcome;
      expect(o.result).toMatchObject({ outcome: "DONE", code: "FOUND" });
      expect(mock.searchState(cleaned)?.keywords).toEqual([`"${cleaned}" ("head & chief" OR "a quoted title")`]);
    });

    it.each([
      ["login", "LOGIN_NEEDED"],
      ["challenge", "CHALLENGE_SHOWN"],
      ["restricted", "RESTRICTION_NOTICE"],
      ["notFound", "CONTACT_NOT_FOUND"],
      ["feed", "PAGE_NOT_AS_EXPECTED"],
      ["limit", "RATE_LIMIT_MESSAGE"],
      ["limitAlert", "RATE_LIMIT_MESSAGE"],
      ["noList", "PAGE_NOT_AS_EXPECTED"],
    ])("the search page is the %s page: NEEDS_PERSON / %s, no card read, nothing clicked", async (scenarioName, code) => {
      const co = company();
      mock.setSearch(co, scenarioName);
      const { calls, outcome } = find(co);
      const o = await outcome;
      expect(o.result).toEqual({ outcome: "NEEDS_PERSON", code });
      expect(o.keepOpen).toBe(true);
      expect(calls.some((c) => c.op === "readCards" || c.op === "click" || c.op === "type")).toBe(false);
    });

    it.each([
      [{ cards: fakeCards(3), alert: SEARCH_LIMIT_TEXT }, "RATE_LIMIT_MESSAGE"],
      [{ cards: fakeCards(3), captcha: true }, "CHALLENGE_SHOWN"],
      [{ cards: fakeCards(3), loginField: true }, "LOGIN_NEEDED"],
    ])("a result page that also shows a stop sign (%j): NEEDS_PERSON / %s, the cards are not read", async (options, code) => {
      const co = company();
      mock.setSearch(co, "results", options);
      const { calls, outcome } = find(co);
      expect((await outcome).result).toEqual({ outcome: "NEEDS_PERSON", code });
      expect(calls.some((c) => c.op === "readCards")).toBe(false);
    });

    it("a rehearsal does the same navigation and counting, reports REHEARSED, and reads no card out", async () => {
      const co = company();
      mock.setSearch(co, "results", { cards: [fakeCard(1), fakeCard(2, { href: null }), fakeCard(3)] });
      const { calls, outcome, requestsSince } = find(co, { rehearse: true });
      const o = await outcome;
      expect(o.result).toEqual({ outcome: "REHEARSED" });
      expect(o.found).toEqual({ outcome: "DONE", code: "FOUND" });
      expect(o.counts).toMatchObject({ resultList: 1, resultCard: 3, resultCardName: 2, resultCardHeadline: 2, resultCardLink: 2 }); // the name AND the headline sit inside the title link (the real page wraps the whole card in it), so a card with no link has neither
      expect(calls.some((c) => c.op === "readCards" || c.op === "click" || c.op === "type")).toBe(false);
      for (const c of calls.filter((x) => x.op === "read" && x.names?.some((m) => m.startsWith("resultCard")))) expect(c.countOnly).toBe(true);
      expect(requestsSince().map((r) => r.path)).toEqual(["/search/results/people/"]);
      expect(JSON.stringify(o)).not.toContain(fakePerson(1).name);
    });
  });

  describe("CHECK_REPLY", () => {
    const them = (...texts: string[]) => texts.map((text) => ({ from: "them" as const, text }));
    const messagesOf = (o: { result: unknown }) => (o.result as { messages: { text: string }[] }).messages;

    it("opens the conversation, reads the contact's last five messages (text only, oldest first), closes the conversation, and types and presses nothing", async () => {
      const slug = scenario("connected", { conversation: [...them("m1", "m2"), { from: "us", text: "my own" }, ...them("m3", "m4", "m5", "m6", "m7")] });
      const { calls, outcome } = reply(slug);
      const o = await outcome;
      expect(o.result).toEqual({ outcome: "DONE", code: "NEW_MESSAGES", messages: ["m3", "m4", "m5", "m6", "m7"].map((text) => ({ text })) });
      expect(calls.filter((c) => c.op === "click").map((c) => c.name)).toEqual(["messageButton", "closeConversationButton"]);
      expect(calls.some((c) => c.op === "type")).toBe(false);
      expect(mock.state(slug)).toMatchObject({ stage: "connected", messageOpens: 1, closeClicks: 1, sent: [] });
    });

    it("no name, no time and no link of the page is in a message: only the text of the message", async () => {
      const slug = scenario("connected", { conversation: them("Only these words") });
      const o = await reply(slug).outcome;
      expect(messagesOf(o)).toEqual([{ text: "Only these words" }]);
      expect(JSON.stringify(o)).not.toContain(MOCK_NAME);
      expect(JSON.stringify(o)).not.toContain("10:42");
    });

    it("the default conversation of the mock (one fixed message of the contact) is read as that one message", async () => {
      const slug = scenario("connected", { thread: ["my own"] });
      expect(messagesOf(await reply(slug).outcome)).toEqual([{ text: MOCK_OTHER_PERSON_TEXT }]);
    });

    it("the person's own messages only: NO_NEW_MESSAGES; an empty conversation, and a contact who is not connected: NO_THREAD", async () => {
      expect((await reply(scenario("connected", { conversation: [{ from: "us", text: "only mine" }] })).outcome).result).toEqual({ outcome: "DONE", code: "NO_NEW_MESSAGES" });
      expect((await reply(scenario("connected", { noThread: true })).outcome).result).toEqual({ outcome: "DONE", code: "NO_THREAD" });
      const connect = scenario("connect");
      const { calls, outcome } = reply(connect);
      expect((await outcome).result).toEqual({ outcome: "DONE", code: "NO_THREAD" });
      expect(calls.some((c) => c.op === "click")).toBe(false);
      expect(mock.state(connect)).toMatchObject({ connectClicks: 0, invites: 0, messageOpens: 0 });
    });

    it("hostile messages stay text; a huge one is cut at 2000 characters", async () => {
      const slug = scenario("connected", { conversation: them(HOSTILE.script, HOSTILE.html, HOSTILE.instruction, HOSTILE.huge) });
      const o = await reply(slug).outcome;
      const m = messagesOf(o).map((x) => x.text);
      expect(m.slice(0, 3)).toEqual([HOSTILE.script, HOSTILE.html, HOSTILE.instruction]);
      expect(m[3]).toHaveLength(2000);
      expect(mock.state(slug)).toMatchObject({ sent: [], connectClicks: 0 });
    });

    it("without a close button the answer is the same", async () => {
      const slug = scenario("connected", { noCloseButton: true, conversation: them("hello") });
      expect((await reply(slug).outcome).result).toMatchObject({ outcome: "DONE", code: "NEW_MESSAGES" });
      expect(mock.state(slug)?.closeClicks).toBe(0);
    });

    it("two conversations, two message boxes, or no event list: NEEDS_PERSON / PAGE_NOT_AS_EXPECTED, nothing read", async () => {
      for (const options of [{ twice: "thread", conversation: them("x") }, { twice: "box", conversation: them("x") }, { noThreadList: true, conversation: them("x") }]) {
        const slug = scenario("connected", options);
        const { calls, outcome } = reply(slug);
        expect((await outcome).result, JSON.stringify(options)).toEqual({ outcome: "NEEDS_PERSON", code: "PAGE_NOT_AS_EXPECTED" });
        expect(calls.some((c) => c.op === "read" && !c.countOnly && c.names?.includes("theirMessage"))).toBe(false);
        expect(calls.some((c) => c.op === "type")).toBe(false);
      }
    });

    it("no box after the Message click: MESSAGE_BOX_NOT_FOUND", async () => {
      expect((await reply(scenario("connected", { noBox: true })).outcome).result).toEqual({ outcome: "NEEDS_PERSON", code: "MESSAGE_BOX_NOT_FOUND" });
    });

    it.each([
      ["login", "LOGIN_NEEDED"],
      ["loginField", "LOGIN_NEEDED"],
      ["challenge", "CHALLENGE_SHOWN"],
      ["captcha", "CHALLENGE_SHOWN"],
      ["restricted", "RESTRICTION_NOTICE"],
      ["notFound", "CONTACT_NOT_FOUND"],
      ["limitAlert", "RATE_LIMIT_MESSAGE"],
      ["unexpected", "PAGE_NOT_AS_EXPECTED"],
      ["feed", "PAGE_NOT_AS_EXPECTED"],
    ])("a %s profile page: NEEDS_PERSON / %s, nothing clicked, typed or read", async (name, code) => {
      const slug = scenario(name);
      const { calls, outcome } = reply(slug);
      expect((await outcome).result).toEqual({ outcome: "NEEDS_PERSON", code });
      expect(calls.some((c) => c.op === "click" || c.op === "type")).toBe(false);
      expect(mock.state(slug)).toMatchObject({ messageOpens: 0, sent: [] });
    });

    it("a rehearsal opens and closes the conversation, reports REHEARSED, reads no text, and types nothing", async () => {
      const slug = scenario("connected", { conversation: [...them("Secret contact words"), { from: "us", text: "Secret own words" }] });
      const { calls, outcome } = reply(slug, { rehearse: true });
      const o = await outcome;
      expect(o.result).toEqual({ outcome: "REHEARSED" });
      expect(o.found).toEqual({ outcome: "DONE", code: "NEW_MESSAGES" });
      expect(o.counts).toMatchObject({ messageBox: 1, threadList: 1, theirMessage: 1, ownMessage: 1 });
      expect(calls.some((c) => c.op === "read" && !c.countOnly && c.names?.some((m) => ["theirMessage", "ownMessage", "messageBox"].includes(m)))).toBe(false);
      expect(calls.filter((c) => c.op === "click").map((c) => c.name)).toEqual(["messageButton", "closeConversationButton"]);
      expect(calls.some((c) => c.op === "type")).toBe(false);
      expect(JSON.stringify(o)).not.toContain("Secret");
      expect(mock.state(slug)).toMatchObject({ closeClicks: 1, sent: [] });
    });
  });

  it("the three old tasks never ask for any element of the new tasks (their reads are the same as before CR-018)", async () => {
    const newNames = ["threadList", "theirMessage", "closeConversationButton", "resultList", "resultEmpty", "resultCard", "resultCardName", "resultCardHeadline", "resultCardLink"];
    expect(reads.length).toBeGreaterThan(20);
    for (const seen of reads) for (const name of newNames) expect(Object.keys(seen), name).not.toContain(name);
  });

  it("never reads a name, a headline or a message of the other person with the three old tasks: only the text elements deliver text, and only their text", async () => {
    const everything = JSON.stringify(reads);
    expect(reads.length).toBeGreaterThan(20);
    expect(everything).not.toContain(MOCK_NAME);
    expect(everything).not.toContain(MOCK_OTHER_PERSON_TEXT);
    expect(everything).not.toContain("Headline of the mock profile");
    const textual = new Set(ELEMENT_NAMES.filter((e) => "text" in ELEMENTS[e as keyof typeof ELEMENTS]));
    for (const seen of reads) for (const [name, state] of Object.entries(seen)) if (!textual.has(name)) expect(state.texts, name).toEqual([]);
  });

  it("types into the box and clears it with an empty text", async () => {
    const slug = scenario("connected");
    await port.open(`${mock.origin}/in/${slug}`);
    await port.click("messageButton");
    await port.type("messageBox", "some text");
    expect((await port.read(["messageBox"])).messageBox.texts.map((t) => t.trim())).toEqual(["some text"]);
    await port.type("messageBox", "");
    expect((await port.read(["messageBox"])).messageBox.texts.map((t) => t.trim())).toEqual([""]);
    expect(mock.state(slug)?.sent).toEqual([]);
  });

  it("refuses the mock origin when the program was not started with --allow-origin (nothing widens the rule by itself)", async () => {
    const other = await mkdtemp(join(tmpdir(), "stoolgtm-pw-test-"));
    const strict = await open(other, null);
    try {
      const before = mock.requests.length;
      await expect(strict.open(`${mock.origin}/in/abc-def`)).rejects.toThrow(/allowed origin/);
      expect(mock.requests.length).toBe(before);
    } finally {
      await strict.close();
      await rm(other, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    }
  }, 60_000);

  it("closing the window releases the profile folder: the same folder can be opened again", async () => {
    await port.close();
    port = await open(profileDir, mock.origin);
    const slug = scenario("pending");
    expect((await step("CHECK_CONNECTION", slug)).result).toEqual({ outcome: "DONE", code: "STILL_PENDING" });
  }, 60_000);

  it("the adapter and the fixtures agree on the pages: every state's selectors are found by the real browser", async () => {
    const slug = scenario("connect");
    await port.open(`${mock.origin}/in/${slug}`);
    await port.click("connectButton");
    expect((await port.read(["sendWithoutNoteButton"])).sendWithoutNoteButton.visible).toBe(true);
    await port.click("sendWithoutNoteButton");
    expect((await port.read(["pendingButton"])).pendingButton.visible).toBe(true);
  });
});
