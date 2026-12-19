/**
 * EVERYTHING that depends on how LinkedIn's pages look lives in this one file: the element selectors, the page paths and the phrases the program recognizes. When LinkedIn changes a page,
 * this file is the only fix. With linkedin-urls.mjs and test/mock-linkedin/, it is also the only place that may name the LinkedIn host (the safety scan enforces it).
 *
 * STATUS: these selectors and phrases are the coordinator-reviewed best guess of what the pages look like and they are NOT yet confirmed on a real account. They are exercised against the local
 * stand-in page (test/mock-linkedin/), which is built from exactly these selectors. The owner's first run (a rehearsal: no click on Connect or Send) is where they get confirmed or corrected.
 *
 * WHAT THE PROGRAM MAY READ (binding):
 *   - whether a named element is on the page, visible and enabled (the buttons Connect, Pending and Message, the dialog button, the message box, the Send button);
 *   - the TEXT of only these elements: `messageBox` (to make sure it is empty before typing and holds exactly the approved text before Send), `ownMessage` (the person's OWN sent messages in
 *     the open conversation, to confirm that the message appeared; a message of the other person is never selected) and `noticeText` (LinkedIn's own alert and warning boxes, to recognize a
 *     limit message). Text is compared inside the program and thrown away: it is never stored, logged or sent.
 *   - nothing else in the three tasks CONNECT, CHECK_CONNECTION and MESSAGE: no name, headline, photo, company, post, search result or inbox list is selected by them.
 *
 * CR-018 (phases F2 and F3, owner decisions A2 and A4) adds exactly two more reads, each used by ONE task and by no other:
 *   - FIND_CONTACTS reads the first result cards of ONE people-search page through `CARDS` below: per card its name, its headline and its profile link (the `href` of the title link), nothing else.
 *     It reads no profile, no photo, no "mutual connections" text, no location. It never clicks and never types.
 *   - CHECK_REPLY reads the TEXT of `theirMessage`: the messages the contact wrote in the open conversation (a message of the person's own is never read as text: `ownMessage` is only counted there).
 *     It never types and never presses Send.
 * Both kinds of text are PERSONAL DATA. They are held in memory only long enough to be put into the result, and are never written to a log line, a file or an error text.
 *
 * GUESSED SELECTORS (CR-018): the selectors for these two reads were written WITHOUT a real page to look at. Since 2026-12-16 the people-LIST ones (`resultList`, `resultCard`, `resultCardName`,
 * `resultCardHeadline`, `resultCardLink`) are written from a real page (see `RESULT_LIST` below) and still wait for the owner's next rehearsal to confirm them. STILL GUESSED: `resultEmpty` (the notice
 * of a search that finds nobody: nobody has seen it yet), `threadList`, `theirMessage`, `closeConversationButton`, and the search path in linkedin-urls.mjs. They are modelled on the classic LinkedIn markup and
 * on the local stand-in page, and the owner must check every one of them in a rehearsal (the MATCHES line; README, "Check these selectors on a real page"). A wrong selector must stop the program (nothing found
 * where something must be), never produce a wrong answer: the steps answer PAGE_NOT_AS_EXPECTED whenever the list or the conversation is not recognized.
 */

/**
 * WHERE on the page an element may be (binding, from the security review: a click must never land on another person's button):
 *   - TOP_CARD: the profile's own top card, the first block of the profile's main column (`[data-component-type="LazyColumn"]` inside `main`). The Connect, Pending and Message buttons are looked
 *     for there and nowhere else, so a "People you may know" card in the side rail, a sticky header or a feed card never counts. WRITTEN FROM THE REAL PAGE on 2026-12-16 (a structure printout of a real
 *     profile: roles, tags and attribute names only; LinkedIn's class names are scrambled and are never used). The real page has NO `h1` in `main` (the old guess `section:has(h1)` found nothing), the
 *     Connect and Message buttons are links (`a`) as well as buttons, the Message link has no aria-label (its address holds `/messaging/`), and the top card holds each action row TWICE (one for a wide
 *     and one for a narrow window), so every one of the three is looked for with `:visible` and must still be exactly one.
 *   - THE DIALOG: the invitation dialog (role "dialog").
 *   - THE CONVERSATION: the message form (`.msg-form`) of the messaging page that the Message button opens (2026-12-16: a full page, not a pop-up): the message box, its Send button, and the person's own
 *     messages. Before the program types or presses Send, the page must show the one-to-one card of THIS contact (`threadPerson`).
 */
