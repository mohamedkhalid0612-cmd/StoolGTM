/**
 * BrowserPort: the whole of what the step runners may ask of a browser. Everything in the companion that is about LinkedIn is written against this small interface, so it can be tested with a
 * fake (browser-fake.mjs) and run for real with the adapter (browser-playwright.mjs).
 *
 * What is NOT in the interface, on purpose: no cookie, no browser storage, no network request, no script that runs inside the page, no screenshot, no page source. A step can only open an
 * address, look at named elements (including HOW MANY of them match), read the result cards of a people search (CR-018, `readCards`), click one named element and type into one.
 *
 * Elements are addressed by NAME (see ELEMENTS in selectors.mjs); a port resolves the name to its own selector, so no selector string leaves selectors.mjs.
 *
 * @typedef {Object} ElementState
 * @property {boolean} present  the element is on the page
 * @property {boolean} visible  it is shown
 * @property {boolean} enabled  it can be clicked or typed into
 * @property {number} count     how many elements match (the program acts only on an element that has exactly ONE match: see `single` in selectors.mjs)
 * @property {string[]} texts   the visible text of the LAST matches (at most READ_LIMITS.lastTexts), only for the elements that selectors.mjs allows text for; empty otherwise
 *
 * @typedef {Object} ReadOptions
 * @property {boolean} [countOnly]  do not read the text of any element: the answer holds the numbers (present, visible, enabled, count) and an empty `texts`. A rehearsal and the steps that must not look at text use it.
 * @property {string} [slug]  the slug of the contact's profile link, for the elements marked `slug: true` in selectors.mjs (the one-to-one card of a conversation: it matches only when the conversation is with THIS contact). Only a plain slug is accepted.
 *
 * @typedef {Object} RawCard
 * @property {string} name      the visible name text of the card ("" when the card has none), cut at READ_LIMITS.maxTextChars
 * @property {string} headline  the visible headline text of the card ("" when none), cut at READ_LIMITS.maxTextChars
 * @property {string | null} href  the `href` of the card's title link as the page holds it, or null when the card has none (cut at READ_LIMITS.maxHrefChars)
 *
 * @typedef {Object} PageLocation
 * @property {string} origin  an origin such as the allowed one
 * @property {string} path    the path only, without query or fragment
 *
 * @typedef {Object} BrowserPort
 * @property {(url: string) => Promise<void>} open                                        go to an address (the port refuses an origin that is not allowed)
 * @property {() => Promise<PageLocation>} location                                       where the page is now
 * @property {(names: string[], options?: ReadOptions) => Promise<Record<string, ElementState>>} read   look at named elements (`{ countOnly: true }` reads no text at all: only the numbers)
 * @property {(limit: number) => Promise<RawCard[]>} readCards                            CR-018 F2: the first `limit` result cards of the people-search list in page order, each as the raw name, headline and link the page holds (the step cuts, cleans and checks them)
 * @property {(name: string) => Promise<void>} click                                      click a named element (throws when it is not there, not clickable, or when a `single` element matches more than once)
 * @property {(name: string, text: string) => Promise<void>} type                         replace the content of a named text box with this text ("" clears it; same rule for `single`)
 * @property {() => Promise<void>} close                                                  close the browser window
 */

export const PORT_METHODS = ["open", "location", "read", "readCards", "click", "type", "close"];

/** Throws when something that is not a BrowserPort is handed to a step runner. */
export function assertBrowserPort(port) {
  for (const m of PORT_METHODS) {
    if (typeof port?.[m] !== "function") throw new TypeError(`A browser port needs a ${m}() method`);
  }
  return port;
}
