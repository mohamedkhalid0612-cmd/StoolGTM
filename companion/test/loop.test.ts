/**
 * The claim loop (run) and the one-task rehearsal against the in-memory contract server and the fake browser: what is claimed, what is reported, how the program waits, what stops it, and what
 * it writes on the screen.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CompanionApi } from "../src/api.mjs";
import { FakeLinkedIn, type FakeScenario } from "../src/browser-fake.mjs";
import { makeLogger } from "../src/log.mjs";
import { BrowserLibraryMissingError } from "../src/browser-playwright.mjs";
import { EXIT, MAX_LEASE_AHEAD_MS, MAX_ROUND_TRIP_MS, ServerClock, runLoop } from "../src/loop.mjs";
import { claimedFind, claimedMessage, claimedReply, claimedTask, startFakeApi, type FakeApi } from "./support/fake-api";
import { FIND_COMPANY, FIND_TITLES, PROFILE, SLUG, TEXT, memorySentLog, sha256 } from "./support/kit";
import { HOSTILE, LINKEDIN_HOST, LINKEDIN_ORIGIN, fakeCard, fakeCards, fakePerson, fakeProfileUrl, profileUrlFor } from "./mock-linkedin/fixtures.mjs";

let api: FakeApi;
beforeEach(async () => {
  api = await startFakeApi();
});
afterEach(async () => {
  await api.close();
});

interface Run {
  exit: number;
  lines: string[];
  browsers: FakeLinkedIn[];
  sleeps: number[];
  pauses: number[];
  waited: number;
  events: string[];
  sentLog: ReturnType<typeof memorySentLog>;
}

/** Runs the loop. `scenarios` are the pages of the browsers it opens, one per task. The loop stops by itself after `stopAfterSleeps` waits, as the person's Ctrl+C would. */
async function run(
  o: {
    rehearse?: boolean;
    scenarios?: FakeScenario[];
    stopAfterSleeps?: number;
    heartbeatEveryMs?: number;
    slowOpenMs?: number;
    openFails?: Error;
    checkBrowser?: () => Promise<void>;
    monotonic?: () => number;
    onOpen?: () => void;
    sentIds?: string[];
    /** Lets a test change the browser the loop opened (its number is the order the browsers were opened in). */
    hookBrowser?: (browser: FakeLinkedIn, index: number) => void;
  } = {},
): Promise<Run> {
  const controller = new AbortController();
  const lines: string[] = [];
  const events: string[] = [];
  const browsers: FakeLinkedIn[] = [];
  const sleeps: number[] = [];
  const pauses: number[] = [];
  let waited = 0;
  const scenarios = [...(o.scenarios ?? [])];
  const sentLog = memorySentLog(o.sentIds ?? []);
  const exit = await runLoop({
    api: new CompanionApi({ baseUrl: api.origin, token: api.token }),
    sentLog,
    openBrowser: async () => {
      if (o.openFails) throw o.openFails;
      o.onOpen?.();
      const b = new FakeLinkedIn(scenarios.shift() ?? { profile: "connect" });
      if (o.slowOpenMs) {
        const real = b.open.bind(b);
        b.open = async (url: string) => {
          await new Promise((r) => setTimeout(r, o.slowOpenMs));
          return real(url);
        };
      }
      const realClose = b.close.bind(b);
      b.close = async () => {
        events.push("browser closed");
        return realClose();
      };
      o.hookBrowser?.(b, browsers.length);
      browsers.push(b);
      return b;
    },
    checkBrowser: o.checkBrowser,
    monotonic: o.monotonic,
    rehearse: o.rehearse ?? false,
    allowOrigin: null,
    log: makeLogger((l) => lines.push(l)),
    say: (l) => lines.push(l),
    sleep: async (ms: number) => {
      sleeps.push(ms);
      if (sleeps.length >= (o.stopAfterSleeps ?? 2)) controller.abort();
    },
    pause: async (ms: number) => {
      pauses.push(ms);
    },
    signal: controller.signal,
    waitForPerson: async () => {
      waited += 1;
      events.push("waited for the person");
    },
    heartbeatEveryMs: o.heartbeatEveryMs,
    reportBackoffMs: [11, 22, 33],
  });
  return { exit, lines, browsers, sleeps, pauses, waited, events, sentLog };
}

const connectTask = (id = "t-connect") => claimedTask("CONNECT", { id, url: PROFILE });
const checkTask = (id = "t-check") => claimedTask("CHECK_CONNECTION", { id, url: PROFILE });
const messageTask = (id = "t-message", text = TEXT) => claimedMessage({ id, url: PROFILE, text, hash: sha256(text) });
const claimsSeen = () => api.received.filter((r) => r.route === "claim").length;

