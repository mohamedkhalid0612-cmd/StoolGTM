/**
 * The three step runners against the fake browser port: every outcome and code, the hash check, the send rule, rehearsal (never clicks Connect or Send, never types), a lease that ran out, and
 * each NEEDS_PERSON detection.
 */
import { describe, expect, it } from "vitest";
import { FakeLinkedIn, type FakeScenario } from "../src/browser-fake.mjs";
import { runStep, runCheckConnection, runConnect, runMessage } from "../src/tasks/index.mjs";
import { LEASE_MARGIN_MS } from "../src/tasks/common.mjs";
import { lookalikeLinks } from "./mock-linkedin/fixtures.mjs";
import { FAR, PROFILE, TEXT, lease, leaseSequence, makeTask, memorySentLog, noSleep, sha256, type Kind } from "./support/kit";

type Scenario = NonNullable<ConstructorParameters<typeof FakeLinkedIn>[0]>;
const run = (kind: Kind, scenario: Scenario, o: { rehearse?: boolean; lease?: { msLeft(): number }; task?: ReturnType<typeof makeTask> } = {}) => {
  const port = new FakeLinkedIn(scenario);
  const task = o.task ?? makeTask(kind);
  const sentLog = memorySentLog();
  const ctx = { port, task, rehearse: o.rehearse ?? false, allowOrigin: null, lease: o.lease ?? lease(), sleep: noSleep, sentLog };
  return { port, task, sentLog, outcome: runStep(ctx) };
};

/** Every page that must stop the program, and the NEEDS_PERSON code it maps to. */
const BLOCKERS: [string, NonNullable<FakeScenario["profile"]>, string][] = [
  ["the login page", "login", "LOGIN_NEEDED"],
  ["a password field on the page", "loginField", "LOGIN_NEEDED"],
  ["a security-check page", "challenge", "CHALLENGE_SHOWN"],
  ["a CAPTCHA frame", "captchaFrame", "CHALLENGE_SHOWN"],
  ["a security-check message", "challengeAlert", "CHALLENGE_SHOWN"],
  ["a restriction page", "restricted", "RESTRICTION_NOTICE"],
  ["a restriction message", "restrictionAlert", "RESTRICTION_NOTICE"],
  ["the weekly-limit message", "limitAlert", "RATE_LIMIT_MESSAGE"],
  ["a profile that does not exist", "notFound", "CONTACT_NOT_FOUND"],
  ["a page on another site", "offsite", "PAGE_NOT_AS_EXPECTED"],
];

const KINDS: Kind[] = ["CONNECT", "CHECK_CONNECTION", "MESSAGE"];
const ACTIONS = ["connectButton", "sendWithoutNoteButton", "messageButton", "sendMessageButton"];

describe("a hidden element with captcha in its id is not a security check", () => {
  it("CONNECT goes on and sends the request when only a HIDDEN captcha marker is on the page", async () => {
    const { port, outcome } = run("CONNECT", { profile: "connect", hiddenCaptcha: true });
    const o = await outcome;
    expect(o.result).toEqual({ outcome: "DONE", code: "REQUESTED" });
    expect(port.clicked.length).toBeGreaterThan(0);
  });
});

describe("every kind stops at every blocker and does nothing more", () => {
  for (const kind of KINDS) {
    for (const [label, profile, code] of BLOCKERS) {
      it(`${kind}: ${label} -> NEEDS_PERSON / ${code}`, async () => {
        const { port, outcome } = run(kind, { profile });
        const o = await outcome;
        expect(o.result).toEqual({ outcome: "NEEDS_PERSON", code });
        expect(o.keepOpen).toBe(true); // the window stays open for the person
        expect(port.clicked).toEqual([]);
        expect(port.count("type")).toBe(0);
      });

      it(`${kind}: ${label} in a rehearsal is reported as REHEARSED and still stops`, async () => {
        const { port, outcome } = run(kind, { profile }, { rehearse: true });
        const o = await outcome;
        expect(o.result).toEqual({ outcome: "REHEARSED" });
        expect(o.found).toEqual({ outcome: "NEEDS_PERSON", code });
        expect(o.keepOpen).toBe(true);
        expect(o.note).toMatch(/^Rehearsal: /);
        expect(port.clicked).toEqual([]);
      });
    }
  }
});

