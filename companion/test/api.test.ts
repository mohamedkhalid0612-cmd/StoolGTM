/**
 * The protocol client against an in-memory HTTP server that speaks the contract (support/fake-api.ts, which checks every request and every answer with the contract's zod schemas).
 */
import { createServer } from "node:http";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ApiProblem, CompanionApi, MAX_ANSWER_BYTES, assertResultBody, validateApiUrl } from "../src/api.mjs";
import { claimedFind, claimedMessage, claimedReply, claimedTask, startFakeApi, type FakeApi } from "./support/fake-api";
import { FIND_COMPANY, FIND_TITLES, PROFILE, TEXT, sha256 } from "./support/kit";
import { LINKEDIN_ORIGIN, fakeProfileUrl } from "./mock-linkedin/fixtures.mjs";

let api: FakeApi;
beforeEach(async () => {
  api = await startFakeApi();
});
afterEach(async () => {
  await api.close();
});

const client = (o: { token?: string | null; fetchImpl?: typeof fetch; timeoutMs?: number } = {}) =>
  new CompanionApi({ baseUrl: api.origin, token: o.token === undefined ? api.token : o.token, fetchImpl: o.fetchImpl, timeoutMs: o.timeoutMs });
const problemOf = async (p: Promise<unknown>): Promise<ApiProblem> => {
  try {
    await p;
  } catch (e) {
    expect(e).toBeInstanceOf(ApiProblem);
    return e as ApiProblem;
  }
  throw new Error("an ApiProblem was expected");
};

describe("validateApiUrl", () => {
  it("accepts https and keeps the origin", () => {
    expect(validateApiUrl("https://dashboard.example.com")).toEqual({ ok: true, origin: "https://dashboard.example.com" });
    expect(validateApiUrl("https://dashboard.example.com/")).toEqual({ ok: true, origin: "https://dashboard.example.com" });
    expect(validateApiUrl("  https://dashboard.example.com:8443  ")).toEqual({ ok: true, origin: "https://dashboard.example.com:8443" });
  });

  it.each([
    ["http://dashboard.example.com", false],
    ["http://dashboard.example.com", true],
    ["http://192.168.0.5:3000", true],
    ["http://127.0.0.1.example.com:3000", true],
    ["ftp://dashboard.example.com", true],
    ["https://user:pw@dashboard.example.com", false],
    ["https://dashboard.example.com/app", false],
    ["https://dashboard.example.com/?x=1", false],
    ["https://dashboard.example.com/#x", false],
    ["dashboard.example.com", false],
    ["", false],
    ["   ", false],
  ])("refuses %s (insecure-localhost: %s)", (value, insecureLocalhost) => {
    expect(validateApiUrl(value, { insecureLocalhost }).ok).toBe(false);
  });

  it("allows plain http only to this computer and only with the explicit flag", () => {
    expect(validateApiUrl("http://127.0.0.1:3000").ok).toBe(false);
    expect(validateApiUrl("http://localhost:3000").ok).toBe(false);
    for (const url of ["http://127.0.0.1:3000", "http://localhost:3000", "http://[::1]:3000"]) {
      const r = validateApiUrl(url, { insecureLocalhost: true });
      expect(r.ok, url).toBe(true);
    }
  });

  it("gives a plain message, never the address it was given", () => {
    const r = validateApiUrl("https://user:secret-pw@dashboard.example.com");
    expect(r.ok).toBe(false);
    expect(JSON.stringify(r)).not.toContain("secret-pw");
  });
});

describe("pair", () => {
  it("exchanges the one-time code for the device token, with no Authorization header", async () => {
    api.codes.add("ABCD2345");
    const paired = await client({ token: null }).pair("ABCD2345", "Test laptop");
    expect(paired).toEqual({ device_id: api.deviceId, token: api.token });
    expect(api.received).toHaveLength(1);
    expect(api.received[0]).toMatchObject({ route: "pair", hadAuthorizationHeader: false, body: { code: "ABCD2345", label: "Test laptop" } });
  });

  it("a code that is wrong, used or expired is REFUSED (400) and nothing else is learned", async () => {
    api.codes.add("ABCD2345");
    await client({ token: null }).pair("ABCD2345", "x");
    const p = await problemOf(client({ token: null }).pair("ABCD2345", "x"));
    expect(p.kind).toBe("REFUSED");
    expect(p.status).toBe(400);
  });

  it("refuses an answer whose token is not a device token", async () => {
    api.codes.add("ABCD2345");
    const bad = (async () => new Response(JSON.stringify({ device_id: "d", token: "not-a-token", api_version: 1 }), { status: 200 })) as unknown as typeof fetch;
    expect((await problemOf(client({ token: null, fetchImpl: bad }).pair("ABCD2345", "x"))).kind).toBe("BAD_ANSWER");
  });
});

