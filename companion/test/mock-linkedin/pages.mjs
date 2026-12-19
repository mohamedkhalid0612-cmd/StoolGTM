/**
 * The HTML of the local stand-in for LinkedIn (see server.mjs). Every page is built with exactly the selectors of companion/src/selectors.mjs, so the real adapter (browser-playwright.mjs)
 * can be tested against it without ever touching LinkedIn.
 *
 * The pages hold two pieces of FAKE personal data on purpose, so a test can prove the program never read them: the name "Mock Person Name" in the headline of the profile and a message
 * "Other person text" from the contact in the conversation. Neither belongs to anybody.
 *
 * CR-018 adds two pages: the conversation of a profile in its "box" stage can hold messages of the contact in any order with the person's own (`conversation`), no messages at all (`noThread`), a second
 * open conversation (`twice: "thread"`) or no event list (`noThreadList`); and the people-search page (`peopleSearchPage`) with result cards of every kind the program must handle. The result cards and
 * the conversation hold FAKE people and FAKE texts that a test supplies (fixtures.mjs): the stand-in page invents no real person.
 *
 * Every profile page also holds BUTTONS OF SOMEBODY ELSE, in the places where LinkedIn shows them: a "People also viewed" card inside the main part (a section with no h1) and a sticky bar outside
 * the main part. The program's selectors are scoped to the top card (the section that holds the h1), so it must never see them. `twice` makes a second top-card-like section (or a second
 * message form) appear, so that an element matches twice and the program has to stop.
 */

export const MOCK_NAME = "Mock Person Name";
export const MOCK_OTHER_PERSON_TEXT = "Other person text that the program must never read";
export const LIMIT_TEXT = "You've reached the weekly invitation limit. Try again next week.";