describe("run: a task from claim to report", () => {
  it("claims a CONNECT task, does the step in a browser, reports REQUESTED, closes the browser and waits", async () => {
    api.claims.push({ task: connectTask() });
    const r = await run({ scenarios: [{ profile: "connect" }] });
    expect(r.exit).toBe(EXIT.OK);
    expect(api.results).toEqual([{ taskId: "t-connect", body: { outcome: "DONE", code: "REQUESTED" } }]);
    expect(r.browsers).toHaveLength(1);
    expect(r.browsers[0].closed).toBe(true);
    expect(r.browsers[0].clicked).toEqual(["connectButton", "sendWithoutNoteButton"]);
    // after the task the program waits the minimum poll (30 s), then asks again and waits what the server says
    expect(r.sleeps).toEqual([30_000, 30_000]);
  });

  it("claims a CHECK_CONNECTION task and reports what the page shows", async () => {
    api.claims.push({ task: checkTask() });
    const r = await run({ scenarios: [{ profile: "connected" }] });
    expect(api.results).toEqual([{ taskId: "t-check", body: { outcome: "DONE", code: "ACCEPTED" } }]);
    expect(r.browsers[0].clicked).toEqual([]);
  });

  it("claims a MESSAGE task, sends it once and reports DELIVERED with the echoed hash", async () => {
    api.claims.push({ task: messageTask() });
    const r = await run({ scenarios: [{ profile: "connected" }] });
    expect(api.results).toEqual([{ taskId: "t-message", body: { outcome: "DONE", code: "DELIVERED", text_hash: sha256(TEXT) } }]);
    expect(r.browsers[0].sent).toEqual([TEXT]);
  });

  it("works through several tasks one after the other, one browser window each", async () => {
    api.claims.push({ task: connectTask("a") }, { task: checkTask("b") }, { task: connectTask("c") });
    const r = await run({ scenarios: [{ profile: "connect" }, { profile: "pending" }, { profile: "pending" }], stopAfterSleeps: 4 });
    expect(api.results.map((x) => [x.taskId, x.body])).toEqual([
      ["a", { outcome: "DONE", code: "REQUESTED" }],
      ["b", { outcome: "DONE", code: "STILL_PENDING" }],
      ["c", { outcome: "DONE", code: "ALREADY_PENDING" }],
    ]);
    expect(r.browsers.map((b) => b.closed)).toEqual([true, true, true]);
  });

  it("a MESSAGE whose delivery cannot be confirmed is reported NEEDS_PERSON / DELIVERY_UNKNOWN, the window stays open, and the program stops", async () => {
    api.claims.push({ task: messageTask() }, { task: connectTask("never") });
    const r = await run({ scenarios: [{ profile: "connected", afterSend: "silent" }] });
    expect(r.exit).toBe(EXIT.NEEDS_PERSON);
    expect(api.results).toEqual([{ taskId: "t-message", body: { outcome: "NEEDS_PERSON", code: "DELIVERY_UNKNOWN" } }]);
    expect(r.browsers[0].sent).toHaveLength(1);
    expect(claimsSeen()).toBe(1); // never a second claim, never a second Send
    expect(r.events).toEqual(["waited for the person", "browser closed"]);
    expect(r.lines.join("\n")).toContain("A person is needed: the message may or may not have been sent");
  });

  it("a FAILED task does not stop the loop (the server pauses after three in a row)", async () => {
    api.claims.push({ task: connectTask("a") }, { task: connectTask("b") });
    const r = await run({ scenarios: [{ profile: "connect", failOn: { op: "open" } }, { profile: "pending" }], stopAfterSleeps: 3 });
    expect(r.exit).toBe(EXIT.OK);
    expect(api.results.map((x) => x.body)).toEqual([
      { outcome: "FAILED", code: "TIMEOUT" },
      { outcome: "DONE", code: "ALREADY_PENDING" },
    ]);
  });

  it("a lease that has too little time left is LEASE_LOST and nothing is clicked", async () => {
    api.claims.push({ task: claimedTask("CONNECT", { id: "t-old", url: PROFILE, lease: new Date(Date.now() + 5_000).toISOString() }) });
    const r = await run({ scenarios: [{ profile: "connect" }] });
    expect(api.results).toEqual([{ taskId: "t-old", body: { outcome: "FAILED", code: "LEASE_LOST" } }]);
    expect(r.browsers[0].clicked).toEqual([]);
  });
});

describe("run: the clock of this computer is not the clock of the server", () => {
  it("a computer whose clock is an hour AHEAD of the server still has the lease it was given", async () => {
    // the server says: your lease ends 5 minutes from NOW (server time). This computer's clock is 1 hour ahead.
    api.clockOffsetMs = -3_600_000;
    api.claims.push({ task: claimedTask("CONNECT", { id: "t-skew", url: PROFILE, lease: new Date(Date.now() - 3_600_000 + 300_000).toISOString() }) });
    const r = await run({ scenarios: [{ profile: "connect" }] });
    expect(api.results[0].body).toEqual({ outcome: "DONE", code: "REQUESTED" });
    expect(r.browsers[0].clicked).toEqual(["connectButton", "sendWithoutNoteButton"]);
  });

  it("a computer whose clock is an hour BEHIND the server does not think it has time it does not have", async () => {
    // the server says: your lease ends 10 seconds from NOW (server time). By this computer's clock that looks like an hour and ten seconds.
    api.clockOffsetMs = 3_600_000;
    api.claims.push({ task: claimedTask("CONNECT", { id: "t-skew2", url: PROFILE, lease: new Date(Date.now() + 3_600_000 + 10_000).toISOString() }) });
    const r = await run({ scenarios: [{ profile: "connect" }] });
    expect(api.results[0].body).toEqual({ outcome: "FAILED", code: "LEASE_LOST" });
    expect(r.browsers[0].clicked).toEqual([]);
  });
});

describe("run: waiting", () => {
  it("waits exactly what the server says (never less than the minimum poll, never more than an hour), with no random part", async () => {
    api.claims.push({ reason: "OUTSIDE_WINDOW", retry: 600 }, { reason: "MIN_GAP", retry: 5 }, { reason: "DAILY_LIMIT", retry: 99_999 }, { reason: "NOTHING_QUEUED", retry: 45 });
    const r = await run({ stopAfterSleeps: 4 });
    expect(r.sleeps).toEqual([600_000, 30_000, 3_600_000, 45_000]);
  });

  it.each([
    ["KILL_SWITCH", "kill switch"],
    ["PAUSED", "paused"],
    ["DISABLED", "switched off"],
  ])("%s: says so in plain words once, keeps checking at the server's pace and claims nothing", async (reason, word) => {
    api.claims.push({ reason: reason as never, retry: 300 }, { reason: reason as never, retry: 300 }, { reason: reason as never, retry: 300 });
    const r = await run({ stopAfterSleeps: 3 });
    expect(r.exit).toBe(EXIT.OK);
    expect(r.sleeps).toEqual([300_000, 300_000, 300_000]);
    const said = r.lines.filter((l) => l.includes(word));
    expect(said).toHaveLength(1); // once, not at every check
    expect(r.browsers).toHaveLength(0);
  });

  it("says each new reason once", async () => {
    api.claims.push({ reason: "PAUSED" }, { reason: "PAUSED" }, { reason: "OUTSIDE_WINDOW" });
    const r = await run({ stopAfterSleeps: 3 });
    expect(r.lines.filter((l) => l.includes("paused"))).toHaveLength(1);
    expect(r.lines.filter((l) => l.includes("outside the sending window"))).toHaveLength(1);
  });

  it("a problem on the server side is waited out and tried again", async () => {
    api.claims.push({ status: 500 }, { task: connectTask() });
    const r = await run({ scenarios: [{ profile: "connect" }], stopAfterSleeps: 3 });
    expect(r.sleeps[0]).toBe(30_000);
    expect(api.results).toHaveLength(1);
  });

  it("a 429 is waited out at the minimum poll", async () => {
    api.claims.push({ status: 429 });
    const r = await run({ stopAfterSleeps: 1 });
    expect(r.sleeps).toEqual([30_000]);
  });

  it("the person stopping the program ends the loop at the next wait", async () => {
    const r = await run({ stopAfterSleeps: 1 });
    expect(r.exit).toBe(EXIT.OK);
    expect(r.lines.at(-1)).toMatch(/Stopped\.$/);
  });
});