describe("heartbeat", () => {
  it("carries the device token and returns the state, the server's time and the pace", async () => {
    api.state = "PAUSED";
    const hb = await client().heartbeat();
    expect(hb.state).toBe("PAUSED");
    expect(hb.min_poll_seconds).toBe(30);
    expect(Math.abs(Date.parse(hb.server_time) - Date.now())).toBeLessThan(5_000);
    expect(api.received[0]).toMatchObject({ route: "heartbeat", authorized: true });
  });

  it("a revoked or unknown token is UNAUTHORIZED (401)", async () => {
    api.revoked = true;
    expect((await problemOf(client().heartbeat())).kind).toBe("UNAUTHORIZED");
    api.revoked = false;
    const other = `stc_${"0".repeat(64)}`;
    expect((await problemOf(client({ token: other }).heartbeat())).kind).toBe("UNAUTHORIZED");
  });

  it("a call with no token at all is UNAUTHORIZED too", async () => {
    expect((await problemOf(client({ token: null }).heartbeat())).kind).toBe("UNAUTHORIZED");
  });
});

describe("claim", () => {
  it("a real claim sends no body; a rehearsal sends { rehearse: true }", async () => {
    await client().claim();
    await client().claim({ rehearse: true });
    expect(api.received.map((r) => r.body)).toEqual([undefined, { rehearse: true }]);
    expect(api.received.every((r) => r.authorized)).toBe(true);
  });

  it.each(["CONNECT", "CHECK_CONNECTION"] as const)("returns a %s task", async (kind) => {
    api.claims.push({ task: claimedTask(kind, { id: "t-1", url: PROFILE }) });
    const r = await client().claim();
    expect(r.task).toMatchObject({ task_id: "t-1", kind, profile_url: PROFILE });
    expect(r.task).not.toHaveProperty("text");
    expect(r.reason).toBeNull();
  });

  it("returns a MESSAGE task with its text and hash", async () => {
    api.claims.push({ task: claimedMessage({ id: "t-2", url: PROFILE, text: TEXT, hash: sha256(TEXT) }) });
    const r = await client().claim();
    expect(r.task).toMatchObject({ kind: "MESSAGE", text: TEXT, text_hash: sha256(TEXT) });
  });

  it("returns the reason and the wait when there is no task", async () => {
    api.claims.push({ reason: "OUTSIDE_WINDOW", retry: 600 });
    expect(await client().claim()).toEqual({ task: null, reason: "OUTSIDE_WINDOW", retry_after_seconds: 600 });
  });

  it.each([
    ["a task and a reason together", { task: { task_id: "t", kind: "CONNECT", profile_url: PROFILE, lease_expires_at: new Date().toISOString() }, reason: "PAUSED", retry_after_seconds: 30 }],
    ["neither a task nor a reason", { task: null, reason: null, retry_after_seconds: 30 }],
    ["an unknown reason", { task: null, reason: "SOMETHING_NEW", retry_after_seconds: 30 }],
    ["an unknown kind", { task: { task_id: "t", kind: "WITHDRAW", profile_url: PROFILE, lease_expires_at: new Date().toISOString() }, reason: null, retry_after_seconds: 30 }],
    ["a task without a lease", { task: { task_id: "t", kind: "CONNECT", profile_url: PROFILE }, reason: null, retry_after_seconds: 30 }],
    ["a wait of zero", { task: null, reason: "PAUSED", retry_after_seconds: 0 }],
    ["a wait that is not a number", { task: null, reason: "PAUSED", retry_after_seconds: "soon" }],
    ["not an object", "hello"],
  ])("refuses an answer with %s (BAD_ANSWER)", async (_label, raw) => {
    api.claims.push({ raw });
    expect((await problemOf(client().claim())).kind).toBe("BAD_ANSWER");
  });

  it("hands a message whose text or hash is missing to the step, which refuses it (the client does not decide)", async () => {
    api.claims.push({ raw: { task: { task_id: "t", kind: "MESSAGE", profile_url: PROFILE, lease_expires_at: new Date().toISOString() }, reason: null, retry_after_seconds: 30 } });
    const r = await client().claim();
    expect(r.task?.kind).toBe("MESSAGE");
  });

  it("maps statuses: 401 UNAUTHORIZED, 409 and 429 REFUSED (with the pace the server names), 500 SERVER", async () => {
    api.claims.push({ status: 401 }, { status: 409 }, { status: 500 });
    expect((await problemOf(client().claim())).kind).toBe("UNAUTHORIZED");
    const conflict = await problemOf(client().claim());
    expect([conflict.kind, conflict.status]).toEqual(["REFUSED", 409]);
    expect((await problemOf(client().claim())).kind).toBe("SERVER");
    const limited = (async () => new Response("{}", { status: 429, headers: { "retry-after": "120" } })) as unknown as typeof fetch;
    const p = await problemOf(client({ fetchImpl: limited }).claim());
    expect([p.kind, p.retryAfterSeconds]).toEqual(["REFUSED", 120]);
  });

  it("a connection that cannot be made is NETWORK", async () => {
    const dead = new CompanionApi({ baseUrl: "http://127.0.0.1:1", token: api.token, timeoutMs: 2_000 });
    expect((await problemOf(dead.claim())).kind).toBe("NETWORK");
  });

  it("a request that takes too long is NETWORK", async () => {
    const hang = ((_url: unknown, init: RequestInit) =>
      new Promise((_resolve, reject) => {
        init.signal?.addEventListener("abort", () => reject(new Error("aborted")));
      })) as unknown as typeof fetch;
    expect((await problemOf(client({ fetchImpl: hang, timeoutMs: 30 }).claim())).kind).toBe("NETWORK");
  });

  it("an answer that is not JSON is BAD_ANSWER", async () => {
    const notJson = (async () => new Response("<html>", { status: 200 })) as unknown as typeof fetch;
    expect((await problemOf(client({ fetchImpl: notJson }).claim())).kind).toBe("BAD_ANSWER");
  });

  it("an answer that is not valid UTF-8 is BAD_ANSWER", async () => {
    const broken = (async () => new Response(new Uint8Array([0x7b, 0x22, 0xff, 0xfe, 0x22, 0x7d]), { status: 200 })) as unknown as typeof fetch;
    expect((await problemOf(client({ fetchImpl: broken }).claim())).kind).toBe("BAD_ANSWER");
  });
});

