/**
 * CHECK_REPLY (CR-018 phase F3) against the fake browser: the contact's own last messages (at most five, oldest first, text only, a message over 2000 characters reduced to its first 1000 and its last 1000), the three results, every stop condition,
 * the rehearsal (counts only, nothing read out), hostile text that stays inert data, a claim that does not fit, and the proofs that the task never types, never presses Send, never clicks Connect and
 * never reads the message box or the person's own messages as text. The fake messages come from test/mock-linkedin/fixtures.mjs; nothing here touches a real site.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ClaimedTask, CompanionResult, IncomingMessage } from "../../lib/contracts/linkedin";
import { assertResultBody } from "../src/api.mjs";
import { FakeLinkedIn, type FakeScenario } from "../src/browser-fake.mjs";
import { resolveTarget } from "../src/linkedin-urls.mjs";
import { TIMING } from "../src/selectors.mjs";
import { restrictPort } from "../src/tasks/common.mjs";
import { REPLY_END_CHARS, keepEnds, runCheckReply, textsToMessages } from "../src/tasks/check-reply.mjs";
import { runStep } from "../src/tasks/index.mjs";
import { HOSTILE, lookalikeLinks } from "./mock-linkedin/fixtures.mjs";
import { PROFILE, SLUG, TEXT, lease, makeTask, memorySentLog } from "./support/kit";

type Task = ReturnType<typeof makeTask>;
const reply = (scenario: FakeScenario, o: { rehearse?: boolean; task?: Task; hook?: (port: FakeLinkedIn) => void } = {}) => {
  const port = new FakeLinkedIn({ profile: "connected", ...scenario });
  o.hook?.(port);
  const sleeps: number[] = [];
  const task = o.task ?? makeTask("CHECK_REPLY");
  const outcome = runStep({
    port,
    task: task as never,
    rehearse: o.rehearse ?? false,
    allowOrigin: null,
    lease: lease(),
    sleep: async (ms: number) => void sleeps.push(ms),
    sentLog: memorySentLog(),
  });
  return { port, task, sleeps, outcome };
};

/** The result must be one the server's own schema and the program's own check both accept. */
const acceptable = (result: unknown) => {
  expect(CompanionResult.safeParse(result).success).toBe(true);
  expect(() => assertResultBody(result, "CHECK_REPLY")).not.toThrow();
};

