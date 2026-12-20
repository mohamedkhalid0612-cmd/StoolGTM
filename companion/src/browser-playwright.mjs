/**
 * The real BrowserPort: it drives the person's own, already installed Chrome with the browser library `playwright-core` (the "core" package: it drives an installed browser and downloads none).
 * The library is NOT a dependency yet. It is added inside this folder only after the owner has said yes to installing it, and until then this file loads fine and `openPlaywrightBrowser` ends
 * with a plain "not installed" error (the library is loaded with a dynamic import, at the moment a browser is needed).
 *
 * How the browser is started (documented playwright-core API: `chromium.launchPersistentContext`):
 *   - the person's installed Chrome (`channel: "chrome"`), or the program named in the settings (`chrome_path`);
 *   - a DEDICATED profile folder under the person's home (see settings.mjs), so the LinkedIn login stays on this computer's disk and nowhere else;
 *   - a visible window (headless is off): the person can watch, and can act in it when a person is needed;
 *   - NO extra launch arguments, no flag of our own, no proxy, no changed user agent, no changed viewport and no script that hides the automation. The library's own default flags are left as they
 *     are, with two options set so that the library does not weaken or take over anything:
 *       `chromiumSandbox: true`: the library otherwise adds a flag that turns Chrome's sandbox off; this keeps the sandbox ON;
 *       `handleSIGINT/SIGTERM/SIGHUP: false`: the library does not close the window by itself when the person presses Ctrl+C; the program's own stop handling (cli.mjs) decides, so that a step in
 *       progress (above all a message that was just sent) is finished and reported instead of being cut off.
 *     Nothing in this file weakens the browser's security.
 *   - the profile folder is the person's own, dedicated one. On macOS and Linux the library starts Chrome with a basic password store, so the protection of what is saved in that folder (the
 *     LinkedIn login) is the folder's permission (mode 700): see settings.mjs.
 *
 * What this adapter never does: it reads no cookie and no browser storage, makes no network request of its own, runs no script inside the page, takes no screenshot and reads no page source.
 * It addresses elements by the NAMES of selectors.mjs and reads their text only where that file allows it (and never with `countOnly`). The one other read is `readCards` (CR-018, FIND_CONTACTS): the name
 * text, the headline text and the `href` of the title link of the first result cards, found with the `CARDS` selectors of selectors.mjs. It refuses to open an address on an origin that is not allowed. It clicks or types into an
 * element marked `single` only when exactly one element matches.
 */
import { CARDS, ELEMENTS, ELEMENT_NAMES, READ_LIMITS, TIMING } from "./selectors.mjs";
import { allowedOrigins, PROFILE_SLUG_FORBIDDEN_RE } from "./linkedin-urls.mjs";

/** A slug as the stored profile links have it (the contract's pattern): the only kind that may be put into a selector. */
const PLAIN_SLUG_RE = /^[a-z0-9_%-]{3,100}$/;

const PACKAGE_NAME = "playwright-core";

/** The browser library is not installed (yet). The message is plain and holds nothing else. */
export class BrowserLibraryMissingError extends Error {
  constructor() {
    super("The browser library (playwright-core) is not installed yet. See the README, section 'Before the first run'.");
    this.name = "BrowserLibraryMissingError";
  }
}

/** A named element that must be unique matched zero or several times. Only the number is kept. */
export class ElementNotUniqueError extends Error {
  /** @param {number} count */
  constructor(count) {
    super(`expected exactly one matching element, found ${count}`);
    this.name = "ElementNotUniqueError";
    this.count = count;
  }
}

/** Chrome cannot be started, or something is active in it that must not be. */
export class BrowserStartError extends Error {
  constructor(message) {
    super(message);
    this.name = "BrowserStartError";
  }
}

/**
 * Loads the library. The name is held in a variable so that nothing tries to resolve the package before it is needed (and nothing breaks while it is absent).
 * @param {(name: string) => Promise<any>} [importer] replaced by a test
 */
export async function loadPlaywright(importer = (name) => import(/* @vite-ignore */ name)) {
  try {
    const mod = await importer(PACKAGE_NAME);
    const chromium = mod?.chromium ?? mod?.default?.chromium;
    if (!chromium || typeof chromium.launchPersistentContext !== "function") throw new Error("unexpected library");
    return chromium;
  } catch {
    throw new BrowserLibraryMissingError();
  }
}