describe("the size of an answer", () => {
  it("an answer longer than the cap is refused and the stream is STOPPED, not read to its end", async () => {
    let pulled = 0;
    let cancelled = false;
    const chunk = new Uint8Array(1024).fill(0x20);
    const endless = (async () =>
      new Response(
        new ReadableStream<Uint8Array>({
          pull(controller) {
            pulled += 1;
            controller.enqueue(chunk);
          },
          cancel() {
            cancelled = true;
          },
        }),
        { status: 200 },
      )) as unknown as typeof fetch;
    expect((await problemOf(client({ fetchImpl: endless }).claim())).kind).toBe("BAD_ANSWER");
    expect(cancelled).toBe(true);
    expect(pulled * 1024).toBeLessThan(MAX_ANSWER_BYTES + 64 * 1024);
  });

  it("a declared length over the cap is refused without reading the body (the stream is cancelled at once)", async () => {
    let cancelled = false;
    const declared = (async () =>
      new Response(
        new ReadableStream<Uint8Array>({
          cancel() {
            cancelled = true;
          },
        }),
        { status: 200, headers: { "content-length": String(MAX_ANSWER_BYTES + 1) } },
      )) as unknown as typeof fetch;
    expect((await problemOf(client({ fetchImpl: declared }).claim())).kind).toBe("BAD_ANSWER");
    expect(cancelled).toBe(true);
  });

  it("the cap is one mebibyte, and a normal answer is far below it", async () => {
    expect(MAX_ANSWER_BYTES).toBe(1024 * 1024);
    expect((await client().heartbeat()).state).toBe("ACTIVE");
  });

  it("an answer that is cut off in the middle of the body is NETWORK", async () => {
    const cut = (async () =>
      new Response(
        new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(new TextEncoder().encode('{"a":'));
            controller.error(new Error("connection reset"));
          },
        }),
        { status: 200 },
      )) as unknown as typeof fetch;
    expect((await problemOf(client({ fetchImpl: cut }).claim())).kind).toBe("NETWORK");
  });
});