const TOP_CARD = 'main [data-component-type="LazyColumn"] > :first-child';
const PROFILE_HEADER = `:nth-match(${TOP_CARD}, 1)`;
const CONVERSATION = ".msg-form";
/** The list of events of the open conversation (CR-018: where the messages of the contact are read; exactly one must be on the page, see tasks/check-reply.mjs). */
const THREAD = ".msg-s-message-list";
/**
 * One result of the people search and its parts (CR-018). WRITTEN FROM THE REAL PAGE on 2026-12-16: the owner ran a read-only structure printout (tag, class and attribute NAMES only, no text) on a real
 * people-search page. LinkedIn's class names there are scrambled and change with its releases, so NONE is used: only roles and tags. What the printout showed: the results are a `role="list"` inside `main`;
 * each child of the list is a wrapper that holds one `role="listitem"`. The name line is either a `span[role="link"]` inside the profile link or a profile link on the name line.
 * The headline is in the `div` immediately below the name line. The Connect button is never selected.
 * The list counts as the people list only when one of its items holds a link to a person, so another list on the page (or a notice) is never taken for it. The card is the list item; the three parts are looked for INSIDE one card.
 */
const RESULT_LIST = 'main [role="list"]:has(> * > [role="listitem"] a[href*="/in/"])';
const CARD_ITEM = `${RESULT_LIST} > * > [role="listitem"]`;
const CARD_PARTS = {
  /** Read the name without including the sibling connection degree. */
  name: ':is(a[href*="/in/"] p > span[role="link"], p > a[href*="/in/"])',
  /** The headline: the line right below the name line. (The line after it is the location: never selected.) */
  headline: ':is(a[href*="/in/"] p:has(> span[role="link"]), p:has(> a[href*="/in/"])) + div > p > span',
  /** The profile link: its `href` is the one thing read from it. It may be a company page or something else: linkedin-urls.mjs `normalizeProfileLink` decides, never this selector. */
  link: 'a[href*="/in/"]',
};

/**
 * The named elements. `css` is a plain CSS selector. `text` says how the text of the element may be read: "inner" (the visible text) for the elements that are allowed to deliver text (the ones listed above), absent for all the others.
 * `last` (optional) is how many of the last matches a text read returns instead of `READ_LIMITS.lastTexts`.
 * `single` marks an element the program clicks or types into: it is used ONLY when exactly ONE element matches (the step runners check it, and the browser adapter refuses a click or typing on anything
 * else). Zero is "not there"; two or more is "not sure which one", and the program stops.
 * The step runners and the browser adapter use the NAMES only.
 */