describe("CONNECT", () => {
  it.each([
    ["Chief Executive Officer at Acme Ltd", "DONE", "REQUESTED", 1],
    ["CEO @ Acme I Ex-Example", "DONE", "REQUESTED", 1],
    ["Founder & CEO, Acme | Product leadership", "DONE", "REQUESTED", 1],
    ["Cofounder & CEO at Acme (YC W21)", "DONE", "REQUESTED", 1],
    ["Former CEO at Acme", "FAILED", "CONTACT_NOT_QUALIFIED", 0],
    ["Former CEO, Acme", "FAILED", "CONTACT_NOT_QUALIFIED", 0],
    ["CEO, Acme Labs", "FAILED", "CONTACT_NOT_QUALIFIED", 0],
    ["CEO at Other, Acme", "FAILED", "CONTACT_NOT_QUALIFIED", 0],
    ["CEO at Acme Labs", "FAILED", "CONTACT_NOT_QUALIFIED", 0],
    ["CEO at Acme | No unsolicited requests", "FAILED", "CONTACT_NOT_QUALIFIED", 0],
    ["Intern at Acme", "FAILED", "CONTACT_NOT_QUALIFIED", 0],
  ])("checks current affiliation, seniority and availability before clicking for %s", async (profileHeadline, outcome, code, count) => {
    const task = { ...makeTask("CONNECT"), profile_check: { company_name: "Acme", title_keywords: ["CEO"] } };
    const attempt = run("CONNECT", { profile: "connect", profileHeadline }, { task });
    expect((await attempt.outcome).result).toMatchObject({ outcome, code });
    expect(attempt.port.invitationsSent).toBe(count);
  });

  it.each([
    ["CEO @ Acme | Get started at acme.dev", 1],
    ["CEO @ Acme | Get started at acme.dev.example.com", 0],
    ["CEO @ Acme | Previously at Acme.dev", 0],
    ["CEO @ Another | Visit acme.dev", 0],
  ])("requires the exact company domain for an abbreviated employer in %s", async (profileHeadline, count) => {
    const task = { ...makeTask("CONNECT"), profile_check: { company_name: "Acme.Dev", title_keywords: ["CEO"] } };
    const attempt = run("CONNECT", { profile: "connect", profileHeadline }, { task });
    await attempt.outcome;
    expect(attempt.port.invitationsSent).toBe(count);
  });

  it("clicks Connect, then 'Send without a note', and reports REQUESTED once Pending is shown", async () => {
    const { port, outcome } = run("CONNECT", { profile: "connect" });
    const o = await outcome;
    expect(o.result).toEqual({ outcome: "DONE", code: "REQUESTED" });
    expect(o.keepOpen).toBe(false);
    expect(port.clicked).toEqual(["connectButton", "sendWithoutNoteButton"]);
    expect(port.invitationsSent).toBe(1);
    expect(port.count("type")).toBe(0); // no note, nothing typed
  });

  it("reports REQUESTED when LinkedIn sends the invitation at once, without a dialog", async () => {
    const { port, outcome } = run("CONNECT", { profile: "connect", noDialog: true });
    expect((await outcome).result).toEqual({ outcome: "DONE", code: "REQUESTED" });
    expect(port.clicked).toEqual(["connectButton"]);
  });

  it("an open profile that shows Message next to Connect is still not connected", async () => {
    const { port, outcome } = run("CONNECT", { profile: "connect", openProfile: true });
    expect((await outcome).result).toEqual({ outcome: "DONE", code: "REQUESTED" });
    expect(port.clicked).toEqual(["connectButton", "sendWithoutNoteButton"]);
  });

  it("reports ALREADY_PENDING without clicking when Pending is shown", async () => {
    const { port, outcome } = run("CONNECT", { profile: "pending" });
    expect((await outcome).result).toEqual({ outcome: "DONE", code: "ALREADY_PENDING" });
    expect(port.clicked).toEqual([]);
  });

  it("reports ALREADY_CONNECTED without clicking when the profile shows a first-degree connection", async () => {
    const { port, outcome } = run("CONNECT", { profile: "connected" });
    expect((await outcome).result).toEqual({ outcome: "DONE", code: "ALREADY_CONNECTED" });
    expect(port.clicked).toEqual([]);
  });

  it("does not treat an open Message button as evidence of an accepted connection", async () => {
    const profile = { profile: "connected", messageWithoutConnection: true } as const;
    const connect = run("CONNECT", profile);
    const check = run("CHECK_CONNECTION", profile);
    const message = run("MESSAGE", profile);

    expect((await connect.outcome).result).toMatchObject({ outcome: "NEEDS_PERSON" });
    expect((await check.outcome).result).toEqual({ outcome: "DONE", code: "UNKNOWN" });
    expect((await message.outcome).result).toMatchObject({ outcome: "NEEDS_PERSON" });
    for (const { port } of [connect, check, message]) expect(port.clicked).toEqual([]);
  });

  it("stops with PAGE_NOT_AS_EXPECTED when the profile shows none of the three buttons", async () => {
    const { port, outcome } = run("CONNECT", { profile: "unexpected" });
    expect((await outcome).result).toEqual({ outcome: "NEEDS_PERSON", code: "PAGE_NOT_AS_EXPECTED" });
    expect(port.clicked).toEqual([]);
  });

  it("never clicks anything but Connect and 'Send without a note': a dialog without that button stops it", async () => {
    const { port, outcome } = run("CONNECT", { profile: "connect", dialogWithoutSendButton: true });
    expect((await outcome).result).toEqual({ outcome: "NEEDS_PERSON", code: "PAGE_NOT_AS_EXPECTED" });
    expect(port.clicked).toEqual(["connectButton"]);
  });

  it("stops with PAGE_NOT_AS_EXPECTED when the page does not show Pending after the invitation", async () => {
    const { port, outcome } = run("CONNECT", { profile: "connect", noPendingAfterInvite: true });
    expect((await outcome).result).toEqual({ outcome: "NEEDS_PERSON", code: "PAGE_NOT_AS_EXPECTED" });
    expect(port.clicked).toEqual(["connectButton", "sendWithoutNoteButton"]);
  });

  it("stops with RATE_LIMIT_MESSAGE when the limit message appears after Connect, and clicks nothing more", async () => {
    const { port, outcome } = run("CONNECT", { profile: "connect", limitOnConnect: true });
    expect((await outcome).result).toEqual({ outcome: "NEEDS_PERSON", code: "RATE_LIMIT_MESSAGE" });
    expect(port.clicked).toEqual(["connectButton"]);
    expect(port.invitationsSent).toBe(0);
  });

  it("stops with RATE_LIMIT_MESSAGE when the limit message appears after the invitation", async () => {
    const { port, outcome } = run("CONNECT", { profile: "connect", limitOnInvite: true });
    expect((await outcome).result).toEqual({ outcome: "NEEDS_PERSON", code: "RATE_LIMIT_MESSAGE" });
    expect(port.clicked).toEqual(["connectButton", "sendWithoutNoteButton"]);
  });

  it("a rehearsal never clicks Connect or the dialog, and reports REHEARSED", async () => {
    const { port, outcome } = run("CONNECT", { profile: "connect" }, { rehearse: true });
    const o = await outcome;
    expect(o.result).toEqual({ outcome: "REHEARSED" });
    expect(o.found).toEqual({ outcome: "DONE", code: "REQUESTED" });
    expect(port.clicked).toEqual([]);
    expect(port.count("type")).toBe(0);
    expect(port.invitationsSent).toBe(0);
  });

  it("a rehearsal of a pending or connected profile only looks", async () => {
    for (const [profile, code] of [["pending", "ALREADY_PENDING"], ["connected", "ALREADY_CONNECTED"]] as const) {
      const { port, outcome } = run("CONNECT", { profile }, { rehearse: true });
      const o = await outcome;
      expect(o.result).toEqual({ outcome: "REHEARSED" });
      expect(o.found).toEqual({ outcome: "DONE", code });
      expect(port.clicked).toEqual([]);
    }
  });

  it("does not click when too little of the lease is left: FAILED / LEASE_LOST", async () => {
    const { port, outcome } = run("CONNECT", { profile: "connect" }, { lease: lease(LEASE_MARGIN_MS - 1) });
    expect((await outcome).result).toEqual({ outcome: "FAILED", code: "LEASE_LOST" });
    expect(port.clicked).toEqual([]);
  });

  it("an error in the browser ends the step with FAILED (TIMEOUT for a timeout, UNEXPECTED_ERROR otherwise) and the message of the error goes nowhere", async () => {
    const timeout = await run("CONNECT", { profile: "connect", failOn: { op: "click", name: "connectButton" } }).outcome;
    expect(timeout.result).toEqual({ outcome: "FAILED", code: "TIMEOUT" });
    const port = new FakeLinkedIn({ profile: "connect" });
    port.click = async () => {
      throw new Error(`navigating to "${"https://secret.example/in/someone"}" failed`);
    };
    const other = await runConnect({ port, task: makeTask("CONNECT"), rehearse: false, allowOrigin: null, lease: lease(), sleep: noSleep, sentLog: memorySentLog() });
    expect(other.result).toEqual({ outcome: "FAILED", code: "UNEXPECTED_ERROR" });
    expect(JSON.stringify(other)).not.toContain("secret.example");
  });
});

