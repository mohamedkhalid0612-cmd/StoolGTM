/**
 * The HTTP client of the companion API (contract: lib/contracts/linkedin.ts, routes under /api/companion/). It talks ONLY to the API address from the program's settings, over https (plain http
 * only for a test on this same computer, and only when asked for explicitly). It is the one file of the program that makes a network request.
 *
 *  - The device token goes in the `Authorization: Bearer` header and nowhere else. It is never logged, printed or put in an error.
 *  - Redirects are never followed (a redirect to another host would carry the token there).
 *  - Errors are reduced to a kind and a fixed plain sentence. No error text from the network, the server or the browser is passed on, so no address, token, task text or name can leak through one.
 *  - Answers are checked for the shape the program relies on before it uses them. An answer longer than MAX_ANSWER_BYTES is cut off while it is read (the stream is stopped) and refused.
 */
import { isProfileUrl } from "./linkedin-urls.mjs";
import {
  ALL_DONE_CODES,
  API_VERSION,
  CARD_HEADLINE_MAX_CHARS,
  CARD_KEYS,
  CARD_NAME_MAX_CHARS,
  COMPANION_STATES,
  DEVICE_TOKEN_RE,
  FAILURE_CODES,
  MESSAGE_KEYS,
  NEEDS_PERSON_CODES,
  NO_TASK_REASONS,
  REPLY_TEXT_MAX_CHARS,
  ROUTES,
  SHA256_HEX_RE,
  TASK_KINDS,
  doneCodeFitsKind,
  doneShapeFitsKind,
  kindHasProfileLink,
  kindOfDoneCode,
} from "./protocol.mjs";

/** The kinds of trouble a call can end in. */
export const PROBLEM_KINDS = ["UNAUTHORIZED", "REFUSED", "SERVER", "NETWORK", "BAD_ANSWER"];

const PROBLEM_TEXT = {
  UNAUTHORIZED: "The dashboard does not accept this computer (the device token is unknown or was revoked).",
  REFUSED: "The dashboard refused the request.",
  SERVER: "The dashboard had a problem. It will be tried again later.",
  NETWORK: "The dashboard could not be reached.",
  BAD_ANSWER: "The dashboard sent an answer this program does not understand.",
};

export class ApiProblem extends Error {
  /** @param {string} kind one of PROBLEM_KINDS @param {number} status the HTTP status, 0 when there was none @param {number | null} [retryAfterSeconds] */
  constructor(kind, status, retryAfterSeconds = null) {
    super(PROBLEM_TEXT[kind]);
    this.name = "ApiProblem";
    this.kind = kind;
    this.status = status;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

const LOOPBACK = new Set(["127.0.0.1", "localhost", "[::1]"]);

/** The longest answer body the program reads (bytes). The real answers are a few hundred bytes. */
export const MAX_ANSWER_BYTES = 1024 * 1024;

/** Reads the answer body as JSON, but never more than MAX_ANSWER_BYTES: the stream is stopped as soon as it goes over. */
async function readJsonCapped(res) {
  const declared = Number(res.headers.get("content-length"));
  const tooBig = () => new ApiProblem("BAD_ANSWER", res.status);
  if (Number.isFinite(declared) && declared > MAX_ANSWER_BYTES) {
    await res.body?.cancel().catch(() => undefined);
    throw tooBig();
  }
  if (res.body === null || res.body === undefined) throw tooBig();
  const reader = res.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_ANSWER_BYTES) {
        await reader.cancel().catch(() => undefined);
        throw tooBig();
      }
      chunks.push(value);
    }
  } catch (error) {
    if (error instanceof ApiProblem) throw error;
    throw new ApiProblem("NETWORK", res.status);
  }
  try {
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks)));
  } catch {
    throw tooBig();
  }
}

/**
 * The API address from the person: https and nothing else. `insecureLocalhost` (the `--insecure-localhost` flag, for a test on this computer) also allows plain http, but only to 127.0.0.1,
 * localhost or [::1]. The address is kept as an origin (scheme, host, port): no path, no query, no user name.
 * @returns {{ ok: true, origin: string } | { ok: false, message: string }}
 */
export function validateApiUrl(value, { insecureLocalhost = false } = {}) {
  if (typeof value !== "string" || value.trim() === "") return { ok: false, message: "Give the dashboard address, like https://dashboard.example.com" };
  let url;
  try {
    url = new URL(value.trim());
  } catch {
    return { ok: false, message: "That is not a web address. Give the dashboard address, like https://dashboard.example.com" };
  }
  if (url.username !== "" || url.password !== "" || url.search !== "" || url.hash !== "" || (url.pathname !== "/" && url.pathname !== "")) {
    return { ok: false, message: "Give the dashboard address without a path or a user name, like https://dashboard.example.com" };
  }
  if (url.protocol === "https:") return { ok: true, origin: url.origin };
  if (url.protocol === "http:" && insecureLocalhost && LOOPBACK.has(url.hostname)) return { ok: true, origin: url.origin };
  if (url.protocol === "http:") {
    return {
      ok: false,
      message: insecureLocalhost
        ? "A plain http address is only allowed for this computer itself (127.0.0.1 or localhost). Use https for the dashboard."
        : "The dashboard address must start with https://. (For a test on this computer only, add --insecure-localhost.)",
    };
  }
  return { ok: false, message: "The dashboard address must start with https://" };
}