export const ELEMENTS = {
  // LinkedIn also offers Message on some profiles outside your network.
  firstDegree: { css: `${PROFILE_HEADER} :is([aria-label="1st degree connection" i], :text-matches("^ *[·•]? *1st([ -]degree( connection)?)? *$", "i")):visible` },
  profileHeadline: { css: `${PROFILE_HEADER} :is(p, .text-body-medium):visible`, text: "inner", last: 20 },
  connectButton: { css: `${TOP_CARD} :is(a, button)[aria-label^="Invite" i]:visible`, single: true },
  moreProfileActions: { css: PROFILE_HEADER, buttonName: /^More(?: actions)?$/i, single: true },
  connectMenuItem: { css: '[role="menu"]:visible [role="menuitem"][aria-label^="Invite" i]:has-text("Connect"):visible', single: true },
  pendingMenuItem: { css: '[role="menu"]:visible [role="menuitem"]:text-matches("^Pending$", "i"):visible' },
  // Pending: a link or button of the top card whose aria-label starts with "Pending" or whose text says "Pending" (the real page's Pending control was not seen yet: both ways are accepted).
  pendingButton: { css: `${TOP_CARD} :is(a, button)[aria-label^="Pending" i]:visible, ${TOP_CARD} :is(a, button):has-text("Pending"):visible` },
  messageButton: { css: `${TOP_CARD} :is(a[href*="/messaging/"], :is(a, button)[aria-label^="Message" i]):visible`, single: true },
  // The confirmation dialog of a connection request. The only button the program ever clicks in it is "Send without a note" (version one carries no note).
  // WRITTEN FROM THE REAL PAGE on 2026-12-16 (a structure printout of the pop-up): LinkedIn keeps several `dialog` elements in the page and only the one that is `open` is on screen; its buttons carry NO aria-label
  // (the label is the text), so the button is found by its text ("Send without a note", the one button of that pop-up that sends at once) inside the OPEN dialog. The "Add a note" control is a link, and the
  // note form's own Send is a separate dialog that is not open here; neither can match. The words are LinkedIn's own button label, not anything personal.
  sendWithoutNoteButton: { css: 'dialog[open] button:has-text("Send without a note")', single: true },
  // The message box, its Send button, and the person's own messages in the open conversation.
  // WRITTEN FROM THE REAL PAGE on 2026-12-16 (a structure printout of the messaging page the Message button opens): the box is the `contenteditable` element with role "textbox" inside the `.msg-form`
  // form, and the Send button is the one `type="submit"` button of that form (it is disabled until something is typed; the other buttons of the form are plain buttons).
  messageBox: { css: `${CONVERSATION} [role="textbox"][contenteditable="true"]`, text: "inner", single: true },
  sendMessageButton: { css: `${CONVERSATION} button[type="submit"]`, single: true },
  ownMessage: { css: ".msg-s-event-listitem:not(.msg-s-event-listitem--other) .msg-s-event-listitem__body", text: "inner" },
  // CR-018 F3 (CHECK_REPLY). The conversation's event list (exactly ONE must be on the page, so that the messages are certainly the contact's), the messages the contact wrote (the marker
  // "--other" is the one `ownMessage` already excludes; the text of up to five of them is read, `last` below), and the button that closes the conversation again. All GUESSED.
  // WRITTEN FROM THE REAL PAGE on 2026-12-16: the Message button does NOT open a pop-up on the profile. It opens a full messaging page (the path starts with /messaging/) whose conversation pane begins with a
  // one-to-one profile card of the person the conversation is with. `threadPerson` is the link of that card to the contact's profile: the `{slug}` in it is replaced with the slug of the task's profile link
  // (the port checks that it is a plain slug), so it matches only when the conversation is with THAT contact. It is what lets the program type and press Send on a messaging page: see tasks/common.mjs `inConversationOf`.
  threadPerson: { css: '.msg-s-profile-card-one-to-one a[href*="/in/{slug}/" i]', slug: true },
  threadList: { css: THREAD },
  theirMessage: { css: `${THREAD} .msg-s-event-listitem.msg-s-event-listitem--other .msg-s-event-listitem__body`, text: "inner", last: 5 },
  closeConversationButton: { css: '.msg-overlay-bubble-header button[aria-label^="Close your conversation" i]', single: true },
  // CR-018 F2 (FIND_CONTACTS). The people list, the "no results" notice, and the cards with their parts. The parts are COUNTED here (the rehearsal's MATCHES line) and READ through `CARDS` only. The list and the cards come from a real page (2026-12-16); the "no results" notice is still a guess.
  resultList: { css: RESULT_LIST },
  // WRITTEN FROM THE REAL PAGE on 2026-12-17 (a screenshot of a search with no match): LinkedIn shows the plain heading "No results found" (with "Try removing filters or rephrasing your search." and an "Edit search" button). The old class names did not match it, so the program stopped with PAGE_NOT_AS_EXPECTED on a perfectly normal "no results" page. The text is LinkedIn's own interface wording, not anything personal.
  resultEmpty: { css: 'main :is(.search-no-results__container, .artdeco-empty-state), :text-is("No results found")' },
  resultCard: { css: CARD_ITEM },
  resultCardName: { css: `${CARD_ITEM} ${CARD_PARTS.name}` },
  resultCardHeadline: { css: `${CARD_ITEM} ${CARD_PARTS.headline}` },
  resultCardLink: { css: `${CARD_ITEM} ${CARD_PARTS.link}` },
  // Things that stop the program. The password field is only DETECTED (the program never types into it).
  loginField: { css: 'input[name="session_password"]' },
  challengeMarker: { css: 'iframe[src*="captcha" i], iframe[title*="captcha" i], [id*="captcha" i]' },
  noticeText: { css: '[role="alert"], [role="alertdialog"]', text: "inner" },
};