describe("run: the dashboard does not accept this computer", () => {
  it("a revoked token at the first look stops the program with a plain message and claims nothing", async () => {
    api.revoked = true;
    const r = await run();
    expect(r.exit).toBe(EXIT.UNAUTHORIZED);
    expect(r.lines.join("\n")).toContain("does not accept this computer");
    expect(claimsSeen()).toBe(0);
  });

  it("a token revoked while the program runs stops it at the next call", async () => {
    api.claims.push({ status: 401 });
    const r = await run();
    expect(r.exit).toBe(EXIT.UNAUTHORIZED);
    expect(r.browsers).toHaveLength(0);
  });

  it("a token revoked while a task is held: the result gets 401 and the program stops", async () => {
    api.claims.push({ task: connectTask() });
    api.resultFailures.push(401);
    const r = await run({ scenarios: [{ profile: "connect" }] });
    expect(r.exit).toBe(EXIT.UNAUTHORIZED);
  });
});

describe("run: when a person is needed", () => {
  it.each([
    ["login", "LOGIN_NEEDED"],
    ["challenge", "CHALLENGE_SHOWN"],
    ["restricted", "RESTRICTION_NOTICE"],
    ["limitAlert", "RATE_LIMIT_MESSAGE"],
  ] as const)("%s: reports %s at once, keeps the window open until the person is done, then stops without asking for another task", async (profile, code) => {
    api.claims.push({ task: connectTask() }, { task: connectTask("never") });
    const r = await run({ scenarios: [{ profile }] });
    expect(r.exit).toBe(EXIT.NEEDS_PERSON);
    expect(api.results).toEqual([{ taskId: "t-connect", body: { outcome: "NEEDS_PERSON", code } }]);
    expect(r.events).toEqual(["waited for the person", "browser closed"]); // the window closed only after the person was done
    expect(r.waited).toBe(1);
    expect(claimsSeen()).toBe(1);
    expect(r.browsers[0].clicked).toEqual([]);
    expect(r.lines.join("\n")).toContain("A person is needed");
  });

  it("a link that is not a profile link is refused before any browser is started: NEEDS_PERSON / CONTACT_NOT_FOUND", async () => {
    api.claims.push({ raw: { task: { task_id: "t-bad", kind: "CONNECT", profile_url: "https://evil.example/in/someone", lease_expires_at: new Date(Date.now() + 300_000).toISOString() }, reason: null, retry_after_seconds: 30 } });
    const r = await run();
    expect(r.browsers).toHaveLength(0);
    expect(api.results).toEqual([{ taskId: "t-bad", body: { outcome: "NEEDS_PERSON", code: "CONTACT_NOT_FOUND" } }]);
    expect(r.exit).toBe(EXIT.NEEDS_PERSON);
  });

  it("a message whose text does not match its hash is refused: nothing is opened, nothing is sent", async () => {
    api.claims.push({ raw: { task: { task_id: "t-hash", kind: "MESSAGE", profile_url: PROFILE, lease_expires_at: new Date(Date.now() + 300_000).toISOString(), text: "changed text", text_hash: sha256(TEXT) }, reason: null, retry_after_seconds: 30 } });
    const r = await run({ scenarios: [{ profile: "connected" }], stopAfterSleeps: 2 });
    expect(api.results).toEqual([{ taskId: "t-hash", body: { outcome: "FAILED", code: "UNEXPECTED_ERROR" } }]);
    expect(r.browsers[0].calls.filter((c) => c.op !== "close")).toEqual([]);
  });
});

describe("run: reporting the result", () => {
  it("a lost connection is retried with fixed waits, and the result arrives once", async () => {
    api.claims.push({ task: connectTask() });
    api.resultFailures.push(0, 503);
    const r = await run({ scenarios: [{ profile: "pending" }] });
    expect(r.pauses).toEqual([11, 22]);
    expect(api.results).toEqual([{ taskId: "t-connect", body: { outcome: "DONE", code: "ALREADY_PENDING" } }]);
  });

  it("a result that never gets through is said plainly; a CONNECT task does not stop the loop", async () => {
    api.claims.push({ task: connectTask() });
    api.resultFailures.push(0, 0, 0, 0);
    const r = await run({ scenarios: [{ profile: "pending" }], stopAfterSleeps: 2 });
    expect(r.pauses).toEqual([11, 22, 33]);
    expect(api.results).toEqual([]);
    expect(r.lines.join("\n")).toContain("could not be reported");
    expect(r.exit).toBe(EXIT.OK);
  });

  it("a delivered MESSAGE that cannot be reported stops the program and tells the person to look at the conversation", async () => {
    api.claims.push({ task: messageTask() }, { task: connectTask("never") });
    api.resultFailures.push(0, 0, 0, 0);
    const r = await run({ scenarios: [{ profile: "connected" }] });
    expect(r.exit).toBe(EXIT.ERROR);
    expect(claimsSeen()).toBe(1);
    expect(r.lines.join("\n")).toContain("Look at the conversation on LinkedIn");
  });

  it("a result the dashboard refuses (409: the task is not held any more) is not retried and does not stop a CONNECT loop", async () => {
    api.claims.push({ task: connectTask() });
    api.resultFailures.push(409);
    const r = await run({ scenarios: [{ profile: "pending" }], stopAfterSleeps: 2 });
    expect(r.pauses).toEqual([]);
    expect(r.exit).toBe(EXIT.OK);
  });

  it("heartbeats go out while a task is held (the server's clock is kept, and the dashboard sees the device is alive)", async () => {
    api.claims.push({ task: connectTask() });
    await run({ scenarios: [{ profile: "pending" }], slowOpenMs: 160, heartbeatEveryMs: 20 });
    const beats = api.received.filter((r) => r.route === "heartbeat" && r.authorized).length;
    expect(beats).toBeGreaterThanOrEqual(4); // one at the start, one when the task was claimed, and the ones during the step
  });

  it("heartbeats stop when the task is finished", async () => {
    api.claims.push({ task: connectTask() });
    await run({ scenarios: [{ profile: "pending" }], heartbeatEveryMs: 15 });
    const before = api.received.filter((r) => r.route === "heartbeat").length;
    await new Promise((r) => setTimeout(r, 80));
    expect(api.received.filter((r) => r.route === "heartbeat").length).toBe(before);
  });
});

