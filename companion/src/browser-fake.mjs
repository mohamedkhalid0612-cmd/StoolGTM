/**
 * FakeLinkedIn: the test double of the BrowserPort. It behaves like the pages the program must handle (a profile with Connect, the invitation dialog, Pending, a connected profile with a message
 * box, the conversation after Send, and every page that must stop the program) and records every call it receives, so a test can prove what the program did and, above all, what it did NOT do
 * (no click on Connect in a rehearsal, no typing, no second Send).
 *
 * It is plain data and plain functions: no browser, no network, no timers. The real adapter is browser-playwright.mjs; the local stand-in page for it is test/mock-linkedin/.
 */
import { ELEMENTS, ELEMENT_NAMES, READ_LIMITS } from "./selectors.mjs";
import { allowedOrigins, LINKEDIN_ORIGIN } from "./linkedin-urls.mjs";

const LIMIT_TEXT = "You've reached the weekly invitation limit. Try again next week.";
const RESTRICTION_TEXT = "Your account has been temporarily restricted.";
const CHALLENGE_TEXT = "Let's do a quick security check to make sure you're not a robot.";

const blank = () => ({ present: false, visible: false, enabled: false, count: 0, texts: [] });
const clipText = (s, max) => (typeof s === "string" && s.length > max ? s.slice(0, max) : s);

/**
 * @typedef {Object} FakeScenario
 * @property {"connect"|"pending"|"connected"|"login"|"challenge"|"restricted"|"notFound"|"unexpected"|"loginField"|"captchaFrame"|"restrictionAlert"|"challengeAlert"|"limitAlert"|"offsite"|"feed"|"search"} [profile]
 *   what the profile link leads to (default "connect"). "feed": the link lands on /feed/ of the same host, a page that shows a Connect button of somebody else. "search" (CR-018): the address opened is the
 *   people-search page; it shows the list and the cards of `cards` (and no profile). Every blocker value works for a search address too (the page is the blocker, whatever was opened).
 * @property {{ name?: string, headline?: string, href?: string | null }[]} [cards]   (search) the result cards of the page, in order. A card with `href: null` has no title link; a missing `name` or `headline` is a card without that part
 * @property {boolean} [hiddenCaptcha]            the page carries a HIDDEN element with "captcha" in its id (a real LinkedIn page does); the person sees no check, so it must not stop the program
 * @property {boolean} [noList]                 (search) the page shows no result list and no "no results" notice (a page that is not what the program expected)
 * @property {boolean} [emptyNotice]            (search) the page shows the "no results" notice (default: shown when there are no cards; `false` with no cards is a list with no notice)
 * @property {string} [alert]                   (search) an alert box with this text is on the page (a limit message above the cards, for example)
 * @property {boolean} [cardsAfterPolls]        (search) the cards appear only after the first look (a page that loads slowly)
 * @property {string[]} [theirMessages]         (connected, CR-018) messages the contact wrote, in the conversation that opens after Message was clicked (oldest first)
 * @property {boolean} [noThreadList]           (connected, CR-018) the conversation shows no event list
 * @property {number} [threadListCount]         (connected, CR-018) how many event lists the page shows (default 1; 2 = two conversations are open)
 * @property {boolean} [noCloseButton]          (connected, CR-018) the conversation has no close button
 * @property {boolean} [openProfile]            (connect) the Message button is shown next to Connect
 * @property {boolean} [noDialog]               (connect) Connect makes the request at once, with no dialog
 * @property {boolean} [dialogWithoutSendButton] the dialog has no "Send without a note" button
 * @property {boolean} [limitOnConnect]         clicking Connect shows the weekly-limit message
 * @property {boolean} [limitOnInvite]          sending the invitation shows the weekly-limit message
 * @property {boolean} [noPendingAfterInvite]   after the invitation the page does not show Pending
 * @property {boolean} [noBoxAfterMessageClick] the Message button does not open a box
 * @property {boolean} [messagePage]            (default true; false = a pop-up on the profile) the Message button opens a full messaging page (path /messaging/thread/...), as the real LinkedIn does, not a pop-up on the profile; it shows the one-to-one card of the contact
 * @property {string}  [conversationWith]       (messagePage) the slug the conversation card belongs to (default: the contact of the task); another slug is a conversation with somebody else
 * @property {boolean} [noPersonCard]           (messagePage) the page shows no one-to-one card at all
 * @property {number}  [boxAfterReads]          (messagePage) the box and the card appear only after this many looks at the page (a messaging page that builds itself slowly)
 * @property {string}  [boxPrefill]             the box already holds this text
 * @property {boolean} [boxIgnoresTyping]       typed text does not appear in the box
 * @property {boolean} [sendButtonDisabled]
 * @property {string} [profileHeadline]  headline at the top of the contact's profile
 * @property {"connectButton"|"pendingButton"|"messageButton"|"messageBox"|"sendMessageButton"|"sendWithoutNoteButton"} [twice]  this element matches TWICE (the program must stop: it cannot tell which one is the contact's)
 * @property {string} [landsOnPath]            the page is on this path after the profile link was opened (the profile page itself, but at another path)
 * @property {string} [movesOnType]             after the program types into the message box the page is on this path
 * @property {{ name: string, path: string }} [movesOnClick]  after a click on this element the page is on this path (a page that navigates away by itself)
 * @property {"shows"|"silent"|"stale"} [afterSend]  the message appears in the conversation / never appears / an identical older message is there and nothing new appears
 * @property {string[]} [threadBefore]          own messages already in the conversation
 * @property {{ op: "open"|"read"|"readCards"|"click"|"type", name?: string, afterSend?: boolean }} [failOn]  an operation that throws (`afterSend`: the click on Send goes through and then throws)
 */