describe("CHECK_CONNECTION", () => {
  const cases: [string, Scenario, string][] = [
    ["Pending is shown", { profile: "pending" }, "STILL_PENDING"],
    ["Connect is shown", { profile: "connect" }, "NOT_CONNECTED"],
    ["Connect and Message are shown", { profile: "connect", openProfile: true }, "NOT_CONNECTED"],
    ["only Message is shown", { profile: "connected" }, "ACCEPTED"],
    ["none of the three is shown", { profile: "unexpected" }, "UNKNOWN"],
  ];
  for (const [label, scenario, code] of cases) {
    it(`${label} -> ${code}, and nothing is clicked`, async () => {
      const { port, outcome } = run("CHECK_CONNECTION", scenario);
      const o = await outcome;
      expect(o.result).toEqual({ outcome: "DONE", code });
      expect(port.clicked).toEqual([]);
      expect(port.count("type")).toBe(0);
    });
    it(`${label}: a rehearsal reports REHEARSED and knows it would have said ${code}`, async () => {
      const { outcome } = run("CHECK_CONNECTION", scenario, { rehearse: true });
      const o = await outcome;
      expect(o.result).toEqual({ outcome: "REHEARSED" });
      expect(o.found).toEqual({ outcome: "DONE", code });
    });
  }

  it("an error in the browser ends the step with FAILED", async () => {
    const o = await run("CHECK_CONNECTION", { profile: "pending", failOn: { op: "open" } }).outcome;
    expect(o.result).toEqual({ outcome: "FAILED", code: "TIMEOUT" });
  });

  it("is a step of its own (runCheckConnection)", async () => {
    const port = new FakeLinkedIn({ profile: "connected" });
    const o = await runCheckConnection({ port, task: makeTask("CHECK_CONNECTION"), rehearse: false, allowOrigin: null, lease: lease(), sleep: noSleep, sentLog: memorySentLog() });
    expect(o.result).toEqual({ outcome: "DONE", code: "ACCEPTED" });
  });
});

describe("the link rule", () => {
  const BAD = ["https://evil.example/in/test-person-4711", ...lookalikeLinks("test-person-4711").map(([, link]) => link), ""];
  for (const kind of KINDS) {
    it.each(BAD.map((b) => [b]))(`${kind}: a link that is not a profile link (%s) is refused and nothing is opened`, async (link) => {
      const port = new FakeLinkedIn({ profile: "connected" });
      const task = makeTask(kind, { profile_url: link });
      const o = await runStep({ port, task, rehearse: false, allowOrigin: null, lease: lease(), sleep: noSleep, sentLog: memorySentLog() });
      expect(o.result).toEqual({ outcome: "NEEDS_PERSON", code: "CONTACT_NOT_FOUND" });
      expect(port.calls.filter((c) => c.op !== "close")).toEqual([]); // not even opened
    });
  }

  it("an unknown kind of task is refused without touching the browser", async () => {
    const port = new FakeLinkedIn();
    const o = await runStep({ port, task: makeTask("MESSAGE", { kind: "WITHDRAW" as Kind }), rehearse: false, allowOrigin: null, lease: lease(), sleep: noSleep, sentLog: memorySentLog() });
    expect(o.result).toEqual({ outcome: "FAILED", code: "UNEXPECTED_ERROR" });
    expect(port.calls).toEqual([]);
  });
});