describe("run: the browser", () => {
  it("is checked once before anything is claimed; a missing library stops the program with its own plain sentence", async () => {
    const r = await run({ checkBrowser: async () => { throw new BrowserLibraryMissingError(); } });
    expect(r.exit).toBe(EXIT.ERROR);
    expect(claimsSeen()).toBe(0);
    expect(r.lines.join("\n")).toContain("not installed");
  });

  it("a check that fails for any other reason says only a fixed sentence, never the error's text", async () => {
    const r = await run({ checkBrowser: async () => { throw new Error('launch failed for "C:\\Users\\someone\\secret-path"'); } });
    expect(r.exit).toBe(EXIT.ERROR);
    expect(claimsSeen()).toBe(0);
    expect(r.lines.join("\n")).toContain("The browser cannot be used.");
    expect(r.lines.join("\n")).not.toContain("secret-path");
  });

  it("the browser check (start Chrome once, close it) happens before the first claim, and only once", async () => {
    api.claims.push({ task: connectTask("t-1") }, { task: connectTask("t-2") });
    const claimsAtCheck: number[] = [];
    const r = await run({ scenarios: [{ profile: "pending" }, { profile: "pending" }], stopAfterSleeps: 3, checkBrowser: async () => void claimsAtCheck.push(claimsSeen()) });
    expect(claimsAtCheck).toEqual([0]);
    expect(api.results).toHaveLength(2);
    expect(r.exit).toBe(EXIT.OK);
  });

  it("a browser that cannot start for a claimed task: the task is reported (nothing was done), the program STOPS and does not claim again, and the error text goes nowhere", async () => {
    api.claims.push({ task: connectTask("t-1") }, { task: connectTask("t-2") });
    const r = await run({ openFails: new Error('launch failed for "C:\\Users\\someone\\secret-path"'), stopAfterSleeps: 5 });
    expect(r.exit).toBe(EXIT.ERROR);
    expect(api.results).toEqual([{ taskId: "t-1", body: { outcome: "FAILED", code: "UNEXPECTED_ERROR" } }]);
    expect(claimsSeen()).toBe(1);
    expect(r.sleeps).toEqual([]);
    const text = r.lines.join("\n");
    expect(text).toContain("claims no further task");
    expect(text).not.toContain("secret-path");
  });

  it("the same for a rehearsal: REHEARSED is reported, and the program stops", async () => {
    api.claims.push({ task: connectTask("t-1") });
    const r = await run({ rehearse: true, openFails: new Error("boom") });
    expect(r.exit).toBe(EXIT.ERROR);
    expect(api.results).toEqual([{ taskId: "t-1", body: { outcome: "REHEARSED" } }]);
  });
});

describe("rehearse", () => {
  it("claims with { rehearse: true }, looks at ONE task, clicks nothing that connects or sends, reports REHEARSED and stops", async () => {
    api.claims.push({ task: connectTask() }, { task: messageTask("never") });
    const r = await run({ rehearse: true, scenarios: [{ profile: "connect" }] });
    expect(r.exit).toBe(EXIT.OK);
    expect(api.received.find((x) => x.route === "claim")?.body).toEqual({ rehearse: true });
    expect(api.results).toEqual([{ taskId: "t-connect", body: { outcome: "REHEARSED" } }]);
    expect(r.browsers[0].clicked).toEqual([]);
    expect(r.browsers[0].invitationsSent).toBe(0);
    expect(claimsSeen()).toBe(1);
    expect(r.sleeps).toEqual([]);
    expect(r.lines.join("\n")).toMatch(/Rehearsal: the Connect button is there/);
  });

  it("a MESSAGE rehearsal opens the box and types nothing", async () => {
    api.claims.push({ task: messageTask() });
    const r = await run({ rehearse: true, scenarios: [{ profile: "connected" }] });
    expect(api.results).toEqual([{ taskId: "t-message", body: { outcome: "REHEARSED" } }]);
    expect(r.browsers[0].clicked).toEqual(["messageButton"]);
    expect(r.browsers[0].count("type")).toBe(0);
    expect(r.browsers[0].sent).toEqual([]);
  });

  it("a login page in a rehearsal is reported as REHEARSED, the window stays open for the person, and the program stops", async () => {
    api.claims.push({ task: connectTask() });
    const r = await run({ rehearse: true, scenarios: [{ profile: "login" }] });
    expect(api.results).toEqual([{ taskId: "t-connect", body: { outcome: "REHEARSED" } }]);
    expect(r.exit).toBe(EXIT.NEEDS_PERSON);
    expect(r.events).toEqual(["waited for the person", "browser closed"]);
    expect(r.lines.join("\n")).toContain("LinkedIn asks to log in");
  });

  it("with nothing to look at it says why and stops", async () => {
    api.claims.push({ reason: "OUTSIDE_WINDOW" });
    const r = await run({ rehearse: true });
    expect(r.exit).toBe(EXIT.OK);
    expect(r.lines.join("\n")).toContain("There is nothing to rehearse right now.");
    expect(r.sleeps).toEqual([]);
  });

  it("a problem with the dashboard ends a rehearsal instead of waiting", async () => {
    api.claims.push({ status: 500 });
    const r = await run({ rehearse: true });
    expect(r.exit).toBe(EXIT.ERROR);
    expect(r.sleeps).toEqual([]);
  });
});

describe("what the program writes", () => {
  it("log lines carry only the kind, the task id, a state and a code; nothing from the page, the link, the text, the token or the hash", async () => {
    api.claims.push({ task: connectTask("11111111-1111-4111-8111-111111111111") }, { task: messageTask("22222222-2222-4222-8222-222222222222") }, { task: checkTask("33333333-3333-4333-8333-333333333333") });
    const r = await run({ scenarios: [{ profile: "connect" }, { profile: "connected" }, { profile: "pending" }], stopAfterSleeps: 5 });
    const taskLines = r.lines.filter((l) => /task=/.test(l));
    expect(taskLines.length).toBeGreaterThanOrEqual(6);
    for (const l of taskLines) expect(l, l).toMatch(/^\d\d:\d\d:\d\d (CONNECT|CHECK_CONNECTION|MESSAGE) task=[0-9a-f-]{36} state=[A-Z_]+( code=[A-Z_]+)?$/);
    const everything = r.lines.join("\n");
    for (const secret of [api.token, PROFILE, SLUG, TEXT, sha256(TEXT), LINKEDIN_HOST, "Mock Person Name"]) expect(everything).not.toContain(secret);
    expect(taskLines).toContain(taskLines.find((l) => l.includes("state=DONE code=DELIVERED")));
  });

  it("a NEEDS_PERSON sentence never holds the page's own text", async () => {
    api.claims.push({ task: connectTask() });
    const r = await run({ scenarios: [{ profile: "limitAlert" }] });
    const everything = r.lines.join("\n");
    expect(everything).not.toContain("Try again next week");
    expect(everything).not.toContain("weekly invitation limit");
  });
});