describe("result", () => {
  const BODIES = [
    { outcome: "DONE", code: "REQUESTED" },
    { outcome: "DONE", code: "ALREADY_PENDING" },
    { outcome: "DONE", code: "ALREADY_CONNECTED" },
    { outcome: "DONE", code: "ACCEPTED" },
    { outcome: "DONE", code: "STILL_PENDING" },
    { outcome: "DONE", code: "NOT_CONNECTED" },
    { outcome: "DONE", code: "UNKNOWN" },
    { outcome: "DONE", code: "DELIVERED", text_hash: sha256(TEXT) },
    { outcome: "REHEARSED" },
    { outcome: "NEEDS_PERSON", code: "LOGIN_NEEDED" },
    { outcome: "NEEDS_PERSON", code: "DELIVERY_UNKNOWN" },
    { outcome: "FAILED", code: "TIMEOUT" },
    { outcome: "FAILED", code: "UNEXPECTED_ERROR" },
    { outcome: "FAILED", code: "LEASE_LOST" },
  ];
  it.each(BODIES.map((b) => [JSON.stringify(b), b]))("sends %s and the contract accepts it", async (_l, body) => {
    expect(await client().result("t-1", body)).toEqual({ accepted: true });
    expect(api.results).toEqual([{ taskId: "t-1", body }]);
    expect(api.received[0]).toMatchObject({ route: "result", authorized: true, taskId: "t-1" });
  });

  it.each([
    ["an unknown outcome", { outcome: "SENT", code: "X" }],
    ["an unknown code", { outcome: "NEEDS_PERSON", code: "SOMETHING" }],
    ["a code of another outcome", { outcome: "FAILED", code: "LOGIN_NEEDED" }],
    ["free text", { outcome: "NEEDS_PERSON", code: "LOGIN_NEEDED", note: "the page said hello" }],
    ["a hash that is not a hash", { outcome: "DONE", code: "DELIVERED", text_hash: "abc" }],
    ["a code on a rehearsal", { outcome: "REHEARSED", code: "X" }],
    ["nothing", undefined],
    ["a string", "DONE"],
  ])("never sends a body with %s (it is a bug in the program)", async (_label, body) => {
    expect(() => assertResultBody(body)).toThrow(TypeError);
    await expect(client().result("t-1", body)).rejects.toThrow(TypeError);
    expect(api.received).toHaveLength(0);
  });

  it("a result the server refuses (409) is REFUSED; a lost connection is NETWORK; a server error is SERVER", async () => {
    api.resultFailures.push(409, 0, 503);
    const a = await problemOf(client().result("t-1", { outcome: "REHEARSED" }));
    expect([a.kind, a.status]).toEqual(["REFUSED", 409]);
    expect((await problemOf(client().result("t-1", { outcome: "REHEARSED" }))).kind).toBe("NETWORK");
    expect((await problemOf(client().result("t-1", { outcome: "REHEARSED" }))).kind).toBe("SERVER");
  });

  it("a task id is put in the path safely", async () => {
    await client().result("a/b c", { outcome: "REHEARSED" });
    expect(api.received[0].taskId).toBe("a/b c");
  });
});