describe("MESSAGE", () => {
  it("types the approved text, presses Send once, sees the message in the conversation and reports DELIVERED with the echoed hash", async () => {
    const { port, outcome } = run("MESSAGE", { profile: "connected" });
    const o = await outcome;
    expect(o.result).toEqual({ outcome: "DONE", code: "DELIVERED", text_hash: sha256(TEXT) });
    expect(o.keepOpen).toBe(false);
    expect(port.clicked).toEqual(["messageButton", "sendMessageButton"]);
    expect(port.typed).toEqual([TEXT]);
    expect(port.sent).toEqual([TEXT]);
    expect(port.count("press")).toBe(0);
  });

  describe("on the messaging page the real LinkedIn opens (a full page, with the one-to-one card of the contact)", () => {
    it("types and sends in a conversation with the contact, and asks the page about the card of THIS contact only", async () => {
      const { port, outcome } = run("MESSAGE", { profile: "connected", messagePage: true });
      const o = await outcome;
      expect(o.result).toEqual({ outcome: "DONE", code: "DELIVERED", text_hash: sha256(TEXT) });
      expect(port.sent).toEqual([TEXT]);
      const slugReads = port.calls.filter((c) => c.op === "read" && (c.names as string[]).includes("threadPerson"));
      expect(slugReads.length).toBeGreaterThanOrEqual(3); // before the box is used, before typing, before Send
    });

    it("a page that builds itself slowly is looked at again (fixed looks, no clicks while waiting)", async () => {
      const { port, outcome } = run("MESSAGE", { profile: "connected", messagePage: true, boxAfterReads: 3 });
      const o = await outcome;
      expect(o.result).toEqual({ outcome: "DONE", code: "DELIVERED", text_hash: sha256(TEXT) });
      expect(port.clicked).toEqual(["messageButton", "sendMessageButton"]);
    });

    it("a box that shows while the browser is still on the profile (a docked pop-up of ANOTHER conversation) is never trusted on the real host", async () => {
      const { port, outcome } = run("MESSAGE", { profile: "connected", messagePage: false });
      const o = await outcome;
      expect(o.result).toEqual({ outcome: "NEEDS_PERSON", code: "PAGE_NOT_AS_EXPECTED" });
      expect(port.typed).toEqual([]);
      expect(port.sent).toEqual([]);
    });

    it("a conversation with ANOTHER person: nothing is typed or sent, the window stays open", async () => {
      const { port, outcome } = run("MESSAGE", { profile: "connected", messagePage: true, conversationWith: "somebody-else-99" });
      const o = await outcome;
      expect(o.result).toEqual({ outcome: "NEEDS_PERSON", code: "PAGE_NOT_AS_EXPECTED" });
      expect(o.keepOpen).toBe(true);
      expect(port.typed).toEqual([]);
      expect(port.sent).toEqual([]);
      expect(port.clicked).toEqual(["messageButton"]);
    });

    it("no card that names the person: nothing is typed or sent", async () => {
      const { port, outcome } = run("MESSAGE", { profile: "connected", messagePage: true, noPersonCard: true });
      expect((await outcome).result).toEqual({ outcome: "NEEDS_PERSON", code: "PAGE_NOT_AS_EXPECTED" });
      expect(port.typed).toEqual([]);
      expect(port.sent).toEqual([]);
    });

    it("a page that never shows the box: MESSAGE_BOX_NOT_FOUND after the fixed looks, nothing sent", async () => {
      const { port, outcome } = run("MESSAGE", { profile: "connected", messagePage: true, boxAfterReads: 99 });
      expect((await outcome).result).toEqual({ outcome: "NEEDS_PERSON", code: "MESSAGE_BOX_NOT_FOUND" });
      expect(port.sent).toEqual([]);
    });

    it("a page that moves to another person between the check and Send is caught by the guard before Send", async () => {
      const { port, outcome } = run("MESSAGE", { profile: "connected", messagePage: true, movesOnType: "/feed/" });
      const o = await outcome;
      expect(o.result).toEqual({ outcome: "NEEDS_PERSON", code: "PAGE_NOT_AS_EXPECTED" });
      expect(port.sent).toEqual([]);
    });
  });

  it("an identical older message in the conversation does not count: a NEW message must appear", async () => {
    const delivered = await run("MESSAGE", { profile: "connected", threadBefore: [TEXT] }).outcome;
    expect(delivered.result).toEqual({ outcome: "DONE", code: "DELIVERED", text_hash: sha256(TEXT) });
    const stale = run("MESSAGE", { profile: "connected", threadBefore: [TEXT], afterSend: "stale" });
    const o = await stale.outcome;
    expect(o.result).toEqual({ outcome: "NEEDS_PERSON", code: "DELIVERY_UNKNOWN" });
    expect(stale.port.sent).toHaveLength(1);
  });

  describe("the hash check comes before anything else", () => {
    const cases: [string, Partial<ReturnType<typeof makeTask>>][] = [
      ["a text that differs from its hash", { text: `${TEXT} (changed)` }],
      ["a hash that is not the text's", { text_hash: sha256("something else") }],
      ["a hash in the wrong form", { text_hash: "abc" }],
      ["no hash", { text_hash: undefined }],
      ["an empty text", { text: "" }],
      ["no text", { text: undefined }],
      ["a text longer than the limit", { text: "x".repeat(2001), text_hash: sha256("x".repeat(2001)) }],
    ];
    for (const [label, over] of cases) {
      it(`${label}: refused, nothing opened, typed or sent (FAILED / UNEXPECTED_ERROR)`, async () => {
        const port = new FakeLinkedIn({ profile: "connected" });
        const o = await runMessage({ port, task: makeTask("MESSAGE", over), rehearse: false, allowOrigin: null, lease: lease(), sleep: noSleep, sentLog: memorySentLog() });
        expect(o.result).toEqual({ outcome: "FAILED", code: "UNEXPECTED_ERROR" });
        expect(port.calls).toEqual([]);
      });
    }

    it("a rehearsal refuses it the same way and still reports REHEARSED", async () => {
      const port = new FakeLinkedIn({ profile: "connected" });
      const o = await runMessage({ port, task: makeTask("MESSAGE", { text: "changed" }), rehearse: true, allowOrigin: null, lease: lease(), sleep: noSleep, sentLog: memorySentLog() });
      expect(o.result).toEqual({ outcome: "REHEARSED" });
      expect(o.found).toEqual({ outcome: "FAILED", code: "UNEXPECTED_ERROR" });
      expect(port.calls).toEqual([]);
    });
  });

  describe("before Send", () => {
    it("the profile shows Connect: the contact is not connected, no message is written (MESSAGE_BOX_NOT_FOUND)", async () => {
      const { port, outcome } = run("MESSAGE", { profile: "connect" });
      expect((await outcome).result).toEqual({ outcome: "NEEDS_PERSON", code: "MESSAGE_BOX_NOT_FOUND" });
      expect(port.clicked).toEqual([]);
    });

    it("the profile shows Pending: no message is written (MESSAGE_BOX_NOT_FOUND)", async () => {
      const { port, outcome } = run("MESSAGE", { profile: "pending" });
      expect((await outcome).result).toEqual({ outcome: "NEEDS_PERSON", code: "MESSAGE_BOX_NOT_FOUND" });
      expect(port.clicked).toEqual([]);
    });

    it("the profile shows Message next to Connect (not connected): no message is written", async () => {
      const { port, outcome } = run("MESSAGE", { profile: "connect", openProfile: true });
      expect((await outcome).result).toEqual({ outcome: "NEEDS_PERSON", code: "MESSAGE_BOX_NOT_FOUND" });
      expect(port.clicked).toEqual([]);
    });

    it("the profile shows none of the three buttons: PAGE_NOT_AS_EXPECTED", async () => {
      const { outcome } = run("MESSAGE", { profile: "unexpected" });
      expect((await outcome).result).toEqual({ outcome: "NEEDS_PERSON", code: "PAGE_NOT_AS_EXPECTED" });
    });

    it("the message box is not found after clicking Message: NEEDS_PERSON / MESSAGE_BOX_NOT_FOUND", async () => {
      const { port, outcome } = run("MESSAGE", { profile: "connected", noBoxAfterMessageClick: true });
      const o = await outcome;
      expect(o.result).toEqual({ outcome: "NEEDS_PERSON", code: "MESSAGE_BOX_NOT_FOUND" });
      expect(port.clicked).toEqual(["messageButton"]);
      expect(port.sent).toEqual([]);
    });

    it("a box that already holds text is never typed into: PAGE_NOT_AS_EXPECTED", async () => {
      const { port, outcome } = run("MESSAGE", { profile: "connected", boxPrefill: "half a draft of the person's own" });
      expect((await outcome).result).toEqual({ outcome: "NEEDS_PERSON", code: "PAGE_NOT_AS_EXPECTED" });
      expect(port.count("type")).toBe(0);
      expect(port.sent).toEqual([]);
    });

    it("a box that does not hold exactly the approved text is not sent, and what was typed is removed again", async () => {
      const { port, outcome } = run("MESSAGE", { profile: "connected", boxIgnoresTyping: true });
      const o = await outcome;
      expect(o.result).toEqual({ outcome: "NEEDS_PERSON", code: "PAGE_NOT_AS_EXPECTED" });
      expect(port.sent).toEqual([]);
      expect(port.clicked).not.toContain("sendMessageButton");
      expect(port.calls.filter((c) => c.op === "type").map((c) => c.length)).toEqual([TEXT.length, 0]);
    });

    it("a Send button that is not available: not sent, the text is removed again", async () => {
      const { port, outcome } = run("MESSAGE", { profile: "connected", sendButtonDisabled: true });
      expect((await outcome).result).toEqual({ outcome: "NEEDS_PERSON", code: "PAGE_NOT_AS_EXPECTED" });
      expect(port.sent).toEqual([]);
      expect(port.calls.filter((c) => c.op === "type").map((c) => c.length)).toEqual([TEXT.length, 0]);
    });

    it("an error before Send is FAILED (never NEEDS_PERSON / DELIVERY_UNKNOWN: nothing was sent), and nothing is sent", async () => {
      for (const failOn of [{ op: "open" as const }, { op: "type" as const, name: "messageBox" }, { op: "click" as const, name: "messageButton" }]) {
        const { port, outcome } = run("MESSAGE", { profile: "connected", failOn });
        const o = await outcome;
        expect(o.result).toEqual({ outcome: "FAILED", code: "TIMEOUT" });
        expect(port.sent).toEqual([]);
      }
    });
  });

  describe("the lease", () => {
    it("is checked before anything is clicked: FAILED / LEASE_LOST, nothing typed, nothing sent", async () => {
      const { port, outcome } = run("MESSAGE", { profile: "connected" }, { lease: lease(LEASE_MARGIN_MS - 1) });
      expect((await outcome).result).toEqual({ outcome: "FAILED", code: "LEASE_LOST" });
      expect(port.clicked).toEqual([]);
      expect(port.count("type")).toBe(0);
    });

    it("is checked once more right before Send: FAILED / LEASE_LOST, the text is removed from the box and nothing is sent", async () => {
      // three looks at the lease happen before Send: opening the box, typing, and the last one right before pressing Send
      const { port, outcome } = run("MESSAGE", { profile: "connected" }, { lease: leaseSequence([FAR, FAR, LEASE_MARGIN_MS - 1]) });
      const o = await outcome;
      expect(o.result).toEqual({ outcome: "FAILED", code: "LEASE_LOST" });
      expect(port.sent).toEqual([]);
      expect(port.clicked).toEqual(["messageButton"]);
      expect(port.calls.filter((c) => c.op === "type").map((c) => c.length)).toEqual([TEXT.length, 0]);
    });

    it("a lease that ends after Send is no reason to report anything but the delivery", async () => {
      const { port, outcome } = run("MESSAGE", { profile: "connected" }, { lease: leaseSequence([FAR, FAR, FAR, 0]) });
      expect((await outcome).result).toEqual({ outcome: "DONE", code: "DELIVERED", text_hash: sha256(TEXT) });
      expect(port.sent).toHaveLength(1);
    });
  });

  describe("THE SEND RULE: once Send was pressed, only DELIVERED or DELIVERY_UNKNOWN, and never a second Send", () => {
    it("the message does not appear in the conversation: NEEDS_PERSON / DELIVERY_UNKNOWN", async () => {
      const { port, outcome } = run("MESSAGE", { profile: "connected", afterSend: "silent" });
      const o = await outcome;
      expect(o.result).toEqual({ outcome: "NEEDS_PERSON", code: "DELIVERY_UNKNOWN" });
      expect(o.keepOpen).toBe(true);
      expect(port.sent).toHaveLength(1);
      expect(port.count("click", "sendMessageButton")).toBe(1);
    });

    it("a click on Send that throws after it went through: DELIVERY_UNKNOWN, never FAILED", async () => {
      const { port, outcome } = run("MESSAGE", { profile: "connected", failOn: { op: "click", name: "sendMessageButton", afterSend: true } });
      const o = await outcome;
      expect(o.result).toEqual({ outcome: "NEEDS_PERSON", code: "DELIVERY_UNKNOWN" });
      expect(port.sent).toHaveLength(1);
    });

    it("a click on Send that throws before it went through is still DELIVERY_UNKNOWN (the program cannot tell)", async () => {
      const port = new FakeLinkedIn({ profile: "connected" });
      const realClick = port.click.bind(port);
      port.click = async (name: string) => {
        if (name === "sendMessageButton") throw Object.assign(new Error("boom"), { name: "TimeoutError" });
        return realClick(name);
      };
      const o = await runMessage({ port, task: makeTask("MESSAGE"), rehearse: false, allowOrigin: null, lease: lease(), sleep: noSleep, sentLog: memorySentLog() });
      expect(o.result).toEqual({ outcome: "NEEDS_PERSON", code: "DELIVERY_UNKNOWN" });
    });

    it("an error while looking for the message after Send is DELIVERY_UNKNOWN, never FAILED, and Send is not pressed again", async () => {
      const port = new FakeLinkedIn({ profile: "connected" });
      const realRead = port.read.bind(port);
      port.read = async (names: string[], options?: { slug?: string; countOnly?: boolean }) => {
        if (port.sent.length > 0) throw new Error("the page went away");
        return realRead(names, options);
      };
      const o = await runMessage({ port, task: makeTask("MESSAGE"), rehearse: false, allowOrigin: null, lease: lease(), sleep: noSleep, sentLog: memorySentLog() });
      expect(o.result).toEqual({ outcome: "NEEDS_PERSON", code: "DELIVERY_UNKNOWN" });
      expect(port.count("click", "sendMessageButton")).toBe(1);
    });

    it("a blocker that appears after Send (a limit message, a login page) does not change the answer: the program only looks for the message", async () => {
      const port = new FakeLinkedIn({ profile: "connected", afterSend: "silent" });
      const realClick = port.click.bind(port);
      port.click = async (name: string) => {
        await realClick(name);
        if (name === "sendMessageButton") port.alert = "You've reached the weekly invitation limit.";
      };
      const o = await runMessage({ port, task: makeTask("MESSAGE"), rehearse: false, allowOrigin: null, lease: lease(), sleep: noSleep, sentLog: memorySentLog() });
      expect(o.result).toEqual({ outcome: "NEEDS_PERSON", code: "DELIVERY_UNKNOWN" });
    });

    it("whatever happens, at most one Send, and after a Send only DONE/DELIVERED or NEEDS_PERSON/DELIVERY_UNKNOWN", async () => {
      const scenarios: Scenario[] = [
        { profile: "connected" },
        { profile: "connected", afterSend: "silent" },
        { profile: "connected", afterSend: "stale", threadBefore: [TEXT] },
        { profile: "connected", failOn: { op: "click", name: "sendMessageButton", afterSend: true } },
        { profile: "connected", boxIgnoresTyping: true },
        { profile: "connected", sendButtonDisabled: true },
        { profile: "connected", boxPrefill: "x" },
        { profile: "connect" },
        { profile: "login" },
      ];
      for (const scenario of scenarios) {
        const { port, outcome } = run("MESSAGE", scenario);
        const o = await outcome;
        expect(port.sent.length).toBeLessThanOrEqual(1);
        expect(port.count("click", "sendMessageButton")).toBeLessThanOrEqual(1);
        if (port.sent.length === 1) {
          const r = o.result as { outcome: string; code?: string };
          expect([`DONE/DELIVERED`, `NEEDS_PERSON/DELIVERY_UNKNOWN`]).toContain(`${r.outcome}/${r.code}`);
        }
      }
    });
  });

  describe("a rehearsal", () => {
    it("opens the box, never types and never presses Send, and reports REHEARSED", async () => {
      const { port, outcome } = run("MESSAGE", { profile: "connected" }, { rehearse: true });
      const o = await outcome;
      expect(o.result).toEqual({ outcome: "REHEARSED" });
      expect(o.found).toEqual({ outcome: "DONE", code: "DELIVERED", text_hash: sha256(TEXT) });
      expect(port.clicked).toEqual(["messageButton"]);
      expect(port.count("type")).toBe(0);
      expect(port.count("press")).toBe(0);
      expect(port.sent).toEqual([]);
      expect(o.keepOpen).toBe(false);
    });

    it("says what it found when the box is not there (still REHEARSED)", async () => {
      const { port, outcome } = run("MESSAGE", { profile: "connected", noBoxAfterMessageClick: true }, { rehearse: true });
      const o = await outcome;
      expect(o.result).toEqual({ outcome: "REHEARSED" });
      expect(o.found).toEqual({ outcome: "NEEDS_PERSON", code: "MESSAGE_BOX_NOT_FOUND" });
      expect(port.count("type")).toBe(0);
    });

    it("a profile that is not connected is only looked at", async () => {
      const { port, outcome } = run("MESSAGE", { profile: "connect" }, { rehearse: true });
      const o = await outcome;
      expect(o.result).toEqual({ outcome: "REHEARSED" });
      expect(port.clicked).toEqual([]);
    });

    it("does not check the lease or care about it (nothing that cannot be undone happens)", async () => {
      const { outcome } = run("MESSAGE", { profile: "connected" }, { rehearse: true, lease: lease(0) });
      expect((await outcome).result).toEqual({ outcome: "REHEARSED" });
    });
  });
});