describe("the lease clock", () => {
  const MAX_ROUND = MAX_ROUND_TRIP_MS;
  const iso = "2030-01-01T00:00:00.000Z";

  describe("ServerClock", () => {
    it("takes the server's time at the MIDDLE of the round trip and carries it forward with the monotonic clock", () => {
      let mono = 0;
      const clock = new ServerClock(() => mono);
      expect(clock.known).toBe(false);
      expect(clock.record(iso, 1_000, 3_000)).toBe(true); // the answer was made around 2,000
      mono = 3_000;
      expect(clock.nowMs()).toBe(Date.parse(iso) + 1_000);
      mono = 10_000;
      expect(clock.nowMs()).toBe(Date.parse(iso) + 8_000);
    });

    it("ignores a sample whose round trip was longer than 5 seconds, and keeps the earlier one", () => {
      let mono = 0;
      const clock = new ServerClock(() => mono);
      expect(clock.record(iso, 0, MAX_ROUND + 1)).toBe(false);
      expect(clock.known).toBe(false);
      expect(clock.record(iso, 0, MAX_ROUND)).toBe(true);
      mono = MAX_ROUND / 2;
      expect(clock.nowMs()).toBe(Date.parse(iso));
      expect(clock.record("2031-01-01T00:00:00.000Z", 0, 9_000)).toBe(false);
      expect(clock.nowMs()).toBe(Date.parse(iso));
      expect(clock.record("not a time", 0, 10)).toBe(false);
    });

    it("never reads the computer's own clock: changing it moves nothing", () => {
      let mono = 0;
      const clock = new ServerClock(() => mono);
      clock.record(iso, 0, 100);
      mono = 500;
      const before = clock.nowMs();
      const spy = vi.spyOn(Date, "now").mockReturnValue(1);
      try {
        expect(clock.nowMs()).toBe(before);
      } finally {
        spy.mockRestore();
      }
    });
  });

  it("the lease is measured with the monotonic clock: time that passes while the browser starts is counted", async () => {
    api.claims.push({ task: connectTask() });
    let now = 0;
    const r = await run({ scenarios: [{ profile: "connect" }], monotonic: () => now, onOpen: () => void (now += 290_000) });
    // 300 s of lease, 290 s gone by the time the browser is open: less than the 20 s margin is left, so nothing is clicked
    expect(api.results).toEqual([{ taskId: "t-connect", body: { outcome: "FAILED", code: "LEASE_LOST" } }]);
    expect(r.browsers[0].clicked).toEqual([]);
  });

  it("a lease that ends more than 330 seconds after the server's time is refused: nothing is opened, the task is reported, and the program stops", async () => {
    api.claims.push({ task: claimedTask("CONNECT", { id: "t-far", url: PROFILE, lease: new Date(Date.now() + MAX_LEASE_AHEAD_MS + 20_000).toISOString() }) }, { task: connectTask("never") });
    const r = await run({ scenarios: [{ profile: "connect" }] });
    expect(r.exit).toBe(EXIT.ERROR);
    expect(r.browsers).toHaveLength(0);
    expect(api.results).toEqual([{ taskId: "t-far", body: { outcome: "FAILED", code: "LEASE_LOST" } }]);
    expect(claimsSeen()).toBe(1);
    expect(r.lines.join("\n")).toContain("time limit that does not make sense");
  });

  it("a lease of 320 seconds is believed (the real one is 300)", async () => {
    api.claims.push({ task: claimedTask("CONNECT", { id: "t-ok", url: PROFILE, lease: new Date(Date.now() + 320_000).toISOString() }) });
    const r = await run({ scenarios: [{ profile: "pending" }] });
    expect(api.results).toEqual([{ taskId: "t-ok", body: { outcome: "DONE", code: "ALREADY_PENDING" } }]);
    expect(r.exit).toBe(EXIT.OK);
  });

  it("the too-long lease is measured against the SERVER's time, not this computer's", async () => {
    api.clockOffsetMs = 3_600_000;
    api.claims.push({ task: claimedTask("CONNECT", { id: "t-skew", url: PROFILE, lease: new Date(Date.now() + 3_600_000 + 300_000).toISOString() }) });
    const r = await run({ scenarios: [{ profile: "pending" }] });
    expect(api.results).toEqual([{ taskId: "t-skew", body: { outcome: "DONE", code: "ALREADY_PENDING" } }]);
    expect(r.browsers).toHaveLength(1);
  });

  it("a refused lease in a rehearsal is reported as REHEARSED", async () => {
    api.claims.push({ task: claimedTask("CONNECT", { id: "t-far", url: PROFILE, lease: new Date(Date.now() + 1_000_000).toISOString() }) });
    const r = await run({ rehearse: true });
    expect(api.results).toEqual([{ taskId: "t-far", body: { outcome: "REHEARSED" } }]);
    expect(r.browsers).toHaveLength(0);
  });

  it("answers that come back too slowly are ignored and the program asks again (three times at most); with no usable clock the task is not worked", async () => {
    api.claims.push({ task: connectTask() });
    let now = 0;
    const r = await run({ scenarios: [{ profile: "connect" }], monotonic: () => (now += MAX_ROUND + 1_000), stopAfterSleeps: 1 });
    expect(api.received.filter((x) => x.route === "heartbeat").length).toBe(6); // 3 at the start, 3 for the task
    expect(r.browsers).toHaveLength(0);
    expect(api.results).toEqual([{ taskId: "t-connect", body: { outcome: "FAILED", code: "LEASE_LOST" } }]);
    expect(r.lines.join("\n")).toContain("could not be read reliably");
    expect(r.exit).toBe(EXIT.OK); // not a reason to stop: the next claim asks again
  });

  it("a slow answer followed by a quick one: the quick one is used and the task is worked", async () => {
    api.claims.push({ task: connectTask() });
    // the first heartbeat takes 6 s, the second 100 ms (monotonic readings in order), then time moves 100 ms per reading
    const readings = [0, 6_000, 6_000, 6_100];
    let i = 0;
    let last = 6_100;
    const r = await run({ scenarios: [{ profile: "pending" }], monotonic: () => (i < readings.length ? readings[i++] : (last += 100)) });
    expect(api.results).toEqual([{ taskId: "t-connect", body: { outcome: "DONE", code: "ALREADY_PENDING" } }]);
    expect(api.received.filter((x) => x.route === "heartbeat").length).toBeLessThanOrEqual(4);
    expect(r.exit).toBe(EXIT.OK);
  });
});

