/**
 * The words the companion and the server agree on. A copy of the constants of the API contract (lib/contracts/linkedin.ts); the companion is a plain Node program that cannot import that
 * TypeScript file, so a test (companion/test/protocol.test.ts) compares every value here with the contract and fails when they drift apart.
 *
 * Nothing here is a secret and nothing here names a person.
 */

export const API_VERSION = 1;

/**
 * The five kinds of task. FIND_CONTACTS and CHECK_REPLY are the two of CR-018 (phases F2 and F3): FIND_CONTACTS searches the people of one company and returns result cards; CHECK_REPLY reads the
 * messages the contact wrote. They are the ONLY two tasks whose result carries text read from a page, and that text is personal data (see "Privacy" in the README).
 */
export const TASK_KINDS = ["CONNECT", "CHECK_CONNECTION", "MESSAGE", "FIND_CONTACTS", "CHECK_REPLY"];

/** Every kind but FIND_CONTACTS is about one person and carries that person's profile link. FIND_CONTACTS is about a company and carries no link. */
export const kindHasProfileLink = (kind) => kind !== "FIND_CONTACTS";

/** Why the server handed out no task (in the order the server checks them). */
export const NO_TASK_REASONS = ["DISABLED", "KILL_SWITCH", "PAUSED", "OUTSIDE_WINDOW", "DEVICE_BUSY", "DAILY_LIMIT", "HOURLY_LIMIT", "MIN_GAP", "NOTHING_QUEUED"];

/** What the heartbeat says about the organization's sending. */
export const COMPANION_STATES = ["ACTIVE", "DISABLED", "PAUSED", "KILLED"];

export const CONNECT_RESULT_CODES = ["REQUESTED", "ALREADY_PENDING", "ALREADY_CONNECTED"];
export const CHECK_RESULT_CODES = ["ACCEPTED", "STILL_PENDING", "NOT_CONNECTED", "UNKNOWN"];
export const MESSAGE_RESULT_CODES = ["DELIVERED"];
/** FIND_CONTACTS: FOUND carries 1 to 5 cards; NONE_FOUND means the page was fine and no card could be used. */
export const FIND_RESULT_CODES = ["FOUND", "NONE_FOUND"];
/** CHECK_REPLY: NEW_MESSAGES carries 1 to 5 texts; NO_NEW_MESSAGES means the conversation exists and the contact wrote nothing; NO_THREAD means there is no conversation with this person. */
export const REPLY_RESULT_CODES = ["NEW_MESSAGES", "NO_NEW_MESSAGES", "NO_THREAD"];

/** The DONE codes that belong to each kind of task. */
export const DONE_CODES_BY_KIND = {
  CONNECT: CONNECT_RESULT_CODES,
  CHECK_CONNECTION: CHECK_RESULT_CODES,
  MESSAGE: MESSAGE_RESULT_CODES,
  FIND_CONTACTS: FIND_RESULT_CODES,
  CHECK_REPLY: REPLY_RESULT_CODES,
};
/** Every DONE code of every kind. */
export const ALL_DONE_CODES = Object.values(DONE_CODES_BY_KIND).flat();
/** The kind a DONE code belongs to (the codes of the five kinds are all different), or null. */
export const kindOfDoneCode = (code) => TASK_KINDS.find((k) => DONE_CODES_BY_KIND[k].includes(code)) ?? null;

/** The companion stopped and a person must act on LinkedIn. */
export const NEEDS_PERSON_CODES = [
  "LOGIN_NEEDED",
  "CHALLENGE_SHOWN",
  "RESTRICTION_NOTICE",
  "RATE_LIMIT_MESSAGE",
  "PAGE_NOT_AS_EXPECTED",
  "MESSAGE_BOX_NOT_FOUND",
  "CONTACT_NOT_FOUND",
  "DELIVERY_UNKNOWN",
];

/** "Certainly nothing happened on LinkedIn" (for a message: stopped before Send; LEASE_LOST is the one code the server keeps as a plain failure for a message). */
export const FAILURE_CODES = ["TIMEOUT", "UNEXPECTED_ERROR", "LEASE_LOST", "CONTACT_NOT_QUALIFIED"];

/** A lease lasts this long (seconds). Sending a heartbeat does NOT extend it: the companion stops before Send when too little is left. */
export const LEASE_SECONDS = 300;
/** The longest text the companion is asked to send (characters). */
export const MESSAGE_MAX_CHARS = 2000;
/** The companion asks for work no more often than this (seconds). */
export const POLL_MIN_SECONDS = 30;

export const PAIRING_CODE_RE = /^[A-HJ-NP-Z2-9]{8}$/;
export const DEVICE_TOKEN_RE = /^stc_[0-9a-f]{64}$/;
export const SHA256_HEX_RE = /^[0-9a-f]{64}$/;
export const DEVICE_LABEL_MAX = 60;

/** The routes of the companion API: the only paths the program ever calls, all on the API host from its settings. */
export const ROUTES = {
  pair: "/api/companion/pair",
  heartbeat: "/api/companion/heartbeat",
  claim: "/api/companion/claim",
  result: (taskId) => `/api/companion/tasks/${encodeURIComponent(taskId)}/result`,
};

// ---------------------------------------------------------------------------------------------------------------------
// CR-018 phases F2 and F3: the two task kinds that read text from a page. Copies of the contract's numbers (protocol.test.ts compares them).
// ---------------------------------------------------------------------------------------------------------------------