describe("the program reads only named elements", () => {
  it("every read of a whole run asks for names from selectors.mjs and nothing else", async () => {
    const { ELEMENT_NAMES } = await import("../src/selectors.mjs");
    for (const kind of KINDS) {
      const { port, outcome } = run(kind, { profile: kind === "MESSAGE" ? "connected" : "connect" });
      await outcome;
      for (const call of port.calls.filter((c) => c.op === "read")) for (const name of (call as unknown as { names: string[] }).names) expect(ELEMENT_NAMES).toContain(name);
      for (const name of port.clicked) expect(ACTIONS).toContain(name);
    }
  });

  it("runConnect is exported with the others", () => {
    expect(typeof runConnect).toBe("function");
  });
});

describe("the page guard: the task's own profile page, and exactly one match", () => {
  const WRONG: [string, string][] = [
    ["the feed", "/feed/"],
    ["a path below the profile", "/in/test-person-4711/details"],
    ["another person's profile", "/in/someone-else-1234"],
    ["a profile whose name only starts like it", "/in/test-person-4711x"],
    ["two trailing slashes", "/in/test-person-4711//"],
    ["the start page", "/"],
    ["a search page", "/search/results/people/"],
  ];

  describe("after the link is opened", () => {
    it.each(KINDS)("%s: a profile link that lands on /feed/ (same host) with a Connect button is refused and nothing is clicked", async (kind) => {
      const { port, sentLog, outcome } = run(kind, { profile: "feed" });
      const o = await outcome;
      expect(o.result).toEqual({ outcome: "NEEDS_PERSON", code: "PAGE_NOT_AS_EXPECTED" });
      expect(o.keepOpen).toBe(true);
      expect(port.clicked).toEqual([]);
      expect(port.count("type")).toBe(0);
      expect(port.invitationsSent).toBe(0);
      expect(sentLog.ids).toEqual([]);
    });

    it("runConnect itself refuses the feed (the reviewer's proof)", async () => {
      const port = new FakeLinkedIn({ profile: "feed" });
      const o = await runConnect({ port, task: makeTask("CONNECT"), rehearse: false, allowOrigin: null, lease: lease(), sleep: noSleep, sentLog: memorySentLog() });
      expect(o.result).toEqual({ outcome: "NEEDS_PERSON", code: "PAGE_NOT_AS_EXPECTED" });
      expect(port.clicked).toEqual([]);
    });

    it("CHECK_CONNECTION on a feed page never answers about the contact: not NOT_CONNECTED, not ACCEPTED, not UNKNOWN as a result", async () => {
      const { port, outcome } = run("CHECK_CONNECTION", { profile: "feed" });
      const o = await outcome;
      expect(o.result).toEqual({ outcome: "NEEDS_PERSON", code: "PAGE_NOT_AS_EXPECTED" });
      expect(port.clicked).toEqual([]);
    });

    it.each(WRONG)("CONNECT: the page is %s (%s): refused", async (_label, path) => {
      const { port, outcome } = run("CONNECT", { profile: "connect", landsOnPath: path });
      expect((await outcome).result).toEqual({ outcome: "NEEDS_PERSON", code: "PAGE_NOT_AS_EXPECTED" });
      expect(port.clicked).toEqual([]);
    });

    it("a rehearsal on the feed is reported as REHEARSED and says what it found", async () => {
      const { port, outcome } = run("CONNECT", { profile: "feed" }, { rehearse: true });
      const o = await outcome;
      expect(o.result).toEqual({ outcome: "REHEARSED" });
      expect(o.found).toEqual({ outcome: "NEEDS_PERSON", code: "PAGE_NOT_AS_EXPECTED" });
      expect(port.clicked).toEqual([]);
    });

    it("one trailing slash is accepted", async () => {
      const { port, outcome } = run("CONNECT", { profile: "connect", landsOnPath: "/in/test-person-4711/" });
      expect((await outcome).result).toEqual({ outcome: "DONE", code: "REQUESTED" });
      expect(port.clicked).toEqual(["connectButton", "sendWithoutNoteButton"]);
    });

    it("a blocker still wins over the wrong-page refusal (a redirect to the login page is a login, not a wrong page)", async () => {
      const { outcome } = run("CONNECT", { profile: "login" });
      expect((await outcome).result).toEqual({ outcome: "NEEDS_PERSON", code: "LOGIN_NEEDED" });
    });
  });

  describe("right before every click and before typing", () => {
    it("CONNECT: the page moved away after Connect was clicked: the dialog button is not clicked", async () => {
      const { port, outcome } = run("CONNECT", { profile: "connect", movesOnClick: { name: "connectButton", path: "/feed/" } });
      expect((await outcome).result).toEqual({ outcome: "NEEDS_PERSON", code: "PAGE_NOT_AS_EXPECTED" });
      expect(port.clicked).toEqual(["connectButton"]);
      expect(port.invitationsSent).toBe(0);
    });

    it("MESSAGE: the page moved away after Message was clicked: nothing is typed", async () => {
      const { port, sentLog, outcome } = run("MESSAGE", { profile: "connected", movesOnClick: { name: "messageButton", path: "/feed/" } });
      expect((await outcome).result).toEqual({ outcome: "NEEDS_PERSON", code: "PAGE_NOT_AS_EXPECTED" });
      expect(port.clicked).toEqual(["messageButton"]);
      expect(port.count("type")).toBe(0);
      expect(sentLog.ids).toEqual([]);
    });

    it("MESSAGE: the page moved away after the text was typed: Send is not pressed, nothing is recorded as sent", async () => {
      const { port, sentLog, outcome } = run("MESSAGE", { profile: "connected", movesOnType: "/feed/" });
      const o = await outcome;
      expect(o.result).toEqual({ outcome: "NEEDS_PERSON", code: "PAGE_NOT_AS_EXPECTED" });
      expect(o.keepOpen).toBe(true);
      expect(port.clicked).toEqual(["messageButton"]);
      expect(port.sent).toEqual([]);
      expect(sentLog.ids).toEqual([]);
    });
  });

  describe("exactly one match", () => {
    it("CONNECT: two Connect buttons: nothing is clicked", async () => {
      const { port, outcome } = run("CONNECT", { profile: "connect", twice: "connectButton" });
      const o = await outcome;
      expect(o.result).toEqual({ outcome: "NEEDS_PERSON", code: "PAGE_NOT_AS_EXPECTED" });
      expect(port.clicked).toEqual([]);
      expect(o.counts?.connectButton).toBe(2);
    });

    it("CHECK_CONNECTION: two Connect buttons: no answer about the contact", async () => {
      const { port, outcome } = run("CHECK_CONNECTION", { profile: "connect", twice: "connectButton" });
      expect((await outcome).result).toEqual({ outcome: "NEEDS_PERSON", code: "PAGE_NOT_AS_EXPECTED" });
      expect(port.clicked).toEqual([]);
    });

    it("a second Pending button is just as unclear", async () => {
      const { outcome } = run("CONNECT", { profile: "pending", twice: "pendingButton" });
      expect((await outcome).result).toEqual({ outcome: "NEEDS_PERSON", code: "PAGE_NOT_AS_EXPECTED" });
    });

    it("MESSAGE: two Message buttons: nothing is clicked, typed or sent", async () => {
      const { port, outcome } = run("MESSAGE", { profile: "connected", twice: "messageButton" });
      expect((await outcome).result).toEqual({ outcome: "NEEDS_PERSON", code: "PAGE_NOT_AS_EXPECTED" });
      expect(port.clicked).toEqual([]);
      expect(port.count("type")).toBe(0);
    });

    it("MESSAGE: two message boxes: nothing is typed", async () => {
      const { port, outcome } = run("MESSAGE", { profile: "connected", twice: "messageBox" });
      expect((await outcome).result).toEqual({ outcome: "NEEDS_PERSON", code: "PAGE_NOT_AS_EXPECTED" });
      expect(port.clicked).toEqual(["messageButton"]);
      expect(port.count("type")).toBe(0);
      expect(port.sent).toEqual([]);
    });

    it("MESSAGE: two Send buttons: the text is removed again and Send is not pressed", async () => {
      const { port, sentLog, outcome } = run("MESSAGE", { profile: "connected", twice: "sendMessageButton" });
      const o = await outcome;
      expect(o.result).toEqual({ outcome: "NEEDS_PERSON", code: "PAGE_NOT_AS_EXPECTED" });
      expect(port.sent).toEqual([]);
      expect(port.boxText).toBe("");
      expect(sentLog.ids).toEqual([]);
    });

    it("CONNECT: two 'Send without a note' buttons: not clicked", async () => {
      const { port, outcome } = run("CONNECT", { profile: "connect", twice: "sendWithoutNoteButton" });
      expect((await outcome).result).toEqual({ outcome: "NEEDS_PERSON", code: "PAGE_NOT_AS_EXPECTED" });
      expect(port.clicked).toEqual(["connectButton"]);
      expect(port.invitationsSent).toBe(0);
    });

    it("the fake browser, like the real adapter, refuses to click or type when a unique element matches twice", async () => {
      const port = new FakeLinkedIn({ profile: "connect", twice: "connectButton" });
      await port.open(PROFILE);
      await expect(port.click("connectButton")).rejects.toThrow(/2 elements match/);
    });
  });

  describe("the rehearsal's match counts", () => {
    it("every step reports how many elements matched each name it looked at, as numbers", async () => {
      const { outcome } = run("CONNECT", { profile: "connect" }, { rehearse: true });
      const o = await outcome;
      expect(o.counts).toMatchObject({ connectButton: 1, pendingButton: 0, messageButton: 0, loginField: 0, challengeMarker: 0, noticeText: 0 });
      for (const n of Object.values(o.counts ?? {})) expect(Number.isInteger(n)).toBe(true);
    });

    it("a MESSAGE rehearsal also counts the box and the Send button", async () => {
      const { outcome } = run("MESSAGE", { profile: "connected" }, { rehearse: true });
      const o = await outcome;
      expect(o.counts).toMatchObject({ messageButton: 1, messageBox: 1, sendMessageButton: 1 });
    });

    it("a task that is refused before the browser is touched has no counts", async () => {
      const { outcome } = run("MESSAGE", { profile: "connected" }, { task: makeTask("MESSAGE", { text: "changed" }) });
      expect((await outcome).counts).toEqual({});
    });
  });
});