describe("where the client may go", () => {
  it("every request goes to the API address from the settings, is a POST, and is a path under /api/companion/", async () => {
    const seen: { url: string; method?: string; headers: unknown }[] = [];
    const spy = (async (url: URL, init: RequestInit) => {
      seen.push({ url: String(url), method: init.method, headers: init.headers });
      return fetch(url, init);
    }) as unknown as typeof fetch;
    api.codes.add("ABCD2345");
    const c = client({ fetchImpl: spy });
    await c.heartbeat();
    await c.claim();
    await c.claim({ rehearse: true });
    await c.result("t-1", { outcome: "REHEARSED" });
    await client({ token: null, fetchImpl: spy }).pair("ABCD2345", "x");
    expect(seen).toHaveLength(5);
    for (const s of seen) {
      expect(new URL(s.url).origin).toBe(api.origin);
      expect(new URL(s.url).pathname).toMatch(/^\/api\/companion\//);
      expect(s.method).toBe("POST");
    }
  });

  it("does not follow a redirect (a token must never follow it to another host)", async () => {
    let hits = 0;
    const elsewhere = createServer((_req, res) => {
      hits += 1;
      res.end("{}");
    });
    await new Promise<void>((r) => elsewhere.listen(0, "127.0.0.1", r));
    const address = elsewhere.address();
    const target = `http://127.0.0.1:${typeof address === "object" && address ? address.port : 0}/stolen`;
    api.claims.push({ redirect: target });
    const p = await problemOf(client().claim());
    expect(p.kind).toBe("NETWORK");
    expect(hits).toBe(0);
    await new Promise<void>((r) => {
      elsewhere.close(() => r());
      elsewhere.closeAllConnections();
    });
  });

  it("refuses a token that is not a device token", () => {
    expect(() => new CompanionApi({ baseUrl: api.origin, token: "hello" })).toThrow(TypeError);
  });

  it("the token never appears in a problem, whatever happens", async () => {
    const problems: ApiProblem[] = [];
    api.revoked = true;
    problems.push(await problemOf(client().heartbeat()));
    api.revoked = false;
    api.claims.push({ status: 500 }, { raw: "x" }, { status: 409 });
    for (let i = 0; i < 3; i += 1) problems.push(await problemOf(client().claim()));
    problems.push(await problemOf(new CompanionApi({ baseUrl: "http://127.0.0.1:1", token: api.token, timeoutMs: 1_000 }).claim()));
    for (const p of problems) {
      expect(p.message).not.toContain(api.token);
      expect(JSON.stringify(p)).not.toContain(api.token);
      expect(String(p.stack)).not.toContain(api.token);
      expect(p.message).not.toMatch(/https?:\/\//);
    }
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// CR-018 phases F2 and F3: the two new kinds
// ---------------------------------------------------------------------------------------------------------------------

describe("claim of the two new kinds", () => {
  it("a FIND_CONTACTS task has no profile link and carries the company, the phrases and the number of results as the server sent them", async () => {
    api.claims.push({ task: claimedFind({ id: "t-find", company: FIND_COMPANY, titles: FIND_TITLES }) });
    const r = await client().claim();
    expect(r.task).toEqual({
      task_id: "t-find",
      kind: "FIND_CONTACTS",
      lease_expires_at: (r.task as { lease_expires_at: string }).lease_expires_at,
      company_name: FIND_COMPANY,
      title_keywords: FIND_TITLES,
      max_results: 5,
    });
    expect(r.task).not.toHaveProperty("profile_url");
    expect(r.task).not.toHaveProperty("text");
    expect(r.reason).toBeNull();
  });

  it("a CHECK_REPLY task carries the profile link and the number of messages", async () => {
    api.claims.push({ task: claimedReply({ id: "t-reply", url: PROFILE }) });
    const r = await client().claim();
    expect(r.task).toMatchObject({ task_id: "t-reply", kind: "CHECK_REPLY", profile_url: PROFILE, max_messages: 5 });
    expect(r.task).not.toHaveProperty("company_name");
    expect(r.task).not.toHaveProperty("text");
  });

  it("fields that do not belong to the kind are dropped (a profile link on a search, a company on a reply check)", async () => {
    const lease = new Date(Date.now() + 300_000).toISOString();
    api.claims.push(
      { raw: { task: { task_id: "a", kind: "FIND_CONTACTS", lease_expires_at: lease, company_name: "X Co", title_keywords: ["ceo"], max_results: 5, profile_url: PROFILE, text: "x" }, reason: null, retry_after_seconds: 30 } },
      { raw: { task: { task_id: "b", kind: "CHECK_REPLY", lease_expires_at: lease, profile_url: PROFILE, max_messages: 5, company_name: "X Co", text: "x" }, reason: null, retry_after_seconds: 30 } },
    );
    const a = await client().claim();
    const b = await client().claim();
    expect(Object.keys(a.task ?? {}).sort()).toEqual(["company_name", "kind", "lease_expires_at", "max_results", "task_id", "title_keywords"]);
    expect(Object.keys(b.task ?? {}).sort()).toEqual(["kind", "lease_expires_at", "max_messages", "profile_url", "task_id"]);
  });

  it("a claim whose kind fields do not fit is handed on as it came: the step refuses it with a result, so the task is never left to run out its lease", async () => {
    const lease = new Date(Date.now() + 300_000).toISOString();
    api.claims.push(
      { raw: { task: { task_id: "a", kind: "FIND_CONTACTS", lease_expires_at: lease, company_name: 42, title_keywords: "ceo", max_results: 9 }, reason: null, retry_after_seconds: 30 } },
      { raw: { task: { task_id: "b", kind: "CHECK_REPLY", lease_expires_at: lease, profile_url: PROFILE, max_messages: 99 }, reason: null, retry_after_seconds: 30 } },
    );
    expect((await client().claim()).task).toMatchObject({ kind: "FIND_CONTACTS", company_name: 42, title_keywords: "ceo", max_results: 9 });
    expect((await client().claim()).task).toMatchObject({ kind: "CHECK_REPLY", max_messages: 99 });
  });

  it.each([
    ["a CHECK_REPLY without a profile link", { task_id: "t", kind: "CHECK_REPLY", max_messages: 5 }],
    ["a FIND_CONTACTS without a lease", { task_id: "t", kind: "FIND_CONTACTS", company_name: "X Co", title_keywords: ["ceo"], max_results: 5, lease_expires_at: undefined }],
    ["a FIND_CONTACTS with a lease that is not a date", { task_id: "t", kind: "FIND_CONTACTS", company_name: "X Co", title_keywords: ["ceo"], max_results: 5, lease_expires_at: "soon" }],
    ["a FIND_CONTACTS without a task id", { task_id: "", kind: "FIND_CONTACTS", company_name: "X Co", title_keywords: ["ceo"], max_results: 5, lease_expires_at: new Date().toISOString() }],
    ["an unknown kind", { task_id: "t", kind: "SEARCH_EVERYTHING", lease_expires_at: new Date().toISOString() }],
  ])("refuses an answer with %s (BAD_ANSWER)", async (_label, task) => {
    api.claims.push({ raw: { task: { lease_expires_at: new Date().toISOString(), ...task }, reason: null, retry_after_seconds: 30 } });
    expect((await problemOf(client().claim())).kind).toBe("BAD_ANSWER");
  });
});

describe("result of the two new kinds", () => {
  const card = (i: number) => ({ name: `Fake Person ${i}`, headline: `Head of People ${i}`, profile_url: fakeProfileUrl(i) });
  const BODIES: [string, string, object][] = [
    ["FIND_CONTACTS", "FOUND with one card", { outcome: "DONE", code: "FOUND", candidates: [card(1)] }],
    ["FIND_CONTACTS", "FOUND with five cards", { outcome: "DONE", code: "FOUND", candidates: [1, 2, 3, 4, 5].map(card) }],
    ["FIND_CONTACTS", "FOUND with an empty headline", { outcome: "DONE", code: "FOUND", candidates: [{ ...card(1), headline: "" }] }],
    ["FIND_CONTACTS", "NONE_FOUND", { outcome: "DONE", code: "NONE_FOUND" }],
    ["CHECK_REPLY", "NEW_MESSAGES with one", { outcome: "DONE", code: "NEW_MESSAGES", messages: [{ text: "Thanks, tell me more" }] }],
    ["CHECK_REPLY", "NEW_MESSAGES with five", { outcome: "DONE", code: "NEW_MESSAGES", messages: [1, 2, 3, 4, 5].map((i) => ({ text: `message ${i}` })) }],
    ["CHECK_REPLY", "NEW_MESSAGES with a text of 2000 characters", { outcome: "DONE", code: "NEW_MESSAGES", messages: [{ text: "m".repeat(2000) }] }],
    ["CHECK_REPLY", "NO_NEW_MESSAGES", { outcome: "DONE", code: "NO_NEW_MESSAGES" }],
    ["CHECK_REPLY", "NO_THREAD", { outcome: "DONE", code: "NO_THREAD" }],
  ];
  it.each(BODIES)("%s: sends %s and the contract accepts it", async (kind, _label, body) => {
    expect(await client().result("t-1", body, kind)).toEqual({ accepted: true });
    expect(api.results).toEqual([{ taskId: "t-1", body }]);
  });

  it("the same bodies pass the check with no kind given too", () => {
    for (const [, , body] of BODIES) expect(() => assertResultBody(body)).not.toThrow();
  });

  const REFUSED: [string, object][] = [
    ["six cards", { outcome: "DONE", code: "FOUND", candidates: [1, 2, 3, 4, 5, 6].map(card) }],
    ["FOUND with no card", { outcome: "DONE", code: "FOUND" }],
    ["FOUND with an empty list", { outcome: "DONE", code: "FOUND", candidates: [] }],
    ["NONE_FOUND with a card", { outcome: "DONE", code: "NONE_FOUND", candidates: [card(1)] }],
    ["a card with a fourth field", { outcome: "DONE", code: "FOUND", candidates: [{ ...card(1), company: "X" }] }],
    ["a card without a headline", { outcome: "DONE", code: "FOUND", candidates: [{ name: "Fake Person 1", profile_url: fakeProfileUrl(1) }] }],
    ["a card without a name", { outcome: "DONE", code: "FOUND", candidates: [{ headline: "x", profile_url: fakeProfileUrl(1) }] }],
    ["a card with an empty name", { outcome: "DONE", code: "FOUND", candidates: [{ ...card(1), name: "" }] }],
    ["a card with a name of 121 characters", { outcome: "DONE", code: "FOUND", candidates: [{ ...card(1), name: "n".repeat(121) }] }],
    ["a card with a headline of 221 characters", { outcome: "DONE", code: "FOUND", candidates: [{ ...card(1), headline: "h".repeat(221) }] }],
    ["a card with a name that is not trimmed", { outcome: "DONE", code: "FOUND", candidates: [{ ...card(1), name: " Fake Person" }] }],
    ["a card with a company link", { outcome: "DONE", code: "FOUND", candidates: [{ ...card(1), profile_url: `${LINKEDIN_ORIGIN}/company/fakeplace/` }] }],
    ["a card with a link in another form", { outcome: "DONE", code: "FOUND", candidates: [{ ...card(1), profile_url: `${fakeProfileUrl(1)}?trk=x` }] }],
    ["a card with a link to another site", { outcome: "DONE", code: "FOUND", candidates: [{ ...card(1), profile_url: "https://evil.example/in/fake-person-101" }] }],
    ["a card with a name that is not text", { outcome: "DONE", code: "FOUND", candidates: [{ ...card(1), name: 42 }] }],
    ["candidates that are not a list", { outcome: "DONE", code: "FOUND", candidates: card(1) }],
    ["a card that is not an object", { outcome: "DONE", code: "FOUND", candidates: ["Fake Person 1"] }],
    ["messages with a FOUND", { outcome: "DONE", code: "FOUND", candidates: [card(1)], messages: [{ text: "x" }] }],
    ["six messages", { outcome: "DONE", code: "NEW_MESSAGES", messages: [1, 2, 3, 4, 5, 6].map((i) => ({ text: `m${i}` })) }],
    ["NEW_MESSAGES with no message", { outcome: "DONE", code: "NEW_MESSAGES" }],
    ["NEW_MESSAGES with an empty list", { outcome: "DONE", code: "NEW_MESSAGES", messages: [] }],
    ["NO_NEW_MESSAGES with a message", { outcome: "DONE", code: "NO_NEW_MESSAGES", messages: [{ text: "x" }] }],
    ["NO_THREAD with a message", { outcome: "DONE", code: "NO_THREAD", messages: [{ text: "x" }] }],
    ["a message of 2001 characters", { outcome: "DONE", code: "NEW_MESSAGES", messages: [{ text: "m".repeat(2001) }] }],
    ["a message with an empty text", { outcome: "DONE", code: "NEW_MESSAGES", messages: [{ text: "" }] }],
    ["a message with a second field", { outcome: "DONE", code: "NEW_MESSAGES", messages: [{ text: "x", from: "them" }] }],
    ["a message with a time", { outcome: "DONE", code: "NEW_MESSAGES", messages: [{ text: "x", sent_at: "10:42" }] }],
    ["a message that is a plain string", { outcome: "DONE", code: "NEW_MESSAGES", messages: ["x"] }],
    ["messages that are not a list", { outcome: "DONE", code: "NEW_MESSAGES", messages: { text: "x" } }],
    ["cards with a NEW_MESSAGES", { outcome: "DONE", code: "NEW_MESSAGES", messages: [{ text: "x" }], candidates: [card(1)] }],
    ["cards on a REQUESTED", { outcome: "DONE", code: "REQUESTED", candidates: [card(1)] }],
    ["messages on a DELIVERED", { outcome: "DONE", code: "DELIVERED", text_hash: sha256(TEXT), messages: [{ text: "x" }] }],
    ["cards on a rehearsal", { outcome: "REHEARSED", candidates: [card(1)] }],
    ["messages on a rehearsal", { outcome: "REHEARSED", messages: [{ text: "x" }] }],
    ["a card on a stop", { outcome: "NEEDS_PERSON", code: "LOGIN_NEEDED", candidates: [card(1)] }],
    ["a message on a failure", { outcome: "FAILED", code: "TIMEOUT", messages: [{ text: "x" }] }],
  ];
  it.each(REFUSED)("never sends a body with %s (it is a bug in the program)", async (_label, body) => {
    expect(() => assertResultBody(body)).toThrow(TypeError);
    await expect(client().result("t-1", body)).rejects.toThrow(TypeError);
    expect(api.received).toHaveLength(0);
  });

  it("the error of a refused body says nothing about the content (it may be a name or a message)", () => {
    for (const body of [{ outcome: "DONE", code: "FOUND", candidates: [{ name: "Secret Person Name", headline: "Secret headline", profile_url: "https://evil.example/x", extra: 1 }] }, { outcome: "DONE", code: "NEW_MESSAGES", messages: [{ text: "secret reply words", extra: 1 }] }]) {
      try {
        assertResultBody(body);
        throw new Error("a TypeError was expected");
      } catch (e) {
        expect(e).toBeInstanceOf(TypeError);
        for (const part of ["Secret", "secret", "evil.example"]) expect(String((e as Error).message)).not.toContain(part);
      }
    }
  });

  it("when the kind is given, a DONE code of another kind is refused (a FOUND for a reply check, a NEW_MESSAGES for a search, an ACCEPTED for a search)", async () => {
    const found = { outcome: "DONE", code: "FOUND", candidates: [card(1)] };
    const msgs = { outcome: "DONE", code: "NEW_MESSAGES", messages: [{ text: "x" }] };
    expect(() => assertResultBody(found, "CHECK_REPLY")).toThrow(TypeError);
    expect(() => assertResultBody(msgs, "FIND_CONTACTS")).toThrow(TypeError);
    expect(() => assertResultBody({ outcome: "DONE", code: "ACCEPTED" }, "FIND_CONTACTS")).toThrow(TypeError);
    expect(() => assertResultBody({ outcome: "DONE", code: "NONE_FOUND" }, "CONNECT")).toThrow(TypeError);
    expect(() => assertResultBody({ outcome: "DONE", code: "NO_THREAD" }, "MESSAGE")).toThrow(TypeError);
    expect(() => assertResultBody(found, "FIND_CONTACTS")).not.toThrow();
    expect(() => assertResultBody(msgs, "CHECK_REPLY")).not.toThrow();
    // the stops and failures fit every kind
    for (const kind of ["CONNECT", "CHECK_CONNECTION", "MESSAGE", "FIND_CONTACTS", "CHECK_REPLY"]) {
      expect(() => assertResultBody({ outcome: "NEEDS_PERSON", code: "LOGIN_NEEDED" }, kind)).not.toThrow();
      expect(() => assertResultBody({ outcome: "REHEARSED" }, kind)).not.toThrow();
      expect(() => assertResultBody({ outcome: "FAILED", code: "UNEXPECTED_ERROR" }, kind)).not.toThrow();
    }
    await expect(client().result("t-1", found, "CHECK_REPLY")).rejects.toThrow(TypeError);
    expect(api.received).toHaveLength(0);
  });
});