const isObject = (v) => typeof v === "object" && v !== null && !Array.isArray(v);

/** A text field of a result: a string that is already trimmed (the program trims before it builds a result), not empty when `min` is 1, and not longer than `max`. */
const fitsText = (v, min, max) => typeof v === "string" && v === v.trim() && v.length >= min && v.length <= max;
const hasExactly = (o, keys) => isObject(o) && Object.keys(o).sort().join(",") === keys.join(",");

/** One card of a FIND_CONTACTS result: exactly name, headline and profile_url; a name of 1 to 120 characters, a headline of at most 220, a profile link in the stored form. */
const fitsCard = (c) => hasExactly(c, CARD_KEYS) && fitsText(c.name, 1, CARD_NAME_MAX_CHARS) && fitsText(c.headline, 0, CARD_HEADLINE_MAX_CHARS) && isProfileUrl(c.profile_url);
/** One message of a CHECK_REPLY result: exactly one field, text, of 1 to 2000 characters. */
const fitsMessage = (m) => hasExactly(m, MESSAGE_KEYS) && fitsText(m.text, 1, REPLY_TEXT_MAX_CHARS);

/**
 * Checks a result body against the contract's shape before it is sent. A body that is not one of the contract's is a bug in the program, and it is never sent. For a DONE result of the two CR-018 kinds this
 * includes the payload: at most five cards with exactly the three fields and a valid profile link, at most five messages of at most 2000 characters, and the counts the code allows (FOUND has cards,
 * NEW_MESSAGES has messages, every other code has none). When the task's `kind` is given, the code must belong to that kind. The error says nothing about the content (it may be personal data).
 * @param {unknown} body @param {string} [kind]
 */
export function assertResultBody(body, kind) {
  const keys = isObject(body) ? Object.keys(body).sort().join(",") : "";
  const doneKeys = ["code", "outcome"];
  const isDone = isObject(body) && body.outcome === "DONE" && ALL_DONE_CODES.includes(body.code);
  let doneOk = false;
  if (isDone) {
    const hasHash = "text_hash" in body;
    const hasCards = "candidates" in body;
    const hasMessages = "messages" in body;
    const expected = [...doneKeys, ...(hasHash ? ["text_hash"] : []), ...(hasCards ? ["candidates"] : []), ...(hasMessages ? ["messages"] : [])].sort().join(",");
    doneOk =
      keys === expected &&
      (!hasHash || (typeof body.text_hash === "string" && SHA256_HEX_RE.test(body.text_hash))) &&
      (!hasCards || (body.code === "FOUND" && Array.isArray(body.candidates) && body.candidates.every(fitsCard))) &&
      (!hasMessages || (body.code === "NEW_MESSAGES" && Array.isArray(body.messages) && body.messages.every(fitsMessage))) &&
      doneShapeFitsKind(kindOfDoneCode(body.code), body) &&
      (kind === undefined || doneCodeFitsKind(kind, body.code));
  }
  const ok =
    (isObject(body) && body.outcome === "REHEARSED" && keys === "outcome") ||
    (isObject(body) && body.outcome === "NEEDS_PERSON" && keys === "code,outcome" && NEEDS_PERSON_CODES.includes(body.code)) ||
    (isObject(body) && body.outcome === "FAILED" && keys === "code,outcome" && FAILURE_CODES.includes(body.code)) ||
    doneOk;
  if (!ok) throw new TypeError("not a result body of the companion contract");
  return body;
}

function checkHeartbeat(json) {
  if (!isObject(json) || typeof json.server_time !== "string" || Number.isNaN(Date.parse(json.server_time)) || !COMPANION_STATES.includes(json.state) || json.api_version !== API_VERSION) {
    throw new ApiProblem("BAD_ANSWER", 200);
  }
  if (!Number.isInteger(json.min_poll_seconds) || json.min_poll_seconds < 1) throw new ApiProblem("BAD_ANSWER", 200);
  return { server_time: json.server_time, state: json.state, min_poll_seconds: json.min_poll_seconds };
}