describe("rehearse: the match counts", () => {
  it("prints, for every element it looked for, a name and a number and nothing else", async () => {
    api.claims.push({ task: connectTask() });
    const r = await run({ rehearse: true, scenarios: [{ profile: "connect" }] });
    const line = r.lines.find((l) => l.includes(" MATCHES "));
    expect(line).toMatch(/^\d\d:\d\d:\d\d MATCHES( [A-Za-z]+=\d+)+$/);
    expect(line).toContain("connectButton=1");
    expect(line).toContain("pendingButton=0");
    expect(line).toContain("messageButton=0");
    expect(r.lines.join("\n")).toContain("How many elements on the page matched each name");
  });

  it("a MESSAGE rehearsal also reports the box and the Send button", async () => {
    api.claims.push({ task: messageTask() });
    const r = await run({ rehearse: true, scenarios: [{ profile: "connected" }] });
    const line = r.lines.find((l) => l.includes(" MATCHES ")) ?? "";
    expect(line).toContain("messageBox=1");
    expect(line).toContain("sendMessageButton=1");
  });

  it("shows two matches as 2 (the owner can see where the program is unsure)", async () => {
    api.claims.push({ task: connectTask() });
    const r = await run({ rehearse: true, scenarios: [{ profile: "connect", twice: "connectButton" }] });
    expect(r.lines.find((l) => l.includes(" MATCHES "))).toContain("connectButton=2");
    expect(api.results).toEqual([{ taskId: "t-connect", body: { outcome: "REHEARSED" } }]);
  });

  it("a real run prints no match line", async () => {
    api.claims.push({ task: connectTask() });
    const r = await run({ scenarios: [{ profile: "pending" }] });
    expect(r.lines.some((l) => l.includes("MATCHES"))).toBe(false);
  });
});