export const escapeHtml = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const layout = (title, body) => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>${escapeHtml(title)}</title></head>
<body>
${body}
</body></html>
`;

const form = (action, inner) => `<form method="post" action="${escapeHtml(action)}">${inner}</form>`;

/**
 * The events of the open conversation, oldest first. `st.conversation` (a list of { from: "them" | "us", text }) is used when a test gave one, and `st.noThread` gives an empty conversation. Otherwise: the
 * one fixed message of the contact (`MOCK_OTHER_PERSON_TEXT`) and then the person's own messages (`st.thread`), as before CR-018.
 */
const eventsOf = (st) => {
  if (st.noThread) return [];
  if (Array.isArray(st.conversation)) return st.conversation;
  return [{ from: "them", text: MOCK_OTHER_PERSON_TEXT }, ...st.thread.map((text) => ({ from: "us", text }))];
};

/** One event of the conversation. The marker class "--other" is what says "from the contact". A message of the contact also shows the contact's name and a time next to the text, as the real page does: neither is read. */
const eventItem = (e) =>
  e.from === "them"
    ? `<li><div class="msg-s-event-listitem msg-s-event-listitem--other"><span class="msg-s-message-group__name">${MOCK_NAME}</span><time class="msg-s-message-group__timestamp">10:42</time><p class="msg-s-event-listitem__body">${escapeHtml(e.text)}</p></div></li>`
    : `<li><div class="msg-s-event-listitem"><p class="msg-s-event-listitem__body">${escapeHtml(e.text)}</p></div></li>`;

/**
 * The event list and the message form of an open conversation (the same markup whether it is a pop-up on the profile or the messaging page). `st.lateBoxMs`: the form is in the page but hidden, and is
 * shown after this many milliseconds (a messaging page that builds itself after the click).
 */
function conversationParts(slug, st) {
  const s = `/in/${slug}`;
  const items = eventsOf(st).map(eventItem).join("\n    ");
  const secondThread = st.twice === "thread" ? `<ul class="msg-s-message-list">${eventItem({ from: "them", text: "A message in another open conversation" })}</ul>` : "";
  const list = st.noThreadList ? `<ul class="not-the-event-list">${items}</ul>` : `<ul class="msg-s-message-list">${items}</ul>`;
  const secondBox = st.twice === "box" ? `<form class="msg-form" onsubmit="return false"><div role="textbox" contenteditable="true" aria-label="Write a message…" id="box-2"></div><button type="button" id="send-button-2">Send</button></form>` : "";
  const secondSend = st.twice === "send" ? '<button type="submit" id="send-button-2">Send</button>' : "";
  const late = Number.isInteger(st.lateBoxMs) && st.lateBoxMs > 0;
  const box = st.noBox
    ? ""
    : `${secondBox}<div id="box-wrap"${late ? ' style="display:none"' : ""}><form class="msg-form" onsubmit="return false">
    <div role="textbox" contenteditable="true" aria-label="Write a message…" id="box">${escapeHtml(st.prefill ?? "")}</div>
    <button type="submit" id="send-button">Send</button>${secondSend}
  </form></div>
  <script>
    document.getElementById("send-button").addEventListener("click", async (event) => {
      event.preventDefault();
      const text = document.getElementById("box").innerText;
      await fetch("${s}/send", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text }) });
      location.reload();
    });${late ? `\n    setTimeout(() => { document.getElementById("box-wrap").style.display = "block"; }, ${st.lateBoxMs});` : ""}
  </script>`;
  return { secondThread, list, box };
}

/**
 * The messaging page the Message button opens on the real LinkedIn (2026-12-16): a full page, not a pop-up on the profile. Its conversation pane begins with the one-to-one card of the person it is with
 * (a link to that person's profile). `st.noPersonCard`: no card; `st.cardSlug`: the card belongs to another person.
 */
export function messagingPage(slug, st) {
  const { secondThread, list, box } = conversationParts(slug, st);
  const card = st.noPersonCard ? "" : `<div class="msg-s-profile-card msg-s-profile-card-one-to-one"><a class="profile-card-one-to-one__profile-link" href="/in/${st.cardSlug ?? slug}/"><span>${MOCK_NAME}</span></a></div>`;
  const alert = st.alert ? `<div role="alertdialog"><p>${escapeHtml(st.alert)}</p></div>` : "";
  return layout("Messaging", `<main class="msg-page"><div class="msg-thread">${card}${secondThread}${list}${box}</div></main>${alert}`);
}

/** The profile page in a given stage. `st` holds `stage`, `alert`, `thread`, `conversation`, `noThread`, `noThreadList`, `noCloseButton`, `prefill`, `noBox`, `openProfile`, `captcha`, `loginField`. */
export function profilePage(slug, st) {
  const s = `/in/${slug}`;
  const buttons = [];
  if (st.stage === "profile" || st.stage === "dialog") buttons.push(form(`${s}/connect`, `<button type="submit" aria-label="Invite ${MOCK_NAME} to connect">Connect</button>`));
  if (st.stage === "pending") buttons.push(`<button type="button" aria-label="Pending, click to withdraw invitation sent to ${MOCK_NAME}">Pending</button>`);
  if (st.stage === "connected" || st.stage === "box" || (st.openProfile && (st.stage === "profile" || st.stage === "dialog"))) {
    buttons.push(form(`${s}/open-message`, `<button type="submit" aria-label="Message ${MOCK_NAME}">Message</button>`));
  }
  // A second action row INSIDE the top card (the real page holds each row twice, for a wide and a narrow window): used to prove that a button which matches twice is never clicked.
  const second = (inner) => `<div class="second-row">${inner}</div>`;
  let moreCards = "";
  if (st.twice === "connectButton" && (st.stage === "profile" || st.stage === "dialog")) moreCards = second('<button type="button" aria-label="Invite Other Person to connect">Connect</button>');
  if (st.twice === "messageButton" && st.stage === "connected") moreCards = second('<button type="button" aria-label="Message Other Person">Message</button>');
  let overlay = "";
  if (st.stage === "dialog") {
    // The shape of the real pop-up (2026-12-16): several `dialog` elements sit in the page and only the one with `open` is shown; the buttons carry their label as text, not as an aria-label. A closed
    // note-form dialog with its own (disabled) Send is there too, as on the real page, to prove that it is never taken for the button of the open one.
    overlay = `<dialog open aria-labelledby="send-invite-modal">
  <button type="button" data-dialog-dismiss aria-label="Dismiss">X</button>
  <h2 id="send-invite-modal">Add a note to your invitation?</h2>
  ${form(`${s}/invite-note`, `<button type="submit">Add a note</button>`)}
  ${form(`${s}/invite`, `<button type="submit">Send without a note</button>`)}