/** FIND_CONTACTS: the most cards one search returns, the most job-title phrases it is given, and the length of a phrase and of the company name (characters). */
export const FIND_MAX_CANDIDATES = 5;
export const FIND_MAX_TITLES = 6;
export const FIND_TITLE_MIN_CHARS = 2;
export const FIND_TITLE_MAX_CHARS = 60;
export const FIND_COMPANY_MAX_CHARS = 200;
/** One card: the longest name and the longest headline that are returned (characters; a longer text is cut). */
export const CARD_NAME_MAX_CHARS = 120;
export const CARD_HEADLINE_MAX_CHARS = 220;
/** CHECK_REPLY: the most messages one read returns, and the longest text of one (characters; a longer text is cut). */
export const REPLY_MAX_MESSAGES = 5;
export const REPLY_TEXT_MAX_CHARS = 2000;

/** The keys of one card and of one message in a result: exactly these, nothing else (the server refuses any other key). */
export const CARD_KEYS = ["headline", "name", "profile_url"];
export const MESSAGE_KEYS = ["text"];

const isText = (v, min, max) => typeof v === "string" && v.trim().length >= min && v.trim().length <= max;

/**
 * True when a claimed task has the shape its kind needs. It is checked BEFORE anything is opened: a task that does not fit is answered FAILED / UNEXPECTED_ERROR and no page is touched (the same
 * rule as a message whose text does not match its hash). CONNECT, CHECK_CONNECTION and MESSAGE are checked by the steps themselves (the profile link, the text and its hash), so they always pass here.
 * The profile link of CHECK_REPLY is checked like the link of every other kind: by the loop and by `openProfile`.
 * @param {{ kind?: unknown, company_name?: unknown, title_keywords?: unknown, max_results?: unknown, max_messages?: unknown } | undefined} task
 */
export function claimShapeFits(task) {
  const check = task?.profile_check;
  if (check !== undefined && (!["CONNECT", "MESSAGE"].includes(task.kind) || !check ||
      !isText(check.company_name, 1, FIND_COMPANY_MAX_CHARS) || !Array.isArray(check.title_keywords) ||
      check.title_keywords.length < 1 || check.title_keywords.length > FIND_MAX_TITLES ||
      !check.title_keywords.every((title) => isText(title, FIND_TITLE_MIN_CHARS, FIND_TITLE_MAX_CHARS)))) return false;
  if (task?.kind === "FIND_CONTACTS") {
    const titles = task.title_keywords;
    return (
      isText(task.company_name, 1, FIND_COMPANY_MAX_CHARS) &&
      Array.isArray(titles) &&
      titles.length >= 1 &&
      titles.length <= FIND_MAX_TITLES &&
      titles.every((t) => isText(t, FIND_TITLE_MIN_CHARS, FIND_TITLE_MAX_CHARS)) &&
      task.max_results === FIND_MAX_CANDIDATES
    );
  }
  if (task?.kind === "CHECK_REPLY") return task.max_messages === REPLY_MAX_MESSAGES;
  return true;
}

/** True when a DONE code belongs to the task's kind. */
export const doneCodeFitsKind = (kind, code) => Array.isArray(DONE_CODES_BY_KIND[kind]) && DONE_CODES_BY_KIND[kind].includes(code);

/**
 * True when a DONE result carries exactly what its kind and code allow: FIND_CONTACTS FOUND has 1 to 5 `candidates` and no `messages`, any other FIND code has none; CHECK_REPLY NEW_MESSAGES has
 * 1 to 5 `messages` and no `candidates`, any other CHECK_REPLY code has none; every other kind carries neither. A copy of the contract's `doneShapeFitsKind`.
 */
export function doneShapeFitsKind(kind, r) {
  const c = r.candidates?.length ?? 0;
  const m = r.messages?.length ?? 0;
  if (kind === "FIND_CONTACTS") return m === 0 && (r.code === "FOUND" ? c >= 1 && c <= FIND_MAX_CANDIDATES : c === 0);
  if (kind === "CHECK_REPLY") return c === 0 && (r.code === "NEW_MESSAGES" ? m >= 1 && m <= REPLY_MAX_MESSAGES : m === 0);
  return c === 0 && m === 0;
}

/**
 * Makes text read from a page fit for a result: control characters, zero-width and direction-changing characters are removed, white space is collapsed, the text is trimmed and cut at `max`
 * characters (never in the middle of a character). With `keepLines` the line breaks of a message stay (at most one empty line in a row). Pure. The text is DATA: nothing here interprets it.
 * @param {unknown} value @param {number} max @param {{ keepLines?: boolean }} [options]
 */
export function cleanText(value, max, { keepLines = false } = {}) {
  if (typeof value !== "string") return "";
  let s = value.replace(/\r\n?|\u2028|\u2029/g, "\n").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u2064\u2066-\u2069\ufeff]/g, "");
  s = keepLines ? s.replace(/[^\S\n]+/g, " ").replace(/ ?\n ?/g, "\n").replace(/\n{3,}/g, "\n\n") : s.replace(/\s+/g, " ");
  s = s.trim();
  let out = "";
  for (const ch of s) {
    if (out.length + ch.length > max) break;
    out += ch;
  }
  return out.trim();
}