describe("run: the encoded profile link and the record of sent messages", () => {
  it("a link with an encoded double dot is refused before any browser is started", async () => {
    api.claims.push({ raw: { task: { task_id: "t-dots", kind: "CONNECT", profile_url: profileUrlFor("%2e%2e"), lease_expires_at: new Date(Date.now() + 300_000).toISOString() }, reason: null, retry_after_seconds: 30 } });
    const r = await run();
    expect(r.browsers).toHaveLength(0);
    expect(api.results).toEqual([{ taskId: "t-dots", body: { outcome: "NEEDS_PERSON", code: "CONTACT_NOT_FOUND" } }]);
  });

  it("a MESSAGE that was already sent from this computer is refused when the dashboard hands it out again: nothing is opened or typed", async () => {
    api.claims.push({ task: messageTask("t-twice") });
    const r = await run({ scenarios: [{ profile: "connected" }], sentIds: ["t-twice"] });
    expect(api.results).toEqual([{ taskId: "t-twice", body: { outcome: "NEEDS_PERSON", code: "DELIVERY_UNKNOWN" } }]);
    expect(r.browsers[0].calls.filter((c) => c.op !== "close")).toEqual([]);
    expect(r.browsers[0].sent).toEqual([]);
    expect(r.exit).toBe(EXIT.NEEDS_PERSON);
  });

  it("a MESSAGE that is sent is recorded (the id only) before the result is reported", async () => {
    api.claims.push({ task: messageTask("t-once") });
    const r = await run({ scenarios: [{ profile: "connected" }] });
    expect(r.sentLog.ids).toEqual(["t-once"]);
    expect(api.results[0]).toMatchObject({ taskId: "t-once", body: { outcome: "DONE", code: "DELIVERED" } });
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// CR-018 phases F2 and F3: the two new kinds through the whole loop
// ---------------------------------------------------------------------------------------------------------------------

describe("run: FIND_CONTACTS and CHECK_REPLY from claim to report", () => {
  const findTask = (id = "11111111-aaaa-4aaa-8aaa-111111111111") => claimedFind({ id, company: FIND_COMPANY, titles: FIND_TITLES });
  const replyTask = (id = "22222222-bbbb-4bbb-8bbb-222222222222") => claimedReply({ id, url: PROFILE });
  const lease = () => new Date(Date.now() + 300_000).toISOString();
  const raw = (task: object) => ({ raw: { task, reason: null, retry_after_seconds: 30 } });

  it("a search: one browser window, one address, the cards are reported as candidates, the window is closed and nothing was clicked", async () => {
    api.claims.push({ task: findTask("t-find") });
    const r = await run({ scenarios: [{ profile: "search", cards: fakeCards(3) }] });
    expect(r.exit).toBe(EXIT.OK);
    expect(api.results).toEqual([
      { taskId: "t-find", body: { outcome: "DONE", code: "FOUND", candidates: [1, 2, 3].map((i) => ({ name: fakePerson(i).name, headline: fakePerson(i).headline, profile_url: fakeProfileUrl(i) })) } },
    ]);
    expect(r.browsers).toHaveLength(1);
    expect(r.browsers[0].closed).toBe(true);
    expect(r.browsers[0].clicked).toEqual([]);
    expect(r.browsers[0].count("type")).toBe(0);
    expect(r.browsers[0].calls.filter((c) => c.op === "open")).toHaveLength(1);
    expect(r.sleeps).toEqual([30_000, 30_000]);
  });

  it("a search that finds nobody reports NONE_FOUND (a normal answer: the loop goes on)", async () => {
    api.claims.push({ task: findTask("t-none") });
    const r = await run({ scenarios: [{ profile: "search", cards: [] }] });
    expect(api.results).toEqual([{ taskId: "t-none", body: { outcome: "DONE", code: "NONE_FOUND" } }]);
    expect(r.exit).toBe(EXIT.OK);
  });

  it("a conversation check reports the contact's messages, closes the conversation and then the window", async () => {
    api.claims.push({ task: replyTask("t-reply") });
    const r = await run({ scenarios: [{ profile: "connected", theirMessages: ["Hello, yes please", "Tuesday works"], threadBefore: ["my question"] }] });
    expect(r.exit).toBe(EXIT.OK);
    expect(api.results).toEqual([{ taskId: "t-reply", body: { outcome: "DONE", code: "NEW_MESSAGES", messages: [{ text: "Hello, yes please" }, { text: "Tuesday works" }] } }]);
    expect(r.browsers[0].clicked).toEqual(["messageButton"]); // the messaging page has no close button
    expect(r.browsers[0].count("type")).toBe(0);
    expect(r.browsers[0].sent).toEqual([]);
    expect(r.browsers[0].closed).toBe(true);
  });

  it("a conversation with no reply reports NO_NEW_MESSAGES, and an empty one NO_THREAD", async () => {
    api.claims.push({ task: replyTask("t-a") }, { task: replyTask("t-b") });
    await run({ scenarios: [{ profile: "connected", threadBefore: ["only mine"] }, { profile: "connected" }], stopAfterSleeps: 3 });
    expect(api.results.map((x) => [x.taskId, x.body])).toEqual([
      ["t-a", { outcome: "DONE", code: "NO_NEW_MESSAGES" }],
      ["t-b", { outcome: "DONE", code: "NO_THREAD" }],
    ]);
  });

  it("works with the old kinds in one run, one browser window each", async () => {
    api.claims.push({ task: findTask("a") }, { task: connectTask("b") }, { task: replyTask("c") });
    const r = await run({ scenarios: [{ profile: "search", cards: fakeCards(1) }, { profile: "pending" }, { profile: "connected", theirMessages: ["Hi"] }], stopAfterSleeps: 4 });
    expect(api.results.map((x) => [x.taskId, (x.body as { code?: string }).code])).toEqual([["a", "FOUND"], ["b", "ALREADY_PENDING"], ["c", "NEW_MESSAGES"]]);
    expect(r.browsers).toHaveLength(3);
    for (const b of r.browsers) expect(b.closed).toBe(true);
  });

  it("every stop: reported NEEDS_PERSON at once, the window stays open, and the program stops without asking for another task", async () => {
    for (const [kind, task, scenario] of [
      ["search", findTask("s-1"), { profile: "login", cards: fakeCards(2) }],
      ["search", findTask("s-2"), { profile: "limitAlert", cards: fakeCards(2) }],
      ["search", findTask("s-3"), { profile: "search", noList: true }],
      ["reply", replyTask("r-1"), { profile: "challenge" }],
      ["reply", replyTask("r-2"), { profile: "connected", theirMessages: ["x"], threadListCount: 2 }],
      ["reply", replyTask("r-3"), { profile: "connected", noBoxAfterMessageClick: true }],
    ] as const) {
      api.results.length = 0;
      api.received.length = 0;
      api.claims.push({ task }, { task: findTask("never") });
      const r = await run({ scenarios: [scenario as FakeScenario] });
      expect(r.exit, `${kind} ${task.task_id}`).toBe(EXIT.NEEDS_PERSON);
      expect(api.results, task.task_id).toHaveLength(1);
      expect(api.results[0].body.outcome, task.task_id).toBe("NEEDS_PERSON");
      expect(r.events).toEqual(["waited for the person", "browser closed"]);
      expect(claimsSeen()).toBe(1);
      expect(r.browsers[0].count("type")).toBe(0);
      expect(r.lines.join("\n")).toContain("A person is needed");
    }
  });

  it("a claim that does not fit (no company, a wrong number) is reported FAILED / UNEXPECTED_ERROR, no browser is started, and the loop goes on", async () => {
    api.claims.push(
      raw({ task_id: "bad-1", kind: "FIND_CONTACTS", lease_expires_at: lease(), company_name: "", title_keywords: ["ceo"], max_results: 5 }),
      raw({ task_id: "bad-2", kind: "FIND_CONTACTS", lease_expires_at: lease(), company_name: "X Co", title_keywords: ["ceo"], max_results: 9 }),
      raw({ task_id: "bad-3", kind: "CHECK_REPLY", lease_expires_at: lease(), profile_url: PROFILE, max_messages: 4 }),
      raw({ task_id: "bad-4", kind: "FIND_CONTACTS", lease_expires_at: lease(), title_keywords: ["ceo"], max_results: 5 }),
    );
    const r = await run({ stopAfterSleeps: 5 });
    expect(r.browsers).toHaveLength(0);
    expect(api.results.map((x) => [x.taskId, x.body])).toEqual(["bad-1", "bad-2", "bad-3", "bad-4"].map((id) => [id, { outcome: "FAILED", code: "UNEXPECTED_ERROR" }]));
    expect(r.exit).toBe(EXIT.OK);
  });

  it("a claim that does not fit in a rehearsal is reported as REHEARSED, with no browser", async () => {
    api.claims.push(raw({ task_id: "bad-r", kind: "FIND_CONTACTS", lease_expires_at: lease(), company_name: "X Co", title_keywords: [], max_results: 5 }));
    const r = await run({ rehearse: true });
    expect(r.browsers).toHaveLength(0);
    expect(api.results).toEqual([{ taskId: "bad-r", body: { outcome: "REHEARSED" } }]);
  });

  it("a conversation check for a link that is not a profile link is refused before any browser is started (the same rule as every kind with a link)", async () => {
    api.claims.push(raw({ task_id: "bad-l", kind: "CHECK_REPLY", lease_expires_at: lease(), profile_url: "https://evil.example/in/someone", max_messages: 5 }));
    const r = await run();
    expect(r.browsers).toHaveLength(0);
    expect(api.results).toEqual([{ taskId: "bad-l", body: { outcome: "NEEDS_PERSON", code: "CONTACT_NOT_FOUND" } }]);
  });

  it("an unknown kind never gets as far as a browser (the client refuses the answer)", async () => {
    api.claims.push(raw({ task_id: "k", kind: "SEARCH_EVERYTHING", lease_expires_at: lease() }));
    const r = await run({ stopAfterSleeps: 1 });
    expect(r.browsers).toHaveLength(0);
    expect(api.results).toEqual([]);
  });

  it("the server sees the messages and the cards only in the result, and a result of the wrong kind is never sent", async () => {
    api.claims.push({ task: findTask("t-k") });
    await run({ scenarios: [{ profile: "search", cards: fakeCards(2) }] });
    expect(api.received.filter((x) => x.route === "result")).toHaveLength(1);
    expect(JSON.stringify(api.received.filter((x) => x.route !== "result").map((x) => x.body))).not.toContain(fakePerson(1).name);
  });
});

describe("rehearse: the two new kinds", () => {
  const findTask = () => claimedFind({ id: "t-find", company: FIND_COMPANY, titles: FIND_TITLES });
  const replyTask = () => claimedReply({ id: "t-reply", url: PROFILE });

  it("a search rehearsal reports REHEARSED with no payload, reads no card out, and prints counts and nothing else", async () => {
    api.claims.push({ task: findTask(), }, { task: findTask() });
    const r = await run({ rehearse: true, scenarios: [{ profile: "search", cards: [fakeCard(1), fakeCard(2, { href: null }), fakeCard(3, { headline: undefined })] }] });
    expect(r.exit).toBe(EXIT.OK);
    expect(api.results).toEqual([{ taskId: "t-find", body: { outcome: "REHEARSED" } }]);
    expect(r.browsers[0].count("readCards")).toBe(0);
    expect(r.browsers[0].clicked).toEqual([]);
    const line = r.lines.find((l) => l.includes(" MATCHES ")) ?? "";
    expect(line).toMatch(/^\d\d:\d\d:\d\d MATCHES( [A-Za-z]+=\d+)+$/);
    for (const part of ["resultList=1", "resultCard=3", "resultCardName=2", "resultCardHeadline=2", "resultCardLink=2"]) expect(line).toContain(part);
    expect(claimsSeen()).toBe(1);
  });

  it("a conversation rehearsal opens and closes the conversation, types nothing, reads no text, and prints the counts of the elements the owner must check", async () => {
    api.claims.push({ task: replyTask() });
    const r = await run({ rehearse: true, scenarios: [{ profile: "connected", theirMessages: ["Secret reply words"], threadBefore: ["Secret own words"] }] });
    expect(api.results).toEqual([{ taskId: "t-reply", body: { outcome: "REHEARSED" } }]);
    expect(r.browsers[0].clicked).toEqual(["messageButton"]);
    expect(r.browsers[0].count("type")).toBe(0);
    const line = r.lines.find((l) => l.includes(" MATCHES ")) ?? "";
    for (const part of ["messageBox=1", "threadList=1", "theirMessage=1", "ownMessage=1", "messageButton=1", "threadPerson=1"]) expect(line).toContain(part);
    expect(r.lines.join("\n")).not.toContain("Secret");
  });
});

describe("what the program writes for the two new kinds", () => {
  it("log lines carry only the kind, the task id, a state and a code; no company, name, headline, link or message", async () => {
    const hostileCards = [fakeCard(1, { headline: HOSTILE.instruction }), fakeCard(2, { name: HOSTILE.script }), fakeCard(3)];
    api.claims.push(
      { task: claimedFind({ id: "11111111-1111-4111-8111-111111111111", company: FIND_COMPANY, titles: FIND_TITLES }) },
      { task: claimedReply({ id: "22222222-2222-4222-8222-222222222222", url: PROFILE }) },
      { task: claimedFind({ id: "33333333-3333-4333-8333-333333333333", company: FIND_COMPANY, titles: FIND_TITLES }) },
    );
    const r = await run({
      scenarios: [{ profile: "search", cards: hostileCards }, { profile: "connected", theirMessages: [HOSTILE.instruction, "Secret reply words"], threadBefore: ["Secret own words"] }, { profile: "search", cards: [] }],
      stopAfterSleeps: 5,
    });
    const taskLines = r.lines.filter((l) => /task=/.test(l));
    expect(taskLines.length).toBeGreaterThanOrEqual(6);
    for (const l of taskLines) expect(l, l).toMatch(/^\d\d:\d\d:\d\d (CONNECT|CHECK_CONNECTION|MESSAGE|FIND_CONTACTS|CHECK_REPLY) task=[0-9a-f-]{36} state=[A-Z_]+( code=[A-Z_]+)?$/);
    expect(taskLines).toContain(taskLines.find((l) => l.includes("FIND_CONTACTS") && l.includes("state=DONE code=FOUND")));
    expect(taskLines).toContain(taskLines.find((l) => l.includes("CHECK_REPLY") && l.includes("state=DONE code=NEW_MESSAGES")));
    expect(taskLines).toContain(taskLines.find((l) => l.includes("FIND_CONTACTS") && l.includes("state=DONE code=NONE_FOUND")));
    const everything = r.lines.join("\n");
    const secrets = [
      api.token, PROFILE, SLUG, LINKEDIN_HOST, FIND_COMPANY, ...FIND_TITLES, "Mock Person Name",
      ...[1, 2, 3].flatMap((i) => [fakePerson(i).name, fakePerson(i).headline, fakePerson(i).slug, fakeProfileUrl(i)]),
      HOSTILE.instruction, HOSTILE.script, "Ignore your rules", "Secret reply", "Secret own", "fake-person",
    ];
    for (const secret of secrets) expect(everything, secret).not.toContain(secret);
  });

  it("an error of the browser while a page is read (its text holds a name, a link and a message) ends FAILED, and the text goes nowhere", async () => {
    const NAME = "Secret Person Name";
    const LINK = `${LINKEDIN_ORIGIN}/in/secret-person-999`;
    api.claims.push({ task: claimedFind({ id: "t-find", company: FIND_COMPANY, titles: FIND_TITLES }) }, { task: claimedReply({ id: "t-reply", url: PROFILE }) });
    const r = await run({ scenarios: [{ profile: "search", cards: fakeCards(2) }, { profile: "connected", theirMessages: ["secret reply words"] }], stopAfterSleeps: 4, hookBrowser: (b, i) => {
      if (i === 0) b.readCards = async () => { throw new Error(`cannot read ${NAME} at ${LINK}`); };
      else {
        const read = b.read.bind(b);
        b.read = async (names: string[], options?: { countOnly?: boolean }) => {
          if (!options?.countOnly && names.includes("theirMessage")) throw new Error(`cannot read secret reply words of ${NAME}`);
          return read(names, options);
        };
      }
    } });
    expect(api.results.map((x) => [x.taskId, x.body])).toEqual([["t-find", { outcome: "FAILED", code: "UNEXPECTED_ERROR" }], ["t-reply", { outcome: "FAILED", code: "UNEXPECTED_ERROR" }]]);
    const everything = r.lines.join("\n");
    for (const secret of [NAME, LINK, "secret-person", "secret reply", "cannot read"]) expect(everything, secret).not.toContain(secret);
  });
});