</dialog>
<dialog><form><textarea></textarea><footer><button type="submit" disabled>Send</button></footer></form></dialog>`;
  }
  if (st.stage === "box") {
    const { secondThread, list, box } = conversationParts(slug, st);
    overlay = `<aside class="msg-overlay">
  <header class="msg-overlay-bubble-header"><h2>Messaging</h2>${st.noCloseButton ? "" : form(`${s}/close-message`, `<button type="submit" aria-label="Close your conversation with ${MOCK_NAME}">Close</button>`)}</header>
  ${secondThread}${list}
  ${box}
</aside>`;
  }
  const alert = st.alert ? `<div role="alertdialog"><p>${escapeHtml(st.alert)}</p></div>` : "";
  const extra = [st.captcha ? '<iframe title="captcha challenge" src="about:blank"></iframe>' : "", st.loginField ? '<input type="password" name="session_password">' : ""].join("");
  return layout(
    "Profile",
    `<main>
  <section class="column" aria-label="profile"><div data-component-type="LazyColumn">
    <div class="first-block"><section class="top-card" componentkey="top">
      <p>${MOCK_NAME}</p>
      ${st.stage === "connected" || st.stage === "box" ? "<span>1st</span>" : ""}
      <p>Headline of the mock profile</p>
      <div class="actions">${buttons.join("\n    ")}</div>
      ${moreCards}
    </section></div>
    <div class="about-block"><section><h2>About</h2><p>More of the mock profile</p></section></div>
  </div></section>
  <aside class="rail" aria-label="more people">
    <section class="also-viewed">
      <h2>People also viewed</h2>
      <button type="button" aria-label="Invite Other Person to connect">Connect</button>
    </section>
  </aside>
</main>
<nav class="sticky-bar"><button type="button" aria-label="Message Other Person">Message</button></nav>
${overlay}
${alert}
${extra}`,
  );
}

/** A page of the same host that is NOT the profile (the feed), with a Connect button of somebody else where the profile's top card would be. */
export const feedPage = () =>
  layout("Feed", `<main><h1>Feed</h1><div data-component-type="LazyColumn"><div class="suggestion"><button type="button" aria-label="Invite Other Person to connect">Connect</button></div></div></main>`);

export const loginPage = () =>
  layout("Sign in", `<main><h1>Sign in</h1><form method="post" action="/login"><input name="session_key" type="text"><input name="session_password" type="password"><button type="submit">Sign in</button></form></main>`);

export const challengePage = () =>
  layout("Security verification", `<main><h1>Security verification</h1><p>Let's do a quick security check.</p><iframe title="captcha challenge" src="about:blank"></iframe></main>`);

export const restrictedPage = () => layout("Restricted", `<main><h1>Your account has been temporarily restricted</h1><p>This is a mock notice.</p></main>`);

export const notFoundPage = () => layout("Page not found", `<main><h1>This page doesn't exist</h1></main>`);

/** A page with none of the buttons: the program must stop with "page not as expected". */
export const unexpectedPage = () => layout("Something else", `<main><h1>Something else</h1><p>No buttons here.</p></main>`);

/** A page that shows the weekly-limit message in an alert box. */
export const limitPage = () => layout("Limit", `<main><h1>Limit</h1></main><div role="alertdialog"><p>${escapeHtml(LIMIT_TEXT)}</p></div>`);

// ---------------------------------------------------------------------------------------------------------------------
// CR-018: the people-search page
// ---------------------------------------------------------------------------------------------------------------------

/** The limit message of the people search itself (it holds the phrase "commercial use limit"). */
export const SEARCH_LIMIT_TEXT = "You've reached the commercial use limit on people searches. Upgrade to keep searching.";

/**
 * One result card. `href` is the address of the title link exactly as the page holds it (a path, an absolute address, a company page, another host ...); a card whose `href` is not a string has no title link
 * at all (a member whose profile is private). `name` and `headline` are shown as text (escaped: a script tag in a headline is text, as on the real page). Each card also holds a Connect button of its own: a form
 * that the stand-in server counts, so a test can prove that the program never clicks it.
 * @param {{ name?: string, headline?: string, href?: string | null, titleLink?: boolean }} c @param {number} i
 */