/** True when the library can be loaded (used to skip the adapter's own tests until the library is installed). */
export async function isPlaywrightAvailable(importer) {
  try {
    await loadPlaywright(importer);
    return true;
  } catch {
    return false;
  }
}

const clip = (s, max = READ_LIMITS.maxTextChars) => (s.length > max ? s.slice(0, max) : s);
/**
 * The clip of a TEXT read (a message): a text longer than `max` keeps its first and its last half, never a lone half of a pair of UTF-16 units. The closing words of a long message matter as much as
 * its opening ("... please stop"), so the reader of the text (tasks/check-reply.mjs) gets both ends. Names, headlines and links keep the plain `clip`.
 */
const clipEnds = (s, max = READ_LIMITS.maxTextChars) => {
  if (s.length <= max) return s;
  const half = Math.floor(max / 2);
  let head = s.slice(0, half);
  let tail = s.slice(-half);
  if (/[\ud800-\udbff]$/.test(head)) head = head.slice(0, -1);
  if (/^[\udc00-\udfff]/.test(tail)) tail = tail.slice(1);
  return head + tail;
};
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** @implements {import("./browser-port.mjs").BrowserPort} */
class PlaywrightPort {
  constructor(context, allowOrigin) {
    this.context = context;
    this.allowOrigin = allowOrigin;
    this.page = null;
  }

  async #currentPage() {
    if (this.page === null || this.page.isClosed()) this.page = this.context.pages()[0] ?? (await this.context.newPage());
    return this.page;
  }

  /** An element marked `slug: true` carries `{slug}` in its selector: it is filled with the slug the caller names, and only a plain profile slug is accepted (so nothing but letters, digits, `_`, `%` and `-` ever reaches a selector). */
  #locator(page, name, options = {}) {
    const spec = ELEMENTS[name];
    if (!spec) throw new Error(`unknown element name: ${name}`);
    if (spec.slug === true) {
      const slug = options?.slug;
      if (typeof slug !== "string" || !PLAIN_SLUG_RE.test(slug) || PROFILE_SLUG_FORBIDDEN_RE.test(slug)) throw new Error(`the element ${name} needs a plain profile slug`);
      return page.locator(spec.css.replace("{slug}", slug));
    }
    const locator = page.locator(spec.css);
    return spec.buttonName ? locator.getByRole("button", { name: spec.buttonName }) : locator;
  }

  async open(url) {
    const target = new URL(url);
    if (!allowedOrigins(this.allowOrigin).includes(target.origin)) throw new Error("this address is not on an allowed origin");
    const page = await this.#currentPage();
    await page.goto(target.href, { waitUntil: "domcontentloaded", timeout: TIMING.navigationTimeoutMs });
    await pause(TIMING.settleMs);
  }

  async location() {
    const page = await this.#currentPage();
    const url = new URL(page.url());
    return { origin: url.origin, path: url.pathname };
  }

  /** @param {string[]} names @param {import("./browser-port.mjs").ReadOptions} [options] @returns {Promise<Record<string, import("./browser-port.mjs").ElementState>>} */
  async read(names, options = {}) {
    const page = await this.#currentPage();
    const countOnly = options?.countOnly === true;
    /** @type {Record<string, import("./browser-port.mjs").ElementState>} */
    const out = {};
    for (const name of names) {
      if (!ELEMENT_NAMES.includes(name)) throw new Error(`unknown element name: ${name}`);
      const loc = this.#locator(page, name, options);
      if (name === "profileHeadline" && !countOnly) {
        // LinkedIn can re-render the profile card while it loads. Read the visible
        // headline candidates together so an index from an old count cannot time out.
        const matches = await loc.allInnerTexts();
        const present = matches.length > 0;
        out[name] = { present, visible: present, enabled: present, count: matches.length,
          texts: matches.slice(-(ELEMENTS[name].last ?? READ_LIMITS.lastTexts)).map((value) => clipEnds(value)) };
        continue;
      }
      const count = await loc.count();
      const first = count > 0 ? loc.first() : null;
      let visible = first !== null && (await first.isVisible());
      // the security-check marker may match several elements (some hidden): the check is shown when ANY of the first few is visible
      if (!visible && name === "challengeMarker") for (let i = 1; i < Math.min(count, 10) && !visible; i += 1) visible = await loc.nth(i).isVisible();
      const enabled = visible && (await first.isEnabled());
      const texts = [];
      if (!countOnly && ELEMENTS[name].text && count > 0) {
        const from = Math.max(0, count - (ELEMENTS[name].last ?? READ_LIMITS.lastTexts));
        for (let i = from; i < count; i += 1) texts.push(clipEnds(await loc.nth(i).innerText({ timeout: TIMING.actionTimeoutMs })));
      }
      out[name] = { present: count > 0, visible, enabled, count, texts };
    }
    return out;
  }

  /** @param {number} limit @returns {Promise<import("./browser-port.mjs").RawCard[]>} */
  async readCards(limit) {
    const page = await this.#currentPage();
    const cards = page.locator(CARDS.item);
    const total = Math.min(await cards.count(), Number.isInteger(limit) && limit > 0 ? limit : 0);
    const out = [];
    for (let i = 0; i < total; i += 1) {
      const card = cards.nth(i);
      const name = card.locator(CARDS.name);
      const headline = card.locator(CARDS.headline);
      const link = card.locator(CARDS.link);
      out.push({
        name: (await name.count()) > 0 ? clip(await name.first().innerText({ timeout: TIMING.actionTimeoutMs })) : "",
        headline: (await headline.count()) > 0 ? clip(await headline.first().innerText({ timeout: TIMING.actionTimeoutMs })) : "",
        href: (await link.count()) > 0 ? clip((await link.first().getAttribute("href", { timeout: TIMING.actionTimeoutMs })) ?? "", READ_LIMITS.maxHrefChars) || null : null,
      });
    }
    return out;
  }

  /** The one element for a named `single` element: throws when there is none or more than one (the program never guesses which one). */
  async #only(page, name) {
    const loc = this.#locator(page, name);
    if (ELEMENTS[name].single) {
      const count = await loc.count();
      if (count !== 1) throw new ElementNotUniqueError(count);
      return loc.first();
    }
    return loc.first();
  }

  async click(name) {
    const page = await this.#currentPage();
    const target = await this.#only(page, name);
    await target.click({ timeout: TIMING.actionTimeoutMs });
    await pause(TIMING.settleMs);
  }

  async type(name, text) {
    const page = await this.#currentPage();
    const target = await this.#only(page, name);
    await target.fill(text, { timeout: TIMING.actionTimeoutMs });
  }

  /** Resolves when the person closes the browser, including when there is no terminal attached. */
  closed() {
    return new Promise((resolve) => this.context.once("close", resolve));
  }

  async close() {
    try {
      await this.context.close();
    } catch {
      /* already closed */
    }
  }
}