export class FakeLinkedIn {
  /** @param {FakeScenario} [scenario] @param {{ allowOrigin?: string | null }} [options] */
  constructor(scenario = {}, options = {}) {
    // The Message button opens the full messaging page, as the real LinkedIn does (a pop-up on the profile is trusted only on the local stand-in page: see tasks/common.mjs `inConversationOf`); `messagePage: false` models the pop-up shape.
    this.scenario = { profile: "connect", afterSend: "shows", messagePage: true, ...scenario };
    this.allowOrigin = options.allowOrigin ?? null;
    /** Every call, in order: `{ op, name?, url?, length?, key? }`. */
    this.calls = [];
    this.closed = false;
    /** The texts that were really "sent" by a click on Send. */
    this.sent = [];
    /** Every text that was typed into a box, in full (it is test data). */
    this.typed = [];
    this.invitationsSent = 0;
    this.thread = [...(this.scenario.threadBefore ?? [])];
    this.theirs = [...(this.scenario.theirMessages ?? [])];
    this.looks = 0;
    this.closeClicks = 0;
    this.page = "blank";
    this.origin = LINKEDIN_ORIGIN;
    this.path = "/";
    this.boxText = "";
    this.alert = null;
    this.profileSlug = "";
    this.boxLooks = 0;
  }

  /** The names of the elements that were clicked, in order. */
  get clicked() {
    return this.calls.filter((c) => c.op === "click").map((c) => c.name);
  }

  count(op, name) {
    return this.calls.filter((c) => c.op === op && (name === undefined || c.name === name)).length;
  }