export const ELEMENT_NAMES = Object.keys(ELEMENTS);

/**
 * How a result card is read (CR-018 F2): `item` finds the cards, the three parts are looked for inside ONE card. The browser adapter reads the visible text of `name` and `headline` and the `href`
 * attribute of `link` (the first match of each inside the card), and returns them to `tasks/find-contacts.mjs`, which cuts, cleans and checks them. Nothing else of a card is read.
 */
export const CARDS = { item: CARD_ITEM, name: CARD_PARTS.name, headline: CARD_PARTS.headline, link: CARD_PARTS.link };

/** Paths (on the allowed host) that mean a page other than the profile is showing. Checked in the order login, restricted, challenge, not found. */
export const PATHS = {
  login: [/^\/login(?:\/|$)/, /^\/uas\/login/, /^\/authwall(?:\/|$)/, /^\/signup(?:\/|$)/, /^\/checkpoint\/rm\//],
  restricted: [/^\/restricted(?:\/|$)/, /^\/checkpoint\/.*restrict/i],
  challenge: [/^\/checkpoint(?:\/|$)/],
  notFound: [/^\/404(?:\/|$)/, /^\/pagenotfound(?:\/|$)/],
};

/** Phrases in LinkedIn's own alert boxes (`noticeText`). Matched in memory and thrown away. */
export const PHRASES = {
  challenge: [/security (?:check|verification)/i, /verify (?:that )?you(?:'|’)?re (?:not )?a (?:robot|human|real person)/i, /\bcaptcha\b/i, /let(?:'|’)?s do a quick security check/i],
  restriction: [/account (?:has been |is |was )?(?:temporarily )?(?:restricted|suspended|limited)/i, /we(?:'|’)?ve restricted your account/i, /restricted your account/i],
  rateLimit: [
    /weekly invitation limit/i,
    /reached the (?:weekly )?(?:invitation|connection) limit/i,
    /(?:invitation|connection request)s? limit/i,
    /too many (?:invitations|requests|connection requests)/i,
    /limit on (?:sending )?(?:invitations|connection requests)/i,
    /you(?:'|’)?ve reached .* limit/i,
    // CR-018: the limits of the people search itself
    /commercial use limit/i,
    /(?:monthly|weekly|daily) search limit/i,
    /too many searches/i,
  ],
};

/** Fixed waits and limits. Plain numbers: nothing is randomized, nothing is meant to look human. */
export const TIMING = {
  /** A fixed wait after opening a page or an action, so the page can settle (milliseconds). */
  settleMs: 1500,
  navigationTimeoutMs: 30_000,
  actionTimeoutMs: 10_000,
  /** After pressing Send the program looks for the message in the conversation this many times, this far apart. */
  confirmPolls: 8,
  confirmPollMs: 1_000,
  /** CR-018 F2: after the people-search page is open the program looks for the result list this many times, this far apart (the blockers are looked for again each time). */
  listPolls: 6,
  listPollMs: 1_000,
  /** CR-018 F3: after the conversation is opened the program looks for its messages this many times, this far apart. */
  threadPolls: 4,
  threadPollMs: 1_000,
  /** After the Message button was clicked the program looks for the message box this many times, this far apart (the messaging page is a new page and builds itself after the click; the blockers are looked for again each time). */
  boxPolls: 8,
  boxPollMs: 1_000,
  /** After typing: how many times, and how far apart, the Send button is looked at while it becomes enabled (fixed, no random timing). */
  sendPolls: 5,
  sendPollMs: 1_000,
};

/**
 * What a read of a text element returns at most: the last `lastTexts` matches (an element may name its own number with `last`, as `theirMessage` does: five), each longer than `maxTextChars` characters reduced to its first and its last half (the real browser's text read; a message's closing words are kept).
 * A result card read returns at most the number of cards it is asked for, with the same cut on each text and `maxHrefChars` on a link.
 */
export const READ_LIMITS = { lastTexts: 3, maxTextChars: 2_500, maxHrefChars: 400 };