/**
 * Starts Chrome with the dedicated profile and returns the port.
 * @param {{ profileDir: string, chromePath?: string | null, allowOrigin?: string | null, headless?: boolean, loader?: () => Promise<any> }} options
 *   `loader` is replaced by a test; it must return the library's `chromium`. `headless` is for the automated tests ONLY (a window nobody sees): the real `run` and `rehearse` never pass it, so the
 *   window is always visible to the person.
 */
export async function openPlaywrightBrowser({ profileDir, chromePath = null, allowOrigin = null, headless = false, loader = loadPlaywright }) {
  const chromium = await loader();
  let context;
  try {
    context = await chromium.launchPersistentContext(profileDir, {
      headless,
      ...(chromePath ? { executablePath: chromePath } : { channel: "chrome" }),
      acceptDownloads: false,
      chromiumSandbox: true,
      handleSIGINT: false,
      handleSIGTERM: false,
      handleSIGHUP: false,
      timeout: 60_000,
    });
  } catch {
    throw new BrowserStartError("Chrome could not be started. Check that Chrome is installed (or set its location with pair --chrome-path) and that no other program is using the companion's browser window.");
  }
  // Defence in depth: the library starts the browser with extensions switched off, so nothing here should be an extension. If one is active anyway, the program does not run.
  const extensionActive =
    (typeof context.backgroundPages === "function" && context.backgroundPages().length > 0) ||
    (typeof context.serviceWorkers === "function" && context.serviceWorkers().some((w) => w.url().startsWith("chrome-extension://")));
  if (extensionActive) {
    await context.close();
    throw new BrowserStartError("A browser extension is active in the companion's browser window. The program does not run with an extension. Remove it from the companion's own profile.");
  }
  return new PlaywrightPort(context, allowOrigin);
}