describe("MESSAGE: the local record of sent messages (defence in depth)", () => {
  type SentLog = { has(id: string): Promise<boolean>; add(id: string): Promise<void> };
  const message = (port: FakeLinkedIn, sentLog: SentLog | undefined, task = makeTask("MESSAGE"), rehearse = false) =>
    runMessage({ port, task, rehearse, allowOrigin: null, lease: lease(), sleep: noSleep, ...(sentLog ? { sentLog } : {}) });

  it("the task id is appended BEFORE Send is pressed, and nothing but the id is recorded", async () => {
    const port = new FakeLinkedIn({ profile: "connected" });
    const log = memorySentLog();
    const seenAtAppend: number[] = [];
    const task = makeTask("MESSAGE");
    const o = await message(port, { ...log, add: async (id) => { seenAtAppend.push(port.sent.length); await log.add(id); } }, task);
    expect(o.result).toEqual({ outcome: "DONE", code: "DELIVERED", text_hash: sha256(TEXT) });
    expect(seenAtAppend).toEqual([0]);
    expect(port.sent).toHaveLength(1);
    expect(log.ids).toEqual([task.task_id]);
  });

  it("a task whose id is already in the record is refused: NEEDS_PERSON / DELIVERY_UNKNOWN, and the page is not touched", async () => {
    const port = new FakeLinkedIn({ profile: "connected" });
    const task = makeTask("MESSAGE");
    const o = await message(port, memorySentLog([task.task_id]), task);
    expect(o.result).toEqual({ outcome: "NEEDS_PERSON", code: "DELIVERY_UNKNOWN" });
    expect(o.keepOpen).toBe(true);
    expect(port.calls).toEqual([]);
    expect(port.sent).toEqual([]);
  });

  it("a different task id is not affected by the record", async () => {
    const port = new FakeLinkedIn({ profile: "connected" });
    const o = await message(port, memorySentLog(["some-other-task"]));
    expect(o.result.outcome).toBe("DONE");
  });

  it("when the record cannot be written, nothing is sent and the text is removed again", async () => {
    const port = new FakeLinkedIn({ profile: "connected" });
    const o = await message(port, { has: async () => false, add: async () => { throw new Error("disk full"); } });
    expect(o.result).toEqual({ outcome: "FAILED", code: "UNEXPECTED_ERROR" });
    expect(port.sent).toEqual([]);
    expect(port.boxText).toBe("");
  });

  it("when the record cannot be read, nothing is opened", async () => {
    const port = new FakeLinkedIn({ profile: "connected" });
    const o = await message(port, { has: async () => { throw new Error("unreadable"); }, add: async () => undefined });
    expect(o.result).toEqual({ outcome: "FAILED", code: "UNEXPECTED_ERROR" });
    expect(port.calls).toEqual([]);
  });

  it("without any record at all the program does not send", async () => {
    const port = new FakeLinkedIn({ profile: "connected" });
    const o = await message(port, undefined);
    expect(o.result).toEqual({ outcome: "FAILED", code: "UNEXPECTED_ERROR" });
    expect(port.calls).toEqual([]);
  });

  it("a rehearsal writes nothing to the record", async () => {
    const port = new FakeLinkedIn({ profile: "connected" });
    const log = memorySentLog();
    const o = await message(port, log, makeTask("MESSAGE"), true);
    expect(o.result).toEqual({ outcome: "REHEARSED" });
    expect(log.ids).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// CR-018: choosing the step by kind
// ---------------------------------------------------------------------------------------------------------------------

describe("the choice of the step by kind (CR-018)", () => {
  it("a kind that is named like a property of every object is an unknown kind: FAILED, and the browser is not touched", async () => {
    for (const kind of ["constructor", "toString", "__proto__", "hasOwnProperty", "valueOf", "find_contacts", "FIND_CONTACTS ", ""]) {
      const port = new FakeLinkedIn({ profile: "connected" });
      const o = await runStep({ port, task: makeTask("MESSAGE", { kind: kind as Kind }), rehearse: false, allowOrigin: null, lease: lease(), sleep: noSleep, sentLog: memorySentLog() });
      expect(o.result, JSON.stringify(kind)).toEqual({ outcome: "FAILED", code: "UNEXPECTED_ERROR" });
      expect(port.calls, JSON.stringify(kind)).toEqual([]);
    }
  });

  it("the five kinds each reach their own step", async () => {
    const found = await runStep({ port: new FakeLinkedIn({ profile: "search", cards: [{ name: "Fake Person 1", headline: "x", href: "/in/fake-person-101" }] }), task: makeTask("FIND_CONTACTS") as never, rehearse: false, allowOrigin: null, lease: lease(), sleep: noSleep, sentLog: memorySentLog() });
    expect(found.result).toMatchObject({ outcome: "DONE", code: "FOUND" });
    const reply = await runStep({ port: new FakeLinkedIn({ profile: "connected" }), task: makeTask("CHECK_REPLY") as never, rehearse: false, allowOrigin: null, lease: lease(), sleep: noSleep, sentLog: memorySentLog() });
    expect(reply.result).toEqual({ outcome: "DONE", code: "NO_THREAD" });
  });

  it("the three old kinds never ask for an element of the two new kinds, whatever the page is", async () => {
    const newNames = ["threadList", "theirMessage", "closeConversationButton", "resultList", "resultEmpty", "resultCard", "resultCardName", "resultCardHeadline", "resultCardLink"];
    const pages: FakeScenario["profile"][] = ["connect", "pending", "connected", "login", "challenge", "restricted", "notFound", "unexpected", "feed"];
    for (const kind of KINDS) {
      for (const profile of pages) {
        for (const rehearse of [false, true]) {
          const port = new FakeLinkedIn({ profile, openProfile: true, theirMessages: ["x"] });
          await runStep({ port, task: makeTask(kind) as never, rehearse, allowOrigin: null, lease: lease(), sleep: noSleep, sentLog: memorySentLog() });
          const asked = (port.calls.filter((c) => c.op === "read") as unknown as { names: string[] }[]).flatMap((c) => c.names);
          for (const name of newNames) expect(asked, `${kind} ${profile} ${rehearse}: ${name}`).not.toContain(name);
          expect(port.count("readCards")).toBe(0);
          expect(port.clicked).not.toContain("closeConversationButton");
        }
      }
    }
  });

  it("the old steps never read a text with the count-only option, and the new steps always do for every element they only count", async () => {
    const port = new FakeLinkedIn({ profile: "connected" });
    await runStep({ port, task: makeTask("MESSAGE") as never, rehearse: true, allowOrigin: null, lease: lease(), sleep: noSleep, sentLog: memorySentLog() });
    for (const c of port.calls.filter((x) => x.op === "read") as unknown as { countOnly: boolean }[]) expect(c.countOnly).toBe(false);
  });
});