const resultCard = (c, i) => {
  // The shape of a real card (2026-12-16, from a structure printout of the real page; scrambled class names left out on purpose): a wrapper holding one role="listitem"; inside it ONE link
  // to the profile wraps the card; the name is the span with role="link" in the first `p`; the headline is the `p` in the `div` after it; then the location. A member whose profile is private has
  // no link and no role="link" span. The Connect button sits beside the link, as a form that the stand-in server counts.
  const headline = c.headline === undefined ? "" : `<div><p><span>${escapeHtml(c.headline)}</span></p></div>`;
  const place = "<div><p><span>Mock City, Mock Country</span></p></div>";
  const text = (nameHtml) => `<div><div><div><p componentkey="n${i}">${nameHtml}</p>${headline}${place}</div></div></div>`;
  const name = escapeHtml(c.name ?? "");
  const degree = "<span><span>3rd+</span></span>";
  let body = text(`<span>${escapeHtml(c.name ?? "LinkedIn Member")}</span>`);
  if (typeof c.href === "string") {
    const href = escapeHtml(c.href);
    body = c.titleLink
      ? text(`<a href="${href}" data-view-name="search-result-title"><span></span>${name}<span role="img" aria-label="Verified"></span></a>${degree}`)
      : `<a tabindex="0" href="${href}" componentkey="k${i}">${text(`<span role="link" tabindex="0">${name}</span>${degree}`)}</a>`;
  }
  return `<div componentkey="c${i}"><div role="listitem"><div data-display-contents>${body}<div>${form("/search/connect", `<input type="hidden" name="card" value="${i}"><button type="submit" aria-label="Invite ${escapeHtml(c.name ?? "this member")} to connect">Connect</button>`)}</div></div></div></div>`;
};

/**
 * The people-search results page. `o.cards`: the cards in order; `o.emptyNotice`: show the "no results" notice (default: shown when there are no cards); `o.noList`: no list and no notice at all (a page that is
 * not what the program expected); `o.lateMs`: the cards are put into the list by the page itself after this many milliseconds (a page that loads slowly); `o.alert`: an alert box with this text above the list;
 * `o.captcha`, `o.loginField`: a CAPTCHA frame or a password field on the page.
 * @param {{ cards?: object[], emptyNotice?: boolean, noList?: boolean, lateMs?: number, alert?: string, captcha?: boolean, loginField?: boolean }} o
 */
export function peopleSearchPage(o = {}) {
  const cards = o.cards ?? [];
  const items = cards.map(resultCard).join("\n");
  const late = typeof o.lateMs === "number" && o.lateMs > 0;
  const lateScript = late ? `<script>setTimeout(function () { document.querySelector('main [role="list"]').innerHTML = ${JSON.stringify(items).replace(/</g, "\\u003c")}; }, ${Math.floor(o.lateMs)});</script>` : "";
  const list = o.noList ? "" : `<div role="list">${late ? "" : items}</div>`;
  const notice = !o.noList && (o.emptyNotice ?? (cards.length === 0 && !late)) ? `<div class="search-no-results__container"><h2>No results found</h2><p>Try shorter or different keywords.</p></div>` : "";
  const alert = o.alert ? `<div role="alertdialog"><p>${escapeHtml(o.alert)}</p></div>` : "";
  const extra = [o.captcha ? '<iframe title="captcha challenge" src="about:blank"></iframe>' : "", o.loginField ? '<input type="password" name="session_password">' : ""].join("");
  return layout("People search", `<main>
  <div class="search-results-container">
    <h2>People</h2>
    ${list}
    ${notice}
  </div>
</main>
${alert}
${extra}
${lateScript}`);
}

/** A search page that shows only the limit message of the people search. */
export const searchLimitPage = () => layout("Limit", `<main><h2>Search limit</h2></main><div role="alertdialog"><p>${escapeHtml(SEARCH_LIMIT_TEXT)}</p></div>`);