  #maybeFail(op, name) {
    const f = this.scenario.failOn;
    if (f && f.op === op && (f.name === undefined || f.name === name) && !f.afterSend) throw Object.assign(new Error("simulated browser failure"), { name: "TimeoutError" });
  }

  async open(url) {
    this.calls.push({ op: "open", url });
    this.#maybeFail("open");
    const parsed = new URL(url);
    if (!allowedOrigins(this.allowOrigin).includes(parsed.origin)) throw new Error("the fake browser refuses an origin that is not allowed");
    this.origin = parsed.origin;
    this.path = parsed.pathname;
    this.profileSlug = /^\/in\/([^/]+)/.exec(parsed.pathname)?.[1] ?? "";
    this.alert = null;
    this.boxText = this.scenario.boxPrefill ?? "";
    switch (this.scenario.profile) {
      case "connect": this.page = "profile"; break;
      case "pending": this.page = "pending"; break;
      case "connected": this.page = "connected"; break;
      case "login": this.page = "login"; this.path = "/login"; break;
      case "challenge": this.page = "plain"; this.path = "/checkpoint/challenge/abc"; break;
      case "restricted": this.page = "plain"; this.path = "/restricted"; break;
      case "notFound": this.page = "plain"; this.path = "/404"; break;
      case "unexpected": this.page = "plain"; break;
      case "loginField": this.page = "loginField"; break;
      case "captchaFrame": this.page = "captchaFrame"; break;
      case "restrictionAlert": this.page = "plain"; this.alert = RESTRICTION_TEXT; break;
      case "challengeAlert": this.page = "plain"; this.alert = CHALLENGE_TEXT; break;
      case "limitAlert": this.page = "plain"; this.alert = LIMIT_TEXT; break;
      case "offsite": this.page = "plain"; this.origin = "https://elsewhere.example"; break;
      case "feed": this.page = "profile"; this.path = "/feed/"; break;
      case "search": this.page = "search"; this.looks = 0; this.alert = this.scenario.alert ?? null; break;
      default: this.page = "plain";
    }
    if (this.scenario.landsOnPath !== undefined) this.path = this.scenario.landsOnPath;
  }

  async location() {
    this.calls.push({ op: "location" });
    return { origin: this.origin, path: this.path };
  }

  #elements() {
    const e = {};
    const show = (name, extra = {}) => {
      e[name] = { present: true, visible: true, enabled: true, count: 1, texts: [], ...extra };
    };
    const sc = this.scenario;
    if (sc.profileHeadline && (this.page === "profile" || this.page === "connected")) {
      show("profileHeadline", { texts: [sc.profileHeadline] });
    }
    switch (this.page) {
      case "profile":
        show("connectButton");
        if (sc.openProfile) show("messageButton");
        break;
      case "dialog":
        show("connectButton");
        if (!sc.dialogWithoutSendButton) show("sendWithoutNoteButton");
        break;
      case "pending":
        show("pendingButton");
        break;
      case "connected":
        show("messageButton");
        if (!sc.messageWithoutConnection) show("firstDegree");
        break;
      case "box":
        // On a messaging page the profile's buttons are not there; the card of the conversation is (it is what ties the page to a person).
        if (!sc.messagePage) show("messageButton");
        if (sc.messagePage && this.boxLooks <= (sc.boxAfterReads ?? 0)) break;
        if (sc.messagePage && !sc.noPersonCard) show("threadPerson", { count: 1, slug: sc.conversationWith ?? this.profileSlug });
        show("messageBox", { texts: [this.boxText] });
        show("sendMessageButton", { enabled: !sc.sendButtonDisabled });
        show("ownMessage", { count: this.thread.length, texts: this.thread.slice(-READ_LIMITS.lastTexts) });
        if (!sc.noThreadList) show("threadList", { count: sc.threadListCount ?? 1 });
        if (this.theirs.length > 0) show("theirMessage", { count: this.theirs.length, texts: this.theirs.slice(-(ELEMENTS.theirMessage.last ?? READ_LIMITS.lastTexts)) });
        // The real messaging page has no button that closes the conversation (only a pop-up on the profile has one).
        if (!sc.noCloseButton && !sc.messagePage) show("closeConversationButton");
        break;
      case "search": {
        const cards = sc.cards ?? [];
        const visibleCards = sc.cardsAfterPolls && this.looks < 2 ? [] : cards;
        if (!sc.noList) show("resultList");
        if (!sc.noList && (sc.emptyNotice ?? cards.length === 0)) show("resultEmpty");
        if (visibleCards.length > 0) {
          show("resultCard", { count: visibleCards.length });
          const some = (f) => visibleCards.filter(f).length;
          // The name is read inside the title link (as the real selector does), so a card with no link has no name element to match.
          if (some((c) => c.name !== undefined && typeof c.href === "string")) show("resultCardName", { count: some((c) => c.name !== undefined && typeof c.href === "string") });
          if (some((c) => c.headline !== undefined)) show("resultCardHeadline", { count: some((c) => c.headline !== undefined) });
          if (some((c) => typeof c.href === "string")) show("resultCardLink", { count: some((c) => typeof c.href === "string") });
        }
        break;
      }
      case "loginField":
        show("loginField");
        break;
      case "login":
        show("loginField");
        break;
      case "captchaFrame":
        show("challengeMarker");
        break;
      default:
        break;
    }
    if (sc.hiddenCaptcha) show("challengeMarker", { visible: false, enabled: false });
    if (this.alert !== null) show("noticeText", { texts: [this.alert] });
    if (sc.twice && e[sc.twice]) e[sc.twice] = { ...e[sc.twice], count: 2 };
    return e;
  }

  /** @param {string[]} names @param {import("./browser-port.mjs").ReadOptions} [options] @returns {Promise<Record<string, import("./browser-port.mjs").ElementState>>} */
  async read(names, options = {}) {
    const countOnly = options?.countOnly === true;
    this.calls.push({ op: "read", names: [...names], countOnly });
    this.#maybeFail("read");
    if (this.page === "search" && names.includes("resultCard")) this.looks += 1;
    if (this.page === "box" && names.includes("messageBox")) this.boxLooks += 1;
    const now = this.#elements();
    /** @type {Record<string, import("./browser-port.mjs").ElementState>} */
    const out = {};
    for (const name of names) {
      if (!ELEMENT_NAMES.includes(name)) throw new Error(`unknown element name: ${name}`);
      let el = now[name] ?? blank();
      if (ELEMENTS[name].slug === true) {
        // The card of a conversation matches only for the slug it belongs to; an element that needs a slug refuses a read without one.
        if (typeof options?.slug !== "string" || !/^[a-z0-9_%-]{3,100}$/.test(options.slug)) throw new Error(`the element ${name} needs a plain profile slug`);
        el = el.present && el.slug === options.slug ? el : blank();
      }
      out[name] = { present: el.present, visible: el.visible, enabled: el.enabled, count: el.count, texts: ELEMENTS[name].text && !countOnly ? [...el.texts] : [] };
    }
    return out;
  }

  /** @param {number} limit @returns {Promise<import("./browser-port.mjs").RawCard[]>} */
  async readCards(limit) {
    this.calls.push({ op: "readCards", limit });
    this.#maybeFail("readCards");
    if (this.page !== "search" || this.scenario.noList) return [];
    const visible = this.scenario.cardsAfterPolls && this.looks < 2 ? [] : (this.scenario.cards ?? []);
    return visible.slice(0, Number.isInteger(limit) && limit > 0 ? limit : 0).map((c) => ({
      name: clipText(c.name ?? "", READ_LIMITS.maxTextChars),
      headline: clipText(c.headline ?? "", READ_LIMITS.maxTextChars),
      href: typeof c.href === "string" ? clipText(c.href, READ_LIMITS.maxHrefChars) || null : null,
    }));
  }

  async click(name) {
    this.calls.push({ op: "click", name });
    this.#maybeFail("click", name);
    const el = this.#elements()[name];
    if (!el || !el.visible || !el.enabled) throw new Error(`the fake browser cannot click ${name}`);
    if (ELEMENTS[name].single && el.count !== 1) throw new Error(`the fake browser will not click ${name}: ${el.count} elements match`);
    const sc = this.scenario;
    if (name === "connectButton" && this.page === "profile") {
      if (sc.limitOnConnect) this.alert = LIMIT_TEXT;
      else if (sc.noDialog) {
        this.invitationsSent += 1;
        this.page = "pending";
      } else this.page = "dialog";
    } else if (name === "sendWithoutNoteButton") {
      if (sc.limitOnInvite) {
        this.alert = LIMIT_TEXT;
        this.page = "profile";
      } else {
        this.invitationsSent += 1;
        this.page = sc.noPendingAfterInvite ? "profile" : "pending";
      }
    } else if (name === "messageButton") {
      if (!sc.noBoxAfterMessageClick) {
        this.page = "box";
        this.boxLooks = 0;
        if (sc.messagePage) this.path = "/messaging/thread/2-mock/";
      }
    } else if (name === "closeConversationButton") {
      this.closeClicks += 1;
      this.page = "connected";
    } else if (name === "sendMessageButton") {
      this.sent.push(this.boxText);
      const text = this.boxText;
      this.boxText = "";
      if (sc.afterSend === "shows") this.thread.push(text);
      if (sc.failOn?.op === "click" && sc.failOn.afterSend) throw Object.assign(new Error("simulated failure after the click"), { name: "TimeoutError" });
    }
    if (sc.movesOnClick && sc.movesOnClick.name === name) this.path = sc.movesOnClick.path;
  }

  async type(name, text) {
    this.calls.push({ op: "type", name, length: text.length });
    this.#maybeFail("type", name);
    const el = this.#elements()[name];
    if (!el || !el.visible) throw new Error(`the fake browser cannot type into ${name}`);
    if (ELEMENTS[name].single && el.count !== 1) throw new Error(`the fake browser will not type into ${name}: ${el.count} elements match`);
    if (name === "messageBox") {
      if (text !== "") this.typed.push(text);
      if (!this.scenario.boxIgnoresTyping || text === "") this.boxText = text;
      if (this.scenario.movesOnType !== undefined && text !== "") this.path = this.scenario.movesOnType;
    }
  }

  async close() {
    this.calls.push({ op: "close" });
    this.closed = true;
  }
}