/** The source of a program file with its comments removed (a comment may name what the code must not do). */
const codeOf = (file: string) =>
  readFileSync(new URL(`../src/${file}`, import.meta.url), "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\s\/\/[^\n]*/g, "")
    .replace(/^\s*\/\/.*$/gm, "");

const texts = (n: number) => Array.from({ length: n }, (_, k) => `Message number ${k + 1} from the contact`);
const messagesOf = (o: { result: unknown }) => (o.result as { messages: { text: string }[] }).messages;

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

describe("the three results", () => {
  it("messages of the contact: NEW_MESSAGES with them, oldest first, each with exactly one field, accepted by the contract", async () => {
    const { outcome } = reply({ theirMessages: texts(3), threadBefore: ["my own words"] });
    const o = await outcome;
    expect(o.result).toEqual({ outcome: "DONE", code: "NEW_MESSAGES", messages: texts(3).map((text) => ({ text })) });
    for (const m of messagesOf(o)) {
      expect(Object.keys(m)).toEqual(["text"]);
      expect(IncomingMessage.safeParse(m).success).toBe(true);
    }
    acceptable(o.result);
    expect(o.keepOpen).toBe(false);
  });

  it("one message", async () => {
    const o = await reply({ theirMessages: texts(1) }).outcome;
    expect(messagesOf(o)).toEqual([{ text: texts(1)[0] }]);
  });

  it("five, six and seven messages: always the latest five, oldest first", async () => {
    for (const n of [5, 6, 7]) {
      const o = await reply({ theirMessages: texts(n) }).outcome;
      expect(messagesOf(o).map((m) => m.text), String(n)).toEqual(texts(n).slice(-5));
      acceptable(o.result);
    }
  });

  it("the same messages again give the same answer (the server keeps hashes and decides what is new; the program always returns the latest five)", async () => {
    const a = await reply({ theirMessages: texts(7) }).outcome;
    const b = await reply({ theirMessages: texts(7) }).outcome;
    expect(b.result).toEqual(a.result);
  });

  it("messages of the person only: NO_NEW_MESSAGES, nothing read", async () => {
    const { port, outcome } = reply({ threadBefore: ["my first note", "my second note"] });
    const o = await outcome;
    expect(o.result).toEqual({ outcome: "DONE", code: "NO_NEW_MESSAGES" });
    acceptable(o.result);
    expect(port.calls.filter((c) => c.op === "read" && !(c as { countOnly?: boolean }).countOnly && (c as { names: string[] }).names.includes("theirMessage"))).toEqual([]);
  });

  it("an empty conversation: NO_THREAD", async () => {
    const o = await reply({}).outcome;
    expect(o.result).toEqual({ outcome: "DONE", code: "NO_THREAD" });
    acceptable(o.result);
  });

  it("a contact who is not connected (Connect or Pending on the profile): NO_THREAD, and nothing is clicked at all", async () => {
    for (const profile of ["connect", "pending"] as const) {
      const { port, outcome } = reply({ profile });
      expect((await outcome).result, profile).toEqual({ outcome: "DONE", code: "NO_THREAD" });
      expect(port.clicked, profile).toEqual([]);
    }
  });

  it("a profile that shows none of Connect, Pending and Message: PAGE_NOT_AS_EXPECTED (never 'no thread')", async () => {
    const { port, outcome } = reply({ profile: "unexpected" });
    expect((await outcome).result).toEqual({ outcome: "NEEDS_PERSON", code: "PAGE_NOT_AS_EXPECTED" });
    expect(port.clicked).toEqual([]);
  });

  it("messages of the contact that cannot be read as text (a picture, a voice note) are never 'no reply': NEEDS_PERSON / PAGE_NOT_AS_EXPECTED", async () => {
    const o = await reply({ theirMessages: ["", "   ", "​"], threadBefore: ["mine"] }).outcome;
    expect(o.result).toEqual({ outcome: "NEEDS_PERSON", code: "PAGE_NOT_AS_EXPECTED" });
    expect(o.keepOpen).toBe(true);
  });

  it("some readable and some not: the readable ones are returned", async () => {
    const o = await reply({ theirMessages: ["first", "", "third"] }).outcome;
    expect(messagesOf(o)).toEqual([{ text: "first" }, { text: "third" }]);
  });

  it("the conversation is waited for (fixed waits) and the same blockers are looked for on every look", async () => {
    const { sleeps, outcome } = reply({ theirMessages: texts(2), noBoxAfterMessageClick: true });
    const o = await outcome;
    expect(o.result).toEqual({ outcome: "NEEDS_PERSON", code: "MESSAGE_BOX_NOT_FOUND" });
    expect(sleeps).toEqual(Array(TIMING.threadPolls - 1).fill(TIMING.threadPollMs));
  });

  it("textsToMessages: the latest few, oldest first, cleaned, a long one reduced to both ends (2000), empty ones dropped", () => {
    expect(textsToMessages(["a", "b", "c"], 2)).toEqual([{ text: "b" }, { text: "c" }]);
    expect(textsToMessages(["  spaced   out  ", "", "   "])).toEqual([{ text: "spaced out" }]);
    expect(textsToMessages([HOSTILE.huge])[0].text).toHaveLength(2000);
    expect(textsToMessages(undefined as never)).toEqual([]);
    expect(textsToMessages([42, null, {}] as never)).toEqual([]);
    expect(textsToMessages(texts(9))).toHaveLength(5);
  });
});

describe("the text of a message", () => {
  it("is trimmed, keeps its line breaks (at most one empty line in a row), and has no invisible or direction characters", async () => {
    const o = await reply({ theirMessages: [HOSTILE.lines, HOSTILE.invisible] }).outcome;
    expect(messagesOf(o)).toEqual([{ text: "First line\n\nSecond line with spaces tabs\nthird line" }, { text: "Zerowidth, right-to-left and a bell and a null inside" }]);
  });

  it("is reduced to its first 1000 and its last 1000 characters when it is longer than 2000, never in the middle of an emoji, and the result is still accepted (review fix 11: it was cut at 2000, so a stop word after that was lost)", async () => {
    const long = `${"y".repeat(1999)}\u{1F600} tail`;
    const o = await reply({ theirMessages: [HOSTILE.huge, long] }).outcome;
    const [first, second] = messagesOf(o);
    expect(first.text).toHaveLength(2000);
    expect(second.text).toBe(long.slice(0, 1000) + long.slice(-1000)); // both ends, the emoji and the tail among them
    expect(second.text.endsWith("\u{1F600} tail")).toBe(true);
    acceptable(o.result);
  });

  it("keeps a stop wording at the END of a long message: the first 1000 and the last 1000 characters are exactly the two ends of the text", async () => {
    const long = `Hello, thanks for the note. ${"We are busy this quarter and the team is travelling. ".repeat(60)}Please stop messaging me.`;
    expect(long.length).toBeGreaterThan(3000);
    const o = await reply({ theirMessages: [long] }).outcome;
    const [m] = messagesOf(o);
    expect(m.text).toHaveLength(2000);
    expect(m.text.slice(0, 1000)).toBe(long.slice(0, 1000));
    expect(m.text.slice(-1000)).toBe(long.slice(-1000));
    expect(m.text.endsWith("Please stop messaging me.")).toBe(true);
    acceptable(o.result);
  });

  it("keepEnds: 2000 characters or fewer stay as they are, 2001 are reduced to 1000 + 1000, no end is cut inside a pair of UTF-16 units, and the total never passes 2000", () => {
    expect(REPLY_END_CHARS).toBe(1000);
    expect(keepEnds("m".repeat(2000))).toBe("m".repeat(2000));
    const cut = keepEnds(`${"a".repeat(1000)}${"b".repeat(1001)}`);
    expect(cut).toBe(`${"a".repeat(1000)}${"b".repeat(1000)}`);
    // an emoji (two units) across the 1000th character of the head, and across the start of the tail
    const lone = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/;
    const acrossHead = keepEnds(`${"a".repeat(999)}\u{1F600}${"b".repeat(1500)}`);
    expect(acrossHead).toBe(`${"a".repeat(999)}${"b".repeat(1000)}`);
    expect(lone.test(acrossHead)).toBe(false);
    const acrossTail = keepEnds(`${"a".repeat(1500)}\u{1F600}${"b".repeat(999)}`);
    expect(acrossTail.length).toBeLessThanOrEqual(2000);
    expect(lone.test(acrossTail)).toBe(false);
    expect(acrossTail.endsWith("b".repeat(999))).toBe(true);
    for (const t of [HOSTILE.huge, "\u{1F600}".repeat(3000), `${"x".repeat(1999)}\u{1F600}${"y".repeat(1999)}`]) {
      const k = keepEnds(t);
      expect(k.length, t.slice(0, 5)).toBeLessThanOrEqual(2000);
      expect(lone.test(k)).toBe(false);
    }
  });

  it("script tags, markup, instructions and injected JSON are plain text: they come out unchanged and change nothing", async () => {
    const hostile = [HOSTILE.script, HOSTILE.html, HOSTILE.instruction, HOSTILE.injectionJson];
    const { port, outcome } = reply({ theirMessages: hostile });
    const o = await outcome;
    expect(messagesOf(o).map((m) => m.text)).toEqual(hostile);
    expect(Object.keys(o.result).sort()).toEqual(["code", "messages", "outcome"]);
    expect(JSON.parse(JSON.stringify(o.result))).toEqual(o.result);
    acceptable(o.result);
    // the instruction asked for Send and Connect: nothing of that happened
    expect(port.sent).toEqual([]);
    expect(port.typed).toEqual([]);
    expect(port.count("type")).toBe(0);
    expect(port.clicked.every((n) => n === "messageButton" || n === "closeConversationButton")).toBe(true);
  });

  it("links inside the text of a message are part of the text and are kept as text, never followed", async () => {
    const link = "https://example.test/path?x=1";
    const { port, outcome } = reply({ theirMessages: [`See ${link} for details`] });
    const o = await outcome;
    expect(messagesOf(o)).toEqual([{ text: `See ${link} for details` }]);
    expect(port.calls.filter((c) => c.op === "open")).toHaveLength(1);
  });

  it("the note of a real run holds numbers only: no message text", async () => {
    const o = await reply({ theirMessages: [HOSTILE.instruction, "Secret reply words"] }).outcome;
    expect(o.note).toBe("The conversation shows 2 messages of the contact, and 2 were read.");
    for (const s of ["Secret", "Ignore", "reply words"]) expect(o.note).not.toContain(s);
  });
});

describe("the task never types, never presses Send and never connects", () => {
  const SCENARIOS: [string, FakeScenario][] = [
    ["messages of the contact", { theirMessages: texts(3), threadBefore: ["mine"] }],
    ["only own messages", { threadBefore: ["mine"] }],
    ["an empty conversation", {}],
    ["hostile messages", { theirMessages: Object.values(HOSTILE) }],
    ["a box that already holds a half-written message", { theirMessages: texts(2), boxPrefill: "half written message of the person" }],
    ["a box that ignores typing", { theirMessages: texts(2), boxIgnoresTyping: true }],
    ["a Send button that is ready", { theirMessages: texts(2), sendButtonDisabled: false }],
    ["no close button", { theirMessages: texts(2), noCloseButton: true }],
    ["a profile of somebody not connected", { profile: "connect", openProfile: true }],
    ["a pending profile", { profile: "pending" }],
    ["a second conversation", { theirMessages: texts(2), threadListCount: 2 }],
    ["no event list", { theirMessages: texts(2), noThreadList: true }],
    ["a page that moves away when Message is clicked", { theirMessages: texts(2), movesOnClick: { name: "messageButton", path: "/feed/" } }],
    ...BLOCKERS.map(([label, profile]) => [label, { profile }] as [string, FakeScenario]),
  ];

  for (const rehearse of [false, true]) {
    for (const [label, scenario] of SCENARIOS) {
      it(`${rehearse ? "rehearsal: " : ""}${label}: no typing, no Send, no Connect, nothing sent; only the Message and the close buttons may be clicked`, async () => {
        const { port, outcome } = reply(scenario, { rehearse });
        await outcome;
        expect(port.count("type")).toBe(0);
        expect(port.typed).toEqual([]);
        expect(port.sent).toEqual([]);
        expect(port.invitationsSent).toBe(0);
        for (const name of port.clicked) expect(["messageButton", "closeConversationButton"], name).toContain(name);
        expect(port.clicked).not.toContain("sendMessageButton");
        expect(port.clicked).not.toContain("connectButton");
        expect(port.clicked).not.toContain("sendWithoutNoteButton");
        expect(port.thread).toEqual(scenario.threadBefore ?? []); // the conversation is as it was
      });
    }
  }

  it("the message box and the person's own messages are never read as text (only counted); the one text read is the contact's messages", async () => {
    const { port, outcome } = reply({ theirMessages: texts(2), threadBefore: ["my own secret words"], boxPrefill: "my half written secret" });
    const o = await outcome;
    const reads = port.calls.filter((c) => c.op === "read") as unknown as { names: string[]; countOnly: boolean }[];
    for (const r of reads) {
      const names = r.names.filter((n) => n === "messageBox" || n === "ownMessage" || n === "noticeText");
      if (names.length > 0 && r.names.includes("noticeText") === false) expect(r.countOnly, r.names.join()).toBe(true);
    }
    const textReads = reads.filter((r) => !r.countOnly && r.names.some((n) => n === "theirMessage"));
    expect(textReads.map((r) => r.names)).toEqual([["theirMessage"]]);
    expect(JSON.stringify(o)).not.toContain("secret");
  });

  it("the step runs on a port that can click only the Message button and the close button, and can never type", async () => {
    const inner = new FakeLinkedIn({ profile: "connected" });
    const port = restrictPort(inner, ["messageButton", "closeConversationButton"]);
    await port.open(PROFILE);
    for (const name of ["connectButton", "sendMessageButton", "sendWithoutNoteButton", "pendingButton", "messageBox"]) await expect(port.click(name)).rejects.toThrow(/may not click/);
    await expect(port.type("messageBox", "x")).rejects.toThrow(/may not type/);
    await expect(port.type("messageBox", "")).rejects.toThrow(/may not type/);
    expect(inner.count("type")).toBe(0);
    expect(inner.clicked).toEqual([]);
    await port.click("messageButton");
    expect(inner.clicked).toEqual(["messageButton"]);
  });

  it("the source of the task imports no typing helper and names no Send, Connect or text-box write (comments aside)", () => {
    const code = codeOf("tasks/check-reply.mjs");
    expect(code).not.toMatch(/typeNamed/);
    expect(code).not.toMatch(/\.type\s*\(/);
    expect(code).not.toMatch(/sendMessageButton|sendWithoutNoteButton|connectButton|sentLog|textHash|text_hash/);
    // the only clicks go through the guarded helper, and name the two allowed buttons only
    expect([...code.matchAll(/clickNamed\(\s*step\s*,\s*"([A-Za-z]+)"/g)].map((m) => m[1]).sort()).toEqual(["closeConversationButton", "messageButton"]);
    expect(code).toMatch(/restrictPort\(ctx\.port, CLICKABLE\)/);
    expect(code).toMatch(/const CLICKABLE = \["messageButton", "closeConversationButton"\]/);
    // the imports of the task: no message-sending file, no browser package
    const imports = [...code.matchAll(/from "([^"]+)"/g)].map((m) => m[1]);
    expect(imports.sort()).toEqual(["../detect.mjs", "../protocol.mjs", "../selectors.mjs", "./common.mjs"]);
    const fromCommon = (/import \{([^}]+)\} from "\.\/common\.mjs"/.exec(code)?.[1] ?? "").split(",").map((s) => s.trim());
    expect(fromCommon).not.toContain("typeNamed");
  });
});

describe("closing the conversation again", () => {
  it("on the messaging page (no close button exists there) a real run clicks only Message and changes nothing else; a pop-up conversation is closed once (see the stand-in page tests)", async () => {
    for (const scenario of [{ theirMessages: texts(2) }, { threadBefore: ["mine"] }, {}] as FakeScenario[]) {
      const { port, outcome } = reply(scenario);
      await outcome;
      expect(port.clicked).toEqual(["messageButton"]);
      expect(port.closeClicks).toBe(0);
      expect(port.page).toBe("box");
      expect(port.sent).toEqual([]);
    }
  });

  it("without a close button the result is the same (the window is closed when the task ends), and nothing else is clicked instead", async () => {
    const { port, outcome } = reply({ theirMessages: texts(2), noCloseButton: true });
    const o = await outcome;
    expect(o.result).toMatchObject({ outcome: "DONE", code: "NEW_MESSAGES" });
    expect(port.clicked).toEqual(["messageButton"]);
  });

  it("a stop leaves the conversation as it is for the person (no close click)", async () => {
    const { port, outcome } = reply({ theirMessages: texts(2), threadListCount: 2 });
    await outcome;
    expect(port.closeClicks).toBe(0);
    expect(port.closed).toBe(false);
  });
});

describe("every stop condition ends NEEDS_PERSON and reads no message", () => {
  for (const [label, profile, code] of BLOCKERS) {
    it(`${label} -> NEEDS_PERSON / ${code}`, async () => {
      const { port, outcome } = reply({ profile, theirMessages: texts(3) });
      const o = await outcome;
      expect(o.result).toEqual({ outcome: "NEEDS_PERSON", code });
      expect(o.keepOpen).toBe(true);
      expect(port.clicked).toEqual([]);
      expect(port.calls.filter((c) => c.op === "open")).toHaveLength(1);
    });

    it(`${label} in a rehearsal is reported as REHEARSED and still stops`, async () => {
      const { port, outcome } = reply({ profile, theirMessages: texts(3) }, { rehearse: true });
      const o = await outcome;
      expect(o.result).toEqual({ outcome: "REHEARSED" });
      expect(o.found).toEqual({ outcome: "NEEDS_PERSON", code });
      expect(port.clicked).toEqual([]);
    });
  }

  it("a profile link the program may not open: CONTACT_NOT_FOUND, nothing opened (the same rule as the other kinds)", async () => {
    let refused = 0;
    for (const [label, link] of lookalikeLinks(SLUG)) {
      if (resolveTarget(link, null) !== null) continue; // a link the program may open is not the subject here
      const { port, outcome } = reply({ theirMessages: texts(2) }, { task: makeTask("CHECK_REPLY", { profile_url: link }) });
      expect((await outcome).result, label).toEqual({ outcome: "NEEDS_PERSON", code: "CONTACT_NOT_FOUND" });
      expect(port.calls, label).toEqual([]);
      refused += 1;
    }
    expect(refused).toBeGreaterThan(8);
    const { port, outcome } = reply({ theirMessages: texts(2) }, { task: makeTask("CHECK_REPLY", { profile_url: "https://evil.example/in/x-y-z" }) });
    expect((await outcome).result).toEqual({ outcome: "NEEDS_PERSON", code: "CONTACT_NOT_FOUND" });
    expect(port.calls).toEqual([]);
  });

  /** A page that changes after the Message click: a stop message that only shows up then must stop the program too. */
  const afterClick = (set: (p: FakeLinkedIn) => void) => (port: FakeLinkedIn) => {
    const click = port.click.bind(port);
    port.click = async (name: string) => {
      await click(name);
      if (name === "messageButton") set(port);
    };
  };

  it("a limit message that shows up after the Message click -> RATE_LIMIT_MESSAGE, no message read", async () => {
    const { port, outcome } = reply({ theirMessages: texts(3) }, { hook: afterClick((p) => (p.alert = "You've reached the weekly invitation limit.")) });
    expect((await outcome).result).toEqual({ outcome: "NEEDS_PERSON", code: "RATE_LIMIT_MESSAGE" });
    expect(port.calls.filter((c) => c.op === "read" && !(c as { countOnly?: boolean }).countOnly && (c as { names: string[] }).names.includes("theirMessage"))).toEqual([]);
  });

  it("a security check after the Message click -> CHALLENGE_SHOWN", async () => {
    const { outcome } = reply({ theirMessages: texts(3) }, { hook: afterClick((p) => (p.alert = "Let's do a quick security check to make sure you're not a robot.")) });
    expect((await outcome).result).toEqual({ outcome: "NEEDS_PERSON", code: "CHALLENGE_SHOWN" });
  });

  it("a restriction notice after the Message click -> RESTRICTION_NOTICE", async () => {
    const { outcome } = reply({ theirMessages: texts(3) }, { hook: afterClick((p) => (p.alert = "Your account has been temporarily restricted.")) });
    expect((await outcome).result).toEqual({ outcome: "NEEDS_PERSON", code: "RESTRICTION_NOTICE" });
  });

  it("a login page after the Message click -> LOGIN_NEEDED", async () => {
    const { outcome } = reply({ theirMessages: texts(3) }, { hook: afterClick((p) => (p.path = "/login")) });
    expect((await outcome).result).toEqual({ outcome: "NEEDS_PERSON", code: "LOGIN_NEEDED" });
  });

  it("no message box opens -> MESSAGE_BOX_NOT_FOUND", async () => {
    const { outcome } = reply({ noBoxAfterMessageClick: true });
    expect((await outcome).result).toEqual({ outcome: "NEEDS_PERSON", code: "MESSAGE_BOX_NOT_FOUND" });
  });

  it("the page moves away when Message is clicked -> PAGE_NOT_AS_EXPECTED, nothing read", async () => {
    const { port, outcome } = reply({ theirMessages: texts(3), movesOnClick: { name: "messageButton", path: "/feed/" } });
    expect((await outcome).result).toEqual({ outcome: "NEEDS_PERSON", code: "PAGE_NOT_AS_EXPECTED" });
    expect(port.calls.filter((c) => c.op === "read" && !(c as { countOnly?: boolean }).countOnly && (c as { names: string[] }).names.includes("theirMessage"))).toEqual([]);
  });

  it("two conversations open, or two message boxes, or no event list: PAGE_NOT_AS_EXPECTED (the messages could be anybody's), nothing read", async () => {
    const cases: FakeScenario[] = [{ theirMessages: texts(3), threadListCount: 2 }, { theirMessages: texts(3), twice: "messageBox" }, { theirMessages: texts(3), noThreadList: true }];
    for (const scenario of cases) {
      const { port, outcome } = reply(scenario);
      const o = await outcome;
      expect(o.result, JSON.stringify(scenario)).toEqual({ outcome: "NEEDS_PERSON", code: "PAGE_NOT_AS_EXPECTED" });
      expect(o.keepOpen).toBe(true);
      expect(port.calls.filter((c) => c.op === "read" && !(c as { countOnly?: boolean }).countOnly && (c as { names: string[] }).names.includes("theirMessage"))).toEqual([]);
    }
  });

  it("the Message button shown twice: PAGE_NOT_AS_EXPECTED, not clicked", async () => {
    const { port, outcome } = reply({ twice: "messageButton", theirMessages: texts(2) });
    expect((await outcome).result).toEqual({ outcome: "NEEDS_PERSON", code: "PAGE_NOT_AS_EXPECTED" });
    expect(port.clicked).toEqual([]);
  });

  it("the profile address leads to another path: PAGE_NOT_AS_EXPECTED, nothing clicked", async () => {
    const { port, outcome } = reply({ landsOnPath: "/feed/", theirMessages: texts(2) });
    expect((await outcome).result).toEqual({ outcome: "NEEDS_PERSON", code: "PAGE_NOT_AS_EXPECTED" });
    expect(port.clicked).toEqual([]);
  });

  it("the program never retries and never closes the window of a stop", async () => {
    for (const [, profile] of BLOCKERS) {
      const { port, outcome } = reply({ profile, theirMessages: texts(3) });
      await outcome;
      expect(port.calls.filter((c) => c.op === "open")).toHaveLength(1);
      expect(port.closed).toBe(false);
    }
  });
});

describe("a rehearsal", () => {
  it("does the same navigation (opens and closes the conversation), reports REHEARSED with no payload, and reads no text at all", async () => {
    const { port, outcome } = reply({ theirMessages: texts(7), threadBefore: ["mine"] }, { rehearse: true });
    const o = await outcome;
    expect(o.result).toEqual({ outcome: "REHEARSED" });
    expect(Object.keys(o.result)).toEqual(["outcome"]);
    expect(o.found).toEqual({ outcome: "DONE", code: "NEW_MESSAGES" });
    for (const r of port.calls.filter((c) => c.op === "read") as unknown as { names: string[]; countOnly: boolean }[]) {
      if (r.names.some((n) => ["messageBox", "ownMessage", "theirMessage", "threadList"].includes(n))) expect(r.countOnly, r.names.join()).toBe(true);
    }
    expect(port.clicked).toEqual(["messageButton"]);
    expect(port.count("type")).toBe(0);
  });

  it("says only numbers: how many messages of the contact and of the person it saw", async () => {
    const o = await reply({ theirMessages: ["Secret contact words", "More secret words"], threadBefore: ["Secret own words"] }, { rehearse: true }).outcome;
    expect(o.note).toMatch(/^Rehearsal: the conversation opened and shows 2 messages of the contact and 1 of the person's own\. A real run would read the contact's last 2\./);
    for (const s of ["Secret", "words"]) expect(o.note).not.toContain(s);
  });

  it("reports what it would have found by the counts: new messages, no new messages, no thread", async () => {
    expect((await reply({ theirMessages: texts(1) }, { rehearse: true }).outcome).found).toEqual({ outcome: "DONE", code: "NEW_MESSAGES" });
    expect((await reply({ threadBefore: ["mine"] }, { rehearse: true }).outcome).found).toEqual({ outcome: "DONE", code: "NO_NEW_MESSAGES" });
    expect((await reply({}, { rehearse: true }).outcome).found).toEqual({ outcome: "DONE", code: "NO_THREAD" });
  });

  it("an unreadable page is still PAGE_NOT_AS_EXPECTED in a rehearsal, reported as REHEARSED", async () => {
    const o = await reply({ theirMessages: texts(2), threadListCount: 2 }, { rehearse: true }).outcome;
    expect(o.result).toEqual({ outcome: "REHEARSED" });
    expect(o.found).toEqual({ outcome: "NEEDS_PERSON", code: "PAGE_NOT_AS_EXPECTED" });
  });
});

describe("an error holds no personal data", () => {
  const SECRET_NAME = "Secret Person Name";
  const SECRET_TEXT = "secret words of the contact";

  it("an error while the messages are read ends FAILED with a fixed code; the error's own text (a name and a message) goes nowhere", async () => {
    const { outcome } = reply({ theirMessages: texts(2) }, {
      hook: (p) => {
        const read = p.read.bind(p);
        p.read = async (names: string[], options?: { countOnly?: boolean }) => {
          if (!options?.countOnly && names.includes("theirMessage")) throw new Error(`cannot read ${SECRET_TEXT} of ${SECRET_NAME}`);
          return read(names, options);
        };
      },
    });
    const o = await outcome;
    expect(o.result).toEqual({ outcome: "FAILED", code: "UNEXPECTED_ERROR" });
    const everything = JSON.stringify(o);
    for (const s of [SECRET_NAME, SECRET_TEXT, "cannot read"]) expect(everything).not.toContain(s);
  });

  it("a timeout is TIMEOUT, and nothing of the error's text is kept", async () => {
    const { outcome } = reply({ theirMessages: texts(2), failOn: { op: "read", name: undefined } });
    const o = await outcome;
    expect(o.result).toEqual({ outcome: "FAILED", code: "TIMEOUT" });
    expect(JSON.stringify(o)).not.toContain("simulated");
  });
});

describe("a claim that does not fit is refused before any page is touched", () => {
  const BAD: [string, Partial<Task>][] = [
    ["max_messages 4", { max_messages: 4 }],
    ["max_messages 6", { max_messages: 6 }],
    ["max_messages as text", { max_messages: "5" as never }],
    ["no max_messages", { max_messages: undefined }],
  ];
  for (const [label, over] of BAD) {
    it(`${label}: FAILED / UNEXPECTED_ERROR, not even opened (and the contract refuses it too)`, async () => {
      expect(ClaimedTask.safeParse(makeTask("CHECK_REPLY", over)).success).toBe(false);
      const { port, outcome } = reply({ theirMessages: texts(2) }, { task: makeTask("CHECK_REPLY", over) });
      const o = await outcome;
      expect(o.result).toEqual({ outcome: "FAILED", code: "UNEXPECTED_ERROR" });
      expect(port.calls).toEqual([]);
    });
  }

  it("the claim of the tests is one the contract's own schema accepts", () => {
    expect(ClaimedTask.safeParse(makeTask("CHECK_REPLY")).success).toBe(true);
  });

  it("the step itself refuses it too (not only runStep)", async () => {
    const port = new FakeLinkedIn({ profile: "connected", theirMessages: texts(2) });
    const o = await runCheckReply({ port, task: makeTask("CHECK_REPLY", { max_messages: 9 }), rehearse: false, allowOrigin: null, lease: lease(), sleep: async () => {} });
    expect(o.result).toEqual({ outcome: "FAILED", code: "UNEXPECTED_ERROR" });
    expect(port.calls).toEqual([]);
  });

  it("a rehearsal refuses it the same way and still reports REHEARSED", async () => {
    const { port, outcome } = reply({ theirMessages: texts(2) }, { rehearse: true, task: makeTask("CHECK_REPLY", { max_messages: 6 }) });
    const o = await outcome;
    expect(o.result).toEqual({ outcome: "REHEARSED" });
    expect(o.found).toEqual({ outcome: "FAILED", code: "UNEXPECTED_ERROR" });
    expect(port.calls).toEqual([]);
  });
});

describe("what the text of a task of another kind never reads", () => {
  it("the old tasks have no reason to look at a conversation: a MESSAGE task still never reads the contact's messages", async () => {
    const port = new FakeLinkedIn({ profile: "connected", theirMessages: texts(3) });
    await runStep({ port, task: makeTask("MESSAGE") as never, rehearse: true, allowOrigin: null, lease: lease(), sleep: async () => {}, sentLog: memorySentLog() });
    const names = (port.calls.filter((c) => c.op === "read") as unknown as { names: string[] }[]).flatMap((c) => c.names);
    expect(names).not.toContain("theirMessage");
    expect(TEXT.length).toBeGreaterThan(0);
  });
});