function checkClaim(json) {
  if (!isObject(json) || !Number.isInteger(json.retry_after_seconds) || json.retry_after_seconds < 1) throw new ApiProblem("BAD_ANSWER", 200);
  const retry = json.retry_after_seconds;
  if (json.task === null) {
    if (typeof json.reason !== "string" || !NO_TASK_REASONS.includes(json.reason)) throw new ApiProblem("BAD_ANSWER", 200);
    return { task: null, reason: json.reason, retry_after_seconds: retry };
  }
  const t = json.task;
  if (json.reason !== null || !isObject(t) || !TASK_KINDS.includes(t.kind) || typeof t.task_id !== "string" || t.task_id === "") throw new ApiProblem("BAD_ANSWER", 200);
  // Every kind but FIND_CONTACTS (a search is about a company) carries the profile link of one person.
  if (kindHasProfileLink(t.kind) && typeof t.profile_url !== "string") throw new ApiProblem("BAD_ANSWER", 200);
  if (typeof t.lease_expires_at !== "string" || Number.isNaN(Date.parse(t.lease_expires_at))) throw new ApiProblem("BAD_ANSWER", 200);
  // The fields that belong to a kind are handed to the step as they came. The step (or, for a message, the MESSAGE step itself, before anything else) checks them and answers a bad claim with a
  // result (FAILED / UNEXPECTED_ERROR, nothing opened), so that a task is never left to run out its lease. Fields the program does not know are dropped here.
  const task = { task_id: t.task_id, kind: t.kind, lease_expires_at: t.lease_expires_at };
  if (kindHasProfileLink(t.kind)) task.profile_url = t.profile_url;
  if (t.profile_check !== undefined) task.profile_check = t.profile_check;
  if (t.kind === "MESSAGE") {
    task.text = t.text;
    task.text_hash = t.text_hash;
  }
  if (t.kind === "FIND_CONTACTS") {
    task.company_name = t.company_name;
    task.title_keywords = t.title_keywords;
    task.max_results = t.max_results;
  }
  if (t.kind === "CHECK_REPLY") task.max_messages = t.max_messages;
  return { task, reason: null, retry_after_seconds: retry };
}

export class CompanionApi {
  /**
   * @param {{ baseUrl: string, token?: string | null, fetchImpl?: typeof fetch, timeoutMs?: number }} options
   *   `baseUrl` must already have passed validateApiUrl (it is an origin).
   */
  constructor({ baseUrl, token = null, fetchImpl = globalThis.fetch, timeoutMs = 30_000 }) {
    if (token !== null && !DEVICE_TOKEN_RE.test(token)) throw new TypeError("not a device token");
    this.baseUrl = baseUrl;
    this.token = token;
    this.fetchImpl = fetchImpl;
    this.timeoutMs = timeoutMs;
  }

  /** One call. Returns the parsed JSON answer of a 2xx; throws an ApiProblem otherwise. */
  async #call(method, path, body) {
    const headers = { accept: "application/json", "user-agent": "stoolgtm-companion/0.1" };
    if (this.token !== null) headers.authorization = `Bearer ${this.token}`;
    if (body !== undefined) headers["content-type"] = "application/json";
    const send = this.fetchImpl;
    let res;
    try {
      res = await send(new URL(path, this.baseUrl), { method, headers, body: body === undefined ? undefined : JSON.stringify(body), redirect: "error", signal: AbortSignal.timeout(this.timeoutMs) });
    } catch {
      throw new ApiProblem("NETWORK", 0);
    }
    if (res.status === 401) throw new ApiProblem("UNAUTHORIZED", 401);
    if (res.status >= 500) throw new ApiProblem("SERVER", res.status);
    if (res.status >= 400) {
      const retryHeader = Number(res.headers.get("retry-after"));
      throw new ApiProblem("REFUSED", res.status, Number.isInteger(retryHeader) && retryHeader > 0 ? retryHeader : null);
    }
    return readJsonCapped(res);
  }

  /** Exchanges the one-time pairing code for the device token (the only call that needs no token). */
  async pair(code, label) {
    const json = await this.#call("POST", ROUTES.pair, { code, label });
    if (!isObject(json) || typeof json.device_id !== "string" || json.device_id === "" || typeof json.token !== "string" || !DEVICE_TOKEN_RE.test(json.token) || json.api_version !== API_VERSION) {
      throw new ApiProblem("BAD_ANSWER", 200);
    }
    return { device_id: json.device_id, token: json.token };
  }

  /** The server's time (used to correct the clock for the lease), the state of sending, and the pace. */
  async heartbeat() {
    return checkHeartbeat(await this.#call("POST", ROUTES.heartbeat));
  }

  /** Asks for the next task. A real claim sends no body; a rehearsal sends `{ rehearse: true }`. */
  async claim({ rehearse = false, contactVerification = false } = {}) {
    const body = { ...(rehearse ? { rehearse: true } : {}), ...(contactVerification ? { contact_verification: true } : {}) };
    return checkClaim(await this.#call("POST", ROUTES.claim, Object.keys(body).length ? body : undefined));
  }

  /** Reports what happened to the task the device holds. A repeat of the same result is accepted again by the server. `kind` (optional) is the task's kind: the DONE code must belong to it. */
  async result(taskId, body, kind) {
    assertResultBody(body, kind);
    const json = await this.#call("POST", ROUTES.result(taskId), body);
    if (!isObject(json) || json.accepted !== true) throw new ApiProblem("BAD_ANSWER", 200);
    return { accepted: true };
  }
}
