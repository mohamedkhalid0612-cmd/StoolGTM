/**
 * Fixture tests for safety-scan rules S24 to S28 (CR-018 phases F2 to F4, WS-SEC): the people search, the reply reading, the AI answers and the meetings.
 *
 *   S24  personal data (a reply text, a card name, headline or profile link) never reaches an audit row, a log line or an error message.
 *   S25  the two reading tasks of the companion cannot act: no click, no typing, no Send, one search address, text only from the contact's own messages; restrictPort keeps its limits.
 *   S26  the system-only entry points of F2 to F4 are named only in the reviewed files (a pinned allow-list), and no route or screen reaches the reply machinery.
 *   S27  the reply prompts keep the text of a stranger inside an escaped data block, the system prompts are constants, the AI contracts are strict, the answer is checked before it is saved.
 *   S28  the CR-018 migrations keep their tables closed (no policy, service role only) and their functions pinned (empty search_path, revoked from the signed-in roles).
 *
 * Each case writes files into a temporary project and runs scripts/safety-scan/scan.mjs there (the same way as tests/security/safety-scan-cr018.test.ts); the last group runs it on this repository.
 * For every rule: a conforming source passes (positive control), a violation fails naming the rule and the file, and the message never prints a line of the file. The S25 and S27 cases start from the REAL
 * files of this repository and change one thing in them (a mutation), so a rule that stops seeing the real code fails here. If a mutation's anchor text moves because the file was refactored, the case says
 * which anchor to update.
 */
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

const SCAN = resolve(process.cwd(), "scripts", "safety-scan", "scan.mjs");
const dirs: string[] = [];

interface Hit { rule: string; file: string; detail: string }
interface Result { code: number | null; out: string; hits: Hit[] }

function run(files: Record<string, string>): Result {
  const dir = mkdtempSync(join(tmpdir(), "scan-cr018f24-"));
  dirs.push(dir);
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), content);
  }
  const r = spawnSync(process.execPath, [SCAN], { cwd: dir, encoding: "utf8" });
  const out = `${r.stdout}${r.stderr}`;
  const hits: Hit[] = [];
  for (const line of out.split(/\r?\n/)) {
    const m = /^ {2}\[(.+?)\] (.+?): (.*)$/.exec(line);
    if (m) hits.push({ rule: m[1], file: m[2], detail: m[3] });
  }
  return { code: r.status, out, hits };
}
const rulesOf = (r: Result, file: string): string[] => r.hits.filter((h) => h.file === file).map((h) => h.rule);
const hitOf = (r: Result, file: string, rule: string): Hit | undefined => r.hits.find((h) => h.file === file && h.rule === rule);
const mine = (r: Result): Hit[] => r.hits.filter((h) => /^S2[4-8] /.test(h.rule));
const clean = (r: Result): string => (r.code === 0 ? "" : r.out);

afterEach(() => {
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
});

const R = {
  s24: "S24 no personal data in an audit row, a log line or an error",
  find: "S25 people search never acts",
  reply: "S25 reply reading never types or sends",
  port: "S25 restricted port keeps its limits",
  index: "S25 reading kinds run their own runners",
  entry: "S26 system-only entry points only in the reviewed files",
  routes: "S26 human routes never reach the reply machinery",
  prompt: "S27 reply prompts keep reply text in a data block",
  system: "S27 reply system prompts are constants",
  strict: "S27 AI answer contracts are strict",
  checked: "S27 answer is checked before it is saved",
  policy: "S28 CR-018 tables have no policy",
  grant: "S28 CR-018 tables are granted to the service role only",
  path: "S28 CR-018 functions pin an empty search_path",
  closed: "S28 CR-018 functions are closed to signed-in roles",
} as const;

/** Fixture text is written with ¤ for a backtick and §{ for ${ so that a template literal can sit inside a template literal. */
const fx = (s: string): string => s.replaceAll("¤", "`").replaceAll("§{", "${");

const real = (path: string): string => readFileSync(resolve(process.cwd(), path), "utf8");
/** The real file with ONE anchor text replaced. A moved anchor says which file and text to update in this test. */
function mutate(path: string, anchor: string, replacement: string): string {
  const src = real(path);
  if (!src.includes(anchor)) throw new Error(`the anchor moved in ${path}: update this test together with the file. Anchor: ${anchor.slice(0, 120)}`);
  return src.replace(anchor, () => replacement);
}

// ---------------------------------------------------------------------------------------------------------------------
// S24: personal data never reaches an audit row, a log line or an error
// ---------------------------------------------------------------------------------------------------------------------

describe("S24: server code puts no reply text, card field or collection of them into an audit row, a log line or an error", () => {
  const WRAP = (stmt: string): string => `export const probe = (store: any, org: string, task: any, target: any, card: any, reply: any, messages: any, candidates: any, cards: any, contactName: string, e: unknown) => {\n  ${stmt};\n};\n`;

  /** [what, statement, the name the message must give] */
  const BAD: ReadonlyArray<readonly [string, string, string]> = [
    ["audit details with a headline", "store.audit({ orgId: org, actor: null, action: 'X', details: { headline: card.headline } })", "headline"],
    ["audit details with a profile link (snake case)", "store.audit({ orgId: org, actor: null, action: 'X', details: { url: card.profile_url } })", "profile_url"],
    ["audit details with a profile link (camel case)", "store.audit({ orgId: org, actor: null, action: 'X', details: { url: card.profileUrl } })", "profileUrl"],
    ["auditAutopilot with the text of a reply", "auditAutopilot(store, org, null, 'X', null, { snippet: reply.text })", "text"],
    ["auditAutopilot with a reply_text", "auditAutopilot(store, org, null, 'X', null, { body: reply_text })", "reply_text"],
    ["auditLinkedin with a messages array as a shorthand property", "auditLinkedin(store, org, null, 'X', target, { messages })", "messages"],
    ["auditLinkedin with the messages of an object, not their number", "auditLinkedin(store, org, null, 'X', target, { messages: task.messages })", "messages"],
    ["recordFindAudit with the cards", "recordFindAudit(store, org, task, { cards, outcome: 'FOUND' })", "cards"],
    ["audit details that carry the candidates", "store.audit({ orgId: org, actor: null, action: 'X', details: { found: candidates } })", "candidates"],
    ["audit details that spread the cards", "store.audit({ orgId: org, actor: null, action: 'X', details: { ...cards } })", "cards"],
    ["audit details with a contact name", "store.audit({ orgId: org, actor: null, action: 'X', details: { who: contactName } })", "contactName"],
    ["audit details with an incoming message", "store.audit({ orgId: org, actor: null, action: 'X', details: { m: incoming } })", "incoming"],
    ["audit details with the card collection under a count's name", "store.audit({ orgId: org, actor: null, action: 'X', details: { cards: task.cards } })", "cards"],
    ["a log line with the reply text in a template", fx("console.warn(¤reply failed: §{reply.text}¤)"), "text"],
    ["a log line with the candidates", "console.log(candidates)", "candidates"],
    ["a log line with a JSON dump of the messages", fx("console.error(¤read §{JSON.stringify(messages)}¤)"), "messages"],
    ["console.info with a card headline", "console.info('card', card.headline)", "headline"],
    ["an Error with a contact name", fx("throw new Error(¤no contact §{contactName}¤)"), "contactName"],
    ["an ApiError whose message holds a headline", fx("throw new ApiError('CONFLICT', ¤bad headline §{card.headline}¤)"), "headline"],
    ["a conflict( helper with the reply text", fx("throw conflict(¤cannot read §{reply_text}¤)"), "reply_text"],
    ["a TypeError with a profile link", fx("throw new TypeError(¤bad link §{profile_url}¤)"), "profile_url"],
  ];
  /** Counts, codes, ids, kinds and the words of a string are fine. */
  const GOOD: ReadonlyArray<readonly [string, string]> = [
    ["a count under the name messages", "auditLinkedin(store, org, null, 'X', target, { kind: task.kind, messages: messages.length })"],
    ["the number of cards from the decision (FindDecision.cards is a number)", "store.audit({ orgId: org, actor: null, action: 'X', details: { company_id: task.company_id, cards: decision.cards, outcome: decision.outcome } })"],
    ["a count of the cards", "store.audit({ orgId: org, actor: null, action: 'X', details: { cards: cards.length } })"],
    ["a number under a card name", "store.audit({ orgId: org, actor: null, action: 'X', details: { cards: 3 } })"],
    ["a hash of a text under its own name", "auditAutopilot(store, org, null, 'X', null, { text_hash: reply.text_hash })"],
    ["ids of a reply", "auditAutopilot(store, org, null, 'X', null, { reply_id: reply.id, contact_id: reply.contact_id, count: replies.length })"],
    ["a log line with the error kind only", fx("console.warn(¤people: could not queue a search (§{kindOf(e)}).¤)")],
    ["a log line with the error name", "console.warn('people: not counted', e instanceof Error ? e.name : 'unknown')"],
    ["a string that talks about a reply text", "console.warn('the reply text was not stored and no headline was kept')"],
    ["an Error that talks about a text", "throw new Error('the text is empty')"],
    ["an ApiError whose field name is text_hash", "throw new ApiError('VALIDATION_FAILED', 'Some fields are missing or invalid.', { text_hash: 'The text hash is required for a message.' })"],
    ["a log line with a count of the candidates", fx("console.warn(¤found §{candidates.length} cards¤)")],
    ["a log line with a count read with an optional chain", fx("console.warn(¤found §{candidates?.length} cards¤)")],
  ];

  it("a violation of each kind fails S24, naming the rule, the file and the personal-data name, with a line number and no line of the file", () => {
    const files: Record<string, string> = {};
    BAD.forEach(([, stmt], i) => { files[`lib/server/bad-${i}.ts`] = WRAP(stmt); });
    const r = run(files);
    expect(r.code, r.out).toBe(1);
    BAD.forEach(([what, , name], i) => {
      const hit = hitOf(r, `lib/server/bad-${i}.ts`, R.s24);
      expect(hit, `${what}: ${r.out}`).toBeDefined();
      expect(hit!.detail, what).toContain(name);
      expect(hit!.detail, what).toMatch(/\(line \d+\)$/);
    });
  });
  it("conforming statements pass (positive control), alone and all together in one file", () => {
    const files: Record<string, string> = {};
    GOOD.forEach(([, stmt], i) => { files[`lib/server/good-${i}.ts`] = WRAP(stmt); });
    files["lib/server/good-all.ts"] = WRAP(GOOD.map(([, stmt]) => stmt).join(";\n  "));
    const r = run(files);
    expect(r.code, clean(r)).toBe(0);
    expect(mine(r)).toEqual([]);
  });
  it("is not fooled by a declaration, a comment or a name that only looks alike", () => {
    const r = run({
      "lib/server/decl.ts": "export async function recordFindAudit(store: Store, decision: { cards: number; outcome: string }): Promise<void> {\n  await store.audit({ details: { cards: decision.cards } });\n}\n",
      "lib/server/comment.ts": "// store.audit({ details: { headline: card.headline } })\n/* console.log(messages) */\nexport const a = 1;\n",
      "lib/server/alike.ts": "export const b = (store: any, x: any) => store.audit({ details: { reply_id: x.id, textual: 1, headlines: 2, messages_total: 3, name_of_kind: 4 } });\n",
    });
    expect(r.code, clean(r)).toBe(0);
    expect(mine(r)).toEqual([]);
  });
  it("covers every server folder (lib/server, lib/ai, lib/domain, app) and leaves screens, mocks and tests alone", () => {
    const bad = WRAP("console.log(candidates)");
    const files: Record<string, string> = {
      "lib/server/a.ts": bad, "lib/ai/a.ts": bad, "lib/domain/a.ts": bad, "app/api/x/route.ts": bad, "app/(ui)/page.tsx": bad,
      "components/Box.tsx": bad, "lib/ui/state.ts": bad, "lib/ui/mocks/a.ts": bad, "lib/server/a.test.ts": bad, "tests/support/a.ts": bad, "tests/security/a.test.ts": bad, "scripts/tool.mjs": bad,
    };
    const r = run(files);
    for (const p of ["lib/server/a.ts", "lib/ai/a.ts", "lib/domain/a.ts", "app/api/x/route.ts", "app/(ui)/page.tsx"]) expect(rulesOf(r, p), p).toContain(R.s24);
    for (const p of ["components/Box.tsx", "lib/ui/state.ts", "lib/ui/mocks/a.ts", "lib/server/a.test.ts", "tests/support/a.ts", "tests/security/a.test.ts", "scripts/tool.mjs"]) expect(rulesOf(r, p), p).not.toContain(R.s24);
  });
  it("the message never prints a line of the file", () => {
    const r = run({ "lib/server/leak.ts": WRAP("store.audit({ details: { headline: card.headline, LEAKCHECK_S24: 'LEAKCHECK_S24_TEXT' } })") });
    expect(r.code).toBe(1);
    expect(r.out).not.toMatch(/LEAKCHECK/);
    expect(hitOf(r, "lib/server/leak.ts", R.s24)!.detail).toMatch(/^the arguments of (?:store\.)?audit\( name headline: /);
  });

  describe("in the companion", () => {
    const FILE = "companion/src/tasks/probe.mjs";
    const BAD_COMPANION: ReadonlyArray<readonly [string, string, string, string]> = [
      ["a note built from a card name", FILE, fx("export const f = (ctx, candidates) => done(ctx, 'FOUND', ¤found §{candidates[0].name}¤);"), "name"],
      ["a note built from a headline", FILE, fx("export const f = (ctx, card) => failed(ctx, 'X', ¤bad §{card.headline}¤);"), "headline"],
      ["a note from a link", FILE, "export const f = (ctx, href) => needsPerson(ctx, 'X', href);", "href"],
      ["a rehearsal note with the messages", FILE, fx("export const f = (messages) => rehearsed(¤read §{messages}¤, {});"), "messages"],
      ["a console line with the messages", FILE, "export const f = (messages) => console.log(messages);", "messages"],
      ["an Error with a profile link", FILE, fx("export const f = (profileUrl) => { throw new Error(¤bad §{profileUrl}¤); };"), "profileUrl"],
      ["a say line with a reply text", "companion/src/loop.mjs", fx("export const f = (text) => say(¤reply: §{text}¤);"), "text"],
      ["a log line with the messages", "companion/src/loop.mjs", "export const f = (log, messages) => log.info(messages);", "messages"],
      ["a log line with a candidates array", "companion/src/log.mjs", "export const f = (logger, candidates) => logger.task(candidates);", "candidates"],
    ];
    const GOOD_COMPANION: ReadonlyArray<readonly [string, string, string]> = [
      ["a note with counts and the payload as the fourth argument", FILE, fx("export const f = (ctx, candidates) => done(ctx, 'FOUND', ¤read §{candidates.length} cards¤, { candidates });")],
      ["a result with the messages as the payload", FILE, fx("export const f = (ctx, messages) => done(ctx, 'NEW_MESSAGES', ¤read §{messages.length}¤, { messages });")],
      ["a rehearsal note with numbers", FILE, fx("export const f = (shown) => rehearsed(¤counted §{shown} cards¤, { outcome: 'DONE', code: 'FOUND' });")],
      ["a failure with a fixed sentence", FILE, "export const f = (ctx, error) => failed(ctx, failureCodeOf(error), 'The search stopped.');"],
      ["an element name in a browser error (not a card)", "companion/src/browser-x.mjs", fx("export const f = (name) => { throw new Error(¤unknown element name: §{name}¤); };")],
      ["a fixed log line", "companion/src/loop.mjs", "export const f = (log, task) => log.task(task.kind, task.task_id, 'CLAIMED');"],
      ["an error name in a say line", "companion/src/loop.mjs", "export const f = (say, error) => say(error instanceof Error && error.name.startsWith('Browser') ? error.message : 'The browser cannot be used.');"],
    ];
    it("a violation fails S24 in companion/src, and the card name and link count as personal data in the task steps", () => {
      const files: Record<string, string> = {};
      const paths: string[] = [];
      BAD_COMPANION.forEach(([, file, code], i) => {
        const p = file.replace(/(\.[a-z]+)$/, `-${i}$1`);
        paths.push(p);
        files[p] = code;
      });
      const r = run(files);
      expect(r.code, r.out).toBe(1);
      BAD_COMPANION.forEach(([what, , , name], i) => {
        const hit = hitOf(r, paths[i], R.s24);
        expect(hit, `${what}: ${r.out}`).toBeDefined();
        expect(hit!.detail, what).toContain(name);
      });
    });
    it("conforming statements pass", () => {
      const files: Record<string, string> = {};
      GOOD_COMPANION.forEach(([, file, code], i) => { files[file.replace(/(\.[a-z]+)$/, `-${i}$1`)] = code; });
      const r = run(files);
      expect(r.code, clean(r)).toBe(0);
      expect(mine(r)).toEqual([]);
    });
    it("a test file in companion/test is out of scope", () => {
      const r = run({ "companion/test/a.test.mjs": "export const f = (messages) => console.log(messages);" });
      expect(rulesOf(r, "companion/test/a.test.mjs")).not.toContain(R.s24);
    });
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// S25: the two reading tasks cannot act (cases start from the real files)
// ---------------------------------------------------------------------------------------------------------------------

const FIND = "companion/src/tasks/find-contacts.mjs";
const REPLY = "companion/src/tasks/check-reply.mjs";
const COMMON = "companion/src/tasks/common.mjs";
const INDEX = "companion/src/tasks/index.mjs";

/** The four real files of the reading tasks, with some replaced. */
function tasks(over: Record<string, string> = {}): Result {
  return run({ [FIND]: real(FIND), [REPLY]: real(REPLY), [COMMON]: real(COMMON), [INDEX]: real(INDEX), ...over });
}

describe("S25: the real reading tasks pass, and each way of letting them act fails", () => {
  it("positive control: the four real task files together raise no S25 finding", () => {
    const r = tasks();
    expect(r.hits.filter((h) => h.rule.startsWith("S25 ")), r.out).toEqual([]);
  });

  /** [what, file, anchor, replacement, rule, a word the message must contain] */
  const MUTATIONS: ReadonlyArray<readonly [string, string, string, string, string, RegExp]> = [
    // find-contacts.mjs
    ["the people search may click a result card", FIND, "const port = restrictPort(ctx.port, []);", 'const port = restrictPort(ctx.port, ["resultCard"]);', R.find, /restrictPort\(ctx\.port, \[\]\)/],
    ["the people search runs on the unrestricted port", FIND, "const port = restrictPort(ctx.port, []);", "const port = ctx.port;", R.find, /restrictPort\(ctx\.port, \[\]\)/],
    ["the people search clicks", FIND, "await port.open(target);", 'await port.open(target);\n    await port.click("LEAKCHECK_S25_A");', R.find, /browser action directly/],
    ["the people search types", FIND, "await port.open(target);", 'await port.open(target);\n    await port.type("LEAKCHECK_S25_A", "x");', R.find, /browser action directly/],
    ["the people search presses a key", FIND, "await port.open(target);", 'await port.open(target);\n    await ctx.port.keyboard.press("Enter");', R.find, /browser action directly/],
    ["the people search opens a profile address", FIND, "await port.open(target);", 'await port.open("https://www.linkedin.com/in/LEAKCHECK_S25_A/");', R.find, /address other than/],
    ["the people search opens a second page", FIND, "await port.open(target);", "await port.open(target);\n    await port.open(task.profile_url);", R.find, /address other than/],
    ["the people search builds no address with buildPeopleSearchUrl", FIND, "const target = buildPeopleSearchUrl(", "const target = String(", R.find, /buildPeopleSearchUrl/],
    ["the people search imports the click helper", FIND, 'import { done, failed, failureCodeOf, needsPerson, rehearsed, restrictPort, stoppedBy } from "./common.mjs";', 'import { clickNamed, done, failed, failureCodeOf, needsPerson, rehearsed, restrictPort, stoppedBy } from "./common.mjs";', R.find, /imports clickNamed from \.\/common\.mjs/],
    ["the people search imports the profile opener", FIND, 'import { done, failed, failureCodeOf, needsPerson, rehearsed, restrictPort, stoppedBy } from "./common.mjs";', 'import { done, failed, failureCodeOf, needsPerson, openProfile, rehearsed, restrictPort, stoppedBy } from "./common.mjs";', R.find, /imports openProfile from \.\/common\.mjs/],
    ["the people search imports the whole common module", FIND, 'import { done, failed, failureCodeOf, needsPerson, rehearsed, restrictPort, stoppedBy } from "./common.mjs";', 'import * as common from "./common.mjs";\nimport { done, failed, failureCodeOf, needsPerson, rehearsed, restrictPort, stoppedBy } from "./common.mjs";', R.find, /as a whole/],
    ["the people search imports the message task", FIND, 'import { detectBlocker } from "../detect.mjs";', 'import { detectBlocker } from "../detect.mjs";\nimport { runMessage } from "./message.mjs";', R.find, /imports \.\/message\.mjs/],
    ["the people search loads a module at run time", FIND, "const { task } = ctx;", 'const { task } = ctx;\n  const more = await import("./message.mjs");', R.find, /import\( or require\(/],
    ["the people search reads text with read( instead of readCards(", FIND, 'seen = await port.read(["resultList", "resultEmpty", "resultCard"], { countOnly: true });', 'seen = await port.read(["resultCardName", "resultCardHeadline"]);', R.find, /countOnly/],
    ["the people search names the profile guard", FIND, "const shown = seen.resultCard.count;", "const shown = seen.resultCard.count;\n    void onProfilePage;", R.find, /names onProfilePage/],
    ["the people search names the Send button", FIND, "const shown = seen.resultCard.count;", 'const shown = seen.resultCard.count;\n    void "sendMessageButton";', R.find, /names sendMessageButton/],
    // check-reply.mjs
    ["the reply reading may click one more element", REPLY, 'const CLICKABLE = ["messageButton", "closeConversationButton"];', 'const CLICKABLE = ["messageButton", "closeConversationButton", "sendMessageButton"];', R.reply, /CLICKABLE is not exactly/],
    ["the reply reading may click the Connect button", REPLY, "const port = restrictPort(ctx.port, CLICKABLE);", 'const port = restrictPort(ctx.port, ["messageButton", "closeConversationButton", "connectButton"]);', R.reply, /restrictPort\(ctx\.port, CLICKABLE\)/],
    ["the reply reading runs on the unrestricted port", REPLY, "const port = restrictPort(ctx.port, CLICKABLE);", "const port = ctx.port;", R.reply, /restrictPort\(ctx\.port, CLICKABLE\)/],
    ["the reply reading clicks the Send button", REPLY, 'await clickNamed(step, "messageButton");', 'await clickNamed(step, "sendMessageButton");', R.reply, /clickNamed on something other than/],
    ["the reply reading clicks a name it computes", REPLY, 'await clickNamed(step, "messageButton");', "await clickNamed(step, state.which);", R.reply, /clickNamed on something other than/],
    ["the reply reading imports the typing helper", REPLY, "AMBIGUOUS_NOTE, clickNamed, done,", "AMBIGUOUS_NOTE, clickNamed, typeNamed, done,", R.reply, /imports typeNamed from \.\/common\.mjs/],
    ["the reply reading types into the message box", REPLY, 'await clickNamed(step, "messageButton");', 'await clickNamed(step, "messageButton");\n    await port.type("messageBox", "LEAKCHECK_S25_B");', R.reply, /browser action directly/],
    ["the reply reading fills the message box", REPLY, 'await clickNamed(step, "messageButton");', 'await clickNamed(step, "messageButton");\n    await ctx.port.fill("messageBox", "LEAKCHECK_S25_B");', R.reply, /browser action directly/],
    ["the reply reading reads the message box text (a half-written message)", REPLY, 'port.read(["theirMessage"])', 'port.read(["messageBox"])', R.reply, /theirMessage/],
    ["the reply reading reads the person's own messages as text", REPLY, 'port.read(["theirMessage"])', 'port.read(["ownMessage"])', R.reply, /theirMessage/],
    ["the reply reading reads result cards", REPLY, 'await clickNamed(step, "messageButton");', 'await clickNamed(step, "messageButton");\n    await port.readCards(5);', R.reply, /reads result cards/],
    ["the reply reading opens an address itself", REPLY, 'await clickNamed(step, "messageButton");', 'await clickNamed(step, "messageButton");\n    await port.open("https://www.linkedin.com/in/LEAKCHECK_S25_B/");', R.reply, /opens an address itself/],
    ["the reply reading imports the message task", REPLY, 'import { detectBlocker } from "../detect.mjs";', 'import { detectBlocker } from "../detect.mjs";\nimport { runMessage } from "./message.mjs";', R.reply, /imports \.\/message\.mjs/],
    ["the reply reading names the Connect button", REPLY, "const theirs = seen.theirMessage.count;", 'const theirs = seen.theirMessage.count;\n    void "connectButton";', R.reply, /names connectButton/],
    // common.mjs (restrictPort)
    ["restrictPort lets a step type", COMMON, '    type: async () => {\n      throw new Error("this step may not type");\n    },', "    type: (name, text) => port.type(name, text),", R.port, /type always throw|type, fill, press or evaluate/],
    ["restrictPort passes a click on any element", COMMON, 'if (!clicks.includes(name)) throw new Error("this step may not click that element");', "", R.port, /refuses a click on an element that is not on its list/],
    ["there is no restrictPort", COMMON, "export function restrictPort(", "export function restrictPortOld(", R.port, /no restrictPort function/],
    // index.mjs
    ["the reply reading kind runs the message task", INDEX, "CHECK_REPLY: runCheckReply", "CHECK_REPLY: runMessage", R.index, /CHECK_REPLY is not run by runCheckReply/],
    ["the people search kind runs the reply reading", INDEX, "FIND_CONTACTS: runFindContacts", "FIND_CONTACTS: runCheckReply", R.index, /FIND_CONTACTS is not run by runFindContacts/],
  ];

  it("each mutation of the real files fails with its S25 rule, names the file and the reason, and prints no line of the file", () => {
    for (const [what, file, anchor, replacement, rule, reason] of MUTATIONS) {
      const r = tasks({ [file]: mutate(file, anchor, replacement) });
      expect(r.code, `${what}: ${r.out}`).toBe(1);
      const hit = r.hits.find((h) => h.file === file && h.rule === rule && reason.test(h.detail));
      expect(hit, `${what}: wanted ${rule} / ${reason} in ${file}\n${r.out}`).toBeDefined();
      expect(r.out, what).not.toMatch(/LEAKCHECK/);
    }
  }, 120_000);

  it("a reading task that exists without the common module, or an index that names a task whose file is missing, fails", () => {
    const noCommon = run({ [FIND]: real(FIND) });
    expect(rulesOf(noCommon, COMMON), noCommon.out).toContain(R.port);
    const noFile = run({ [INDEX]: real(INDEX), [COMMON]: real(COMMON), [REPLY]: real(REPLY) });
    expect(rulesOf(noFile, INDEX), noFile.out).toContain(R.index);
  });
  it("a project with no companion tasks at all raises no S25 finding", () => {
    const r = run({ "lib/a.ts": "export const a = 1;\n" });
    expect(r.code, clean(r)).toBe(0);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// S26: the system-only entry points (a pinned allow-list)
// ---------------------------------------------------------------------------------------------------------------------

/**
 * THE ALLOW-LIST OF S26, pinned. Each list is the set of files that may name a system-only entry point of the people search, the reply reading or the answers. If a new file needs to name one, the set of
 * code that can stop a contact, close a thread, record a result or store a reply text has WIDENED: a person from WS-SEC reviews why, then edits BOTH the list in scripts/safety-scan/scan.mjs and this table in
 * the same change. A list that grows without this table changing fails this test, on purpose. An entry that ends with / is a folder.
 */
const EXPECTED_S26 = {
  recordOutcomeAsSystem: ["lib/server/outreach-service.ts", "lib/server/reply-service.ts", "lib/server/reply-answer-service.ts"],
  suppressCompanyAsSystem: ["lib/server/reply-store.ts", "lib/server/fake-store.ts", "lib/server/reply-service.ts"],
  markContactDoNotContact: ["lib/server/reply-store.ts", "lib/server/linkedin-store.ts", "lib/server/fake-store.ts", "lib/server/reply-service.ts"],
  closeThread: ["lib/server/reply-store.ts", "lib/server/linkedin-store.ts", "lib/server/fake-store.ts", "lib/server/reply-answer-service.ts"],
  insertReplies: ["lib/server/reply-store.ts", "lib/server/fake-store.ts", "lib/server/reply-service.ts"],
  purgeExpiredReplies: ["lib/server/reply-store.ts", "lib/server/fake-store.ts", "lib/server/autopilot-reply-read-step.ts"],
  processReplyRead: ["lib/server/reply-service.ts", "lib/server/companion-result-service.ts"],
  classifyStoredReply: ["lib/server/reply-service.ts", "lib/server/autopilot-reply-read-step.ts"],
  handleClassifiedReply: ["lib/server/reply-answer-service.ts", "lib/server/autopilot-answer-step.ts"],
  askReplyClassifier: ["lib/server/reply-classify-seam.ts", "lib/server/reply-service.ts"],
  askReplyAnswer: ["lib/server/reply-answer-seam.ts", "lib/server/reply-answer-service.ts"],
  runPeopleStep: ["lib/server/autopilot-people-step.ts", "lib/server/autopilot-tick-service.ts"],
  runReplyReadStep: ["lib/server/autopilot-reply-read-step.ts", "lib/server/autopilot-tick-service.ts"],
  runAnswerStep: ["lib/server/autopilot-answer-step.ts", "lib/server/autopilot-tick-service.ts"],
  reply_to_id: ["lib/contracts/", "lib/domain/draft-facts.ts", "lib/server/autopilot-core.ts", "lib/server/autopilot-gate.ts", "lib/server/draft-store.ts", "lib/server/linkedin-queue-service.ts", "lib/server/reply-answer-service.ts"],
} as const satisfies Record<string, readonly string[]>;

describe("S26: the system-only entry points are named only in the reviewed files (pinned allow-list)", () => {
  it("the list in scan.mjs equals the table in this test, word for word", () => {
    const src = readFileSync(SCAN, "utf8");
    const m = /\/\/ S26-ALLOW-LIST-BEGIN\r?\nconst S26_ALLOWED = (\{[\s\S]*?\});\r?\n\/\/ S26-ALLOW-LIST-END/.exec(src);
    expect(m, "the S26 allow-list literal (between the S26-ALLOW-LIST markers) is missing from scan.mjs").not.toBeNull();
    expect(JSON.parse(m![1])).toEqual(EXPECTED_S26);
  });
  it("the pinned lists name no test file, mock, companion file, tests/ file or safety-scan file (those are out of scope, not allowed), and every listed file exists", () => {
    for (const [key, list] of Object.entries(EXPECTED_S26)) {
      for (const f of list as readonly string[]) {
        expect(f, key).not.toMatch(/\.test\.|^tests\/|^companion\/|^lib\/ui\/mocks\/|^scripts\/safety-scan\//);
        if (!f.endsWith("/")) expect(() => readFileSync(resolve(process.cwd(), f), "utf8"), `${key}: ${f} does not exist`).not.toThrow();
      }
    }
  });

  /** A spread of paths: every allowed file of every list, and the places a widening would most likely go. */
  const PROBES = [
    "lib/server/reply-service.ts", "lib/server/reply-answer-service.ts", "lib/server/reply-store.ts", "lib/server/fake-store.ts", "lib/server/linkedin-store.ts", "lib/server/outreach-service.ts",
    "lib/server/autopilot-reply-read-step.ts", "lib/server/autopilot-answer-step.ts", "lib/server/autopilot-people-step.ts", "lib/server/autopilot-tick-service.ts", "lib/server/companion-result-service.ts",
    "lib/server/reply-classify-seam.ts", "lib/server/reply-answer-seam.ts", "lib/server/draft-store.ts", "lib/server/autopilot-core.ts", "lib/server/autopilot-gate.ts", "lib/server/linkedin-queue-service.ts",
    "lib/domain/draft-facts.ts", "lib/contracts/draft.ts", "lib/contracts/replies.ts", "lib/server/replies-service.ts", "lib/server/people-service.ts", "lib/server/store.ts", "lib/server/supabase-store.ts",
    "lib/server/draft-service.ts", "lib/server/draft-autopilot.ts", "lib/server/followup-service.ts", "lib/server/companion-claim-service.ts", "lib/server/linkedin-contacts-service.ts",
    "app/api/replies/route.ts", "app/api/replies/[id]/route.ts", "app/api/drafts/[id]/approve/route.ts", "app/api/companion/result/route.ts", "app/api/linkedin/tasks/route.ts",
    "components/replies/RepliesView.tsx", "components/approvals/ApprovalView.tsx", "lib/ui/replies.ts", "scripts/tool.mjs", "supabase/functions/x/index.ts", "instrumentation.ts", "src/other.ts",
  ];
  const allowed = (name: keyof typeof EXPECTED_S26, p: string): boolean => (EXPECTED_S26[name] as readonly string[]).some((a) => (a.endsWith("/") ? p.startsWith(a) : p === a));
  it("each identifier is allowed exactly in its own list and refused in every other probe path, in a call, a reference, an import and a string", () => {
    for (const name of Object.keys(EXPECTED_S26) as (keyof typeof EXPECTED_S26)[]) {
      const shapes = [`export const x = ${name};`, `export const y = () => store.${name}(1, 2);`, `import { ${name} } from "./somewhere";\nexport const z = 1;`, `export const w = "${name}";`];
      for (const code of shapes) {
        const files: Record<string, string> = {};
        for (const p of PROBES) files[p] = code;
        const r = run(files);
        for (const p of PROBES) expect(rulesOf(r, p).includes(R.entry), `${name} in ${p} (allowed: ${allowed(name, p)}) for: ${code}`).toBe(!allowed(name, p));
      }
    }
  }, 120_000);
  it("passes in a comment, in a longer or shorter name, in a test file, in tests/, in lib/ui/mocks and in companion/", () => {
    const names = Object.keys(EXPECTED_S26);
    const code = [`// ${names.join(", ")} appear only in this comment`, `/* ${names.join(" ")} */`, `export const ok = [${names.map((n) => `${n}Rows`).join(", ")}, ${names.map((n) => `my_${n}`).join(", ")}, ${names.map((n) => `$${n}`).join(", ")}];`].join("\n");
    const all = `export const x = [${names.join(", ")}];`;
    const r = run({
      "lib/server/other-service.ts": code, "components/Box.tsx": code,
      "lib/server/other.test.ts": all, "components/Box.test.tsx": all, "tests/support/helper.ts": all, "tests/security/some.test.ts": all, "lib/ui/mocks/replies-seed.ts": all, "companion/src/a.mjs": all,
    });
    expect(r.code, clean(r)).toBe(0);
    expect(r.hits.filter((h) => h.rule === R.entry)).toEqual([]);
  });
  it("a message names the rule, the file and the entry point, with a line number, and never prints a line of the file", () => {
    const r = run({ "lib/server/leak.ts": "export const a = 1;\nexport const LEAKCHECK_S26 = markContactDoNotContact; // LEAKCHECK_S26_TEXT\n" });
    expect(r.code).toBe(1);
    expect(r.out).not.toMatch(/LEAKCHECK/);
    const hit = hitOf(r, "lib/server/leak.ts", R.entry);
    expect(hit?.detail).toMatch(/^names markContactDoNotContact, a system-only entry point .*; it may appear only in lib\/server\/reply-store\.ts.* \(line 2\)$/);
  });

  describe("the human side never reaches the reply machinery", () => {
    /** [a place, the line it holds] */
    const BAD_IMPORTS: ReadonlyArray<readonly [string, string]> = [
      ["app/api/replies/a/route.ts", `import { processReplyRead } from "@/lib/server/reply-service";`],
      ["app/(ui)/(protected)/(app)/replies/b/page.tsx", `import { handleClassifiedReply } from "@/lib/server/reply-answer-service";`],
      ["components/replies/C.tsx", `import { x } from "@/lib/server/people-service";`],
      ["app/api/replies/d/route.ts", `import { runAnswerStep } from "@/lib/server/autopilot-answer-step";`],
      ["components/replies/E.tsx", `import { runReplyReadStep } from "../../lib/server/autopilot-reply-read-step.ts";`],
      ["app/api/replies/f/route.ts", `import { x } from "../../../../lib/server/reply-classify-seam";`],
      ["components/replies/G.tsx", `import "@/lib/server/reply-answer-seam";`],
      ["app/api/replies/h/route.ts", `export { x } from "@/lib/server/autopilot-people-step";`],
      ["components/replies/I.tsx", `const m = await import("@/lib/server/reply-service");`],
    ];
    it("fails for a route or a screen that imports it, however the path is written", () => {
      const files: Record<string, string> = {};
      for (const [p, line] of BAD_IMPORTS) files[p] = `${line}\nexport const y = 1;\n`;
      const r = run(files);
      expect(r.code, r.out).toBe(1);
      for (const [p, line] of BAD_IMPORTS) expect(rulesOf(r, p), line).toContain(R.routes);
    });
    it("passes for the person's own reply service, and for a server file that imports the machinery (a service may)", () => {
      const r = run({
        "app/api/replies/route.ts": `import { listReplies } from "@/lib/server/replies-service";\nexport const GET = async () => Response.json(await listReplies());\n`,
        "lib/server/replies-service.ts": `export const listReplies = async () => [];\n`,
        "lib/server/autopilot-tick-service.ts": `import { runAnswerStep } from "./autopilot-answer-step";\nexport const tick = () => runAnswerStep;\n`,
      });
      expect(r.hits.filter((h) => h.rule === R.routes)).toEqual([]);
    });
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// S27: the reply prompts and the answer writer (cases start from the real files)
// ---------------------------------------------------------------------------------------------------------------------

const P_ANSWER = "lib/ai/prompts-reply-answer.ts";
const P_CLASSIFY = "lib/ai/prompts-reply-classify.ts";
const C_REPLIES = "lib/contracts/replies.ts";
const S_ANSWER = "lib/server/reply-answer-service.ts";

function prompts(over: Record<string, string> = {}): Result {
  return run({ [P_ANSWER]: real(P_ANSWER), [P_CLASSIFY]: real(P_CLASSIFY), [C_REPLIES]: real(C_REPLIES), [S_ANSWER]: real(S_ANSWER), ...over });
}

describe("S27: the real reply prompts and answer writer pass, and each way of letting a stranger's text into an instruction fails", () => {
  it("positive control: the real files raise no S27 finding", () => {
    const r = prompts();
    expect(r.hits.filter((h) => h.rule.startsWith("S27 ")), r.out).toEqual([]);
  });

  /** [what, file, anchor, replacement, rule, a pattern the message must match] */
  const MUTATIONS: ReadonlyArray<readonly [string, string, string, string, string, RegExp]> = [
    ["the answer system prompt interpolates the reply text", P_ANSWER, "The block labelled ${REPLY_TEXT_BLOCK} holds", "The block labelled ${replyText} holds", R.system, /not made of ALL-CAPS constants/],
    ["the answer system prompt interpolates a caller's variable", P_ANSWER, "The block labelled ${REPLY_TEXT_BLOCK} holds", "The block labelled ${origin} holds", R.system, /not made of ALL-CAPS constants/],
    ["the answer system prompt names a web address", P_ANSWER, "You write ONE short answer", "Send people to https://LEAKCHECK-S27.example. You write ONE short answer", R.system, /web address/],
    ["the classify system prompt interpolates the reply text", P_CLASSIFY, "<${DATA_BLOCK_TAG} source=", "<${text} source=", R.system, /not made of ALL-CAPS constants/],
    ["the reply text enters the answer block without escaping", P_ANSWER, "[escapeDataBlock(redactForAi(text))]", "[redactForAi(text)]", R.prompt, /without escapeDataBlock\( or safe\(/],
    ["the reply text enters the answer block raw", P_ANSWER, "[escapeDataBlock(redactForAi(text))]", "[text]", R.prompt, /without escapeDataBlock\( or safe\(/],
    ["the reply text enters the classify message without escaping", P_CLASSIFY, "${escapeDataBlock(redactForAi(text))}", "${redactForAi(text)}", R.prompt, /without escapeDataBlock\( or safe\(/],
    ["the reply text enters the classify message raw", P_CLASSIFY, "${escapeDataBlock(redactForAi(text))}", "${text}", R.prompt, /without escapeDataBlock\( or safe\(/],
    ["the answer message joins the reply text with +", P_ANSWER, "`Prompt version: ${REPLY_ANSWER_PROMPT_VERSION}`,", '"x" + job.reply_text,\n    `Prompt version: ${REPLY_ANSWER_PROMPT_VERSION}`,', R.prompt, /joins a reply text/],
    ["the answer job is no longer strict", P_ANSWER, "  .strict();\nexport type ReplyAnswerJob", "  ;\nexport type ReplyAnswerJob", R.strict, /ReplyAnswerJob\) is not \.strict\(\)/],
    ["the answer message is built before the job is checked", P_ANSWER, "const job = checkedReplyAnswerJob(input);\n  const blocks", "const job = input as ReplyAnswerJob;\n  const blocks", R.strict, /does not start with checkedReplyAnswerJob/],
    ["the booking link is no longer held to a plain https address", P_ANSWER, 'if (!/^https:\\/\\/[^\\s<>"\'`]+$/i.test(parsed.data.booking_link))', "if (false)", R.strict, /plain https check/],
    ["the AI answer contract is no longer strict", C_REPLIES, "  .strict();\nexport type AiReplyDraft", "  ;\nexport type AiReplyDraft", R.strict, /AiReplyDraft is not \.strict\(\)/],
    ["the AI classification contract is no longer strict", C_REPLIES, "  .strict();\nexport type AiReplyClassification", "  ;\nexport type AiReplyClassification", R.strict, /AiReplyClassification is not \.strict\(\)/],
    ["the answer service saves a draft without the answer rules", S_ANSWER, "validateAnswer(answer.text,", "lookupAnswer(answer.text,", R.checked, /without calling validateAnswer\(/],
    ["the answer service saves a draft without checking the booking link", S_ANSWER, "holdsBookingLink(answer.text, link_)", "true", R.checked, /without calling holdsBookingLink\(/],
  ];
  const FILE_OF: Record<string, string> = { [P_ANSWER]: P_ANSWER, [P_CLASSIFY]: P_CLASSIFY, [C_REPLIES]: C_REPLIES, [S_ANSWER]: S_ANSWER };

  it("each mutation of the real files fails with its S27 rule, names the file and the reason, and prints no line of the file", () => {
    for (const [what, file, anchor, replacement, rule, reason] of MUTATIONS) {
      const r = prompts({ [file]: mutate(file, anchor, replacement) });
      expect(r.code, `${what}: ${r.out}`).toBe(1);
      const hit = r.hits.find((h) => h.file === FILE_OF[file] && h.rule === rule && reason.test(h.detail));
      expect(hit, `${what}: wanted ${rule} / ${reason} in ${file}\n${r.out}`).toBeDefined();
      expect(r.out, what).not.toMatch(/LEAKCHECK/);
    }
  }, 120_000);

  it("a prompt file that has no SYSTEM_PROMPT constant fails (the rule could not check it)", () => {
    const r = run({ [P_CLASSIFY]: "export const x = 1;\n" });
    expect(rulesOf(r, P_CLASSIFY), r.out).toContain(R.system);
  });
  it("a system prompt made of constants only, with a list of constants filtered and joined, passes", () => {
    const r = run({ "lib/ai/prompts-reply-classify.ts": fx("export const REPLY_CLASSIFY_SYSTEM_PROMPT = ¤Block <§{DATA_BLOCK_TAG}>. Reasons: §{REASONS.filter((r) => !CODE_ONLY.includes(r)).join(', ')}. Plain text.¤;\n") });
    expect(r.hits.filter((h) => h.rule.startsWith("S27 ")), r.out).toEqual([]);
  });
  it("a project without the prompt files, the contract or the service raises no S27 finding", () => {
    const r = run({ "lib/ai/other.ts": "export const a = 1;\n" });
    expect(r.code, clean(r)).toBe(0);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// S28: the CR-018 migrations
// ---------------------------------------------------------------------------------------------------------------------

describe("S28: the migrations of CR-018 keep their tables closed and their functions pinned", () => {
  const MIG = "supabase/migrations/20261217030000_be_cr018_things.sql";
  const LATER = "supabase/migrations/20261218010000_be_other_change.sql";
  const GOOD_SQL = `-- a conforming CR-018 migration
create table if not exists public.things (id uuid primary key, org_id uuid not null);
alter table public.things enable row level security;
revoke all on public.things from public, anon, authenticated, service_role;
grant select, insert, update on public.things to service_role;

create or replace function private.cr018_check_things()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  return new;
end;
$$;
revoke all on function private.cr018_check_things() from public, anon, authenticated;

create or replace function public.cr018_take_thing(p_org uuid)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
begin
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.cr018_take_thing(uuid) from public, anon, authenticated;
grant execute on function public.cr018_take_thing(uuid) to service_role;
`;
  const withExtra = (extra: string): string => `${GOOD_SQL}\n${extra}\n`;
  const without = (what: string): string => {
    if (!GOOD_SQL.includes(what)) throw new Error(`fixture anchor missing: ${what}`);
    return GOOD_SQL.replace(what, "");
  };
  const scanSql = (sql: string, more: Record<string, string> = {}): Result => run({ [MIG]: sql, ...more });

  it("positive control: a conforming migration passes the whole scan", () => {
    const r = scanSql(GOOD_SQL);
    expect(r.code, clean(r)).toBe(0);
    expect(mine(r)).toEqual([]);
  });

  /** [what, the migration, extra files, the rule, the file it is reported in, a pattern the message must match] */
  const BAD: ReadonlyArray<readonly [string, string, Record<string, string>, string, string, RegExp]> = [
    ["a policy on a CR-018 table", withExtra("create policy things_read on public.things for select to authenticated using (org_id is not null);"), {}, R.policy, MIG, /policy is created on things/],
    ["a policy on a CR-018 table, added by a LATER migration", GOOD_SQL, { [LATER]: "create policy things_read on public.things for select to authenticated using (org_id is not null);\n" }, R.policy, LATER, /policy is created on things/],
    ["a grant to authenticated", withExtra("grant select on public.things to authenticated;"), {}, R.grant, MIG, /granted to authenticated/],
    ["a grant to the service role and authenticated", withExtra("grant select, insert on public.things to service_role, authenticated;"), {}, R.grant, MIG, /granted to authenticated/],
    ["a grant to authenticated by a LATER migration", GOOD_SQL, { [LATER]: "grant all on table public.things to authenticated;\n" }, R.grant, LATER, /granted to authenticated/],
    ["a grant to public", withExtra("grant select on public.things to public;"), {}, R.grant, MIG, /granted to public/],
    ["an invoker function with no search_path", GOOD_SQL.replace("security invoker\nset search_path = ''", "security invoker"), {}, R.path, MIG, /cr018_take_thing does not say set search_path = ''/],
    ["a definer function with a search_path of public", GOOD_SQL.replace("security definer\nset search_path = ''", "security definer\nset search_path = public"), {}, R.path, MIG, /cr018_check_things does not say set search_path = ''/],
    ["a function that is not revoked", without("revoke all on function public.cr018_take_thing(uuid) from public, anon, authenticated;\n"), {}, R.closed, MIG, /cr018_take_thing is not revoked/],
    ["a function revoked from anon and authenticated but not from public", GOOD_SQL.replace("function private.cr018_check_things() from public, anon, authenticated", "function private.cr018_check_things() from anon, authenticated"), {}, R.closed, MIG, /cr018_check_things is not revoked/],
    ["a function that signed-in users may execute", withExtra("grant execute on function public.cr018_take_thing(uuid) to authenticated;"), {}, R.closed, MIG, /may be run by authenticated/],
    ["a function that anon may execute", withExtra("grant execute on function public.cr018_take_thing(uuid) to anon, service_role;"), {}, R.closed, MIG, /may be run by anon/],
  ];
  it("each violation fails with its S28 rule, naming the migration and the reason, and prints no line of the file", () => {
    for (const [what, sql, more, rule, file, reason] of BAD) {
      const r = scanSql(`${sql}\n-- LEAKCHECK_S28\n`, more);
      expect(r.code, `${what}: ${r.out}`).toBe(1);
      const hit = r.hits.find((h) => h.file === file && h.rule === rule && reason.test(h.detail));
      expect(hit, `${what}: wanted ${rule} / ${reason} in ${file}\n${r.out}`).toBeDefined();
      expect(r.out, what).not.toMatch(/LEAKCHECK/);
    }
  }, 120_000);

  it("a migration that is not a CR-018 file is not held to S28 (its own tables, policies and functions are checked by S7 to S11 only)", () => {
    const other = "supabase/migrations/20261201010000_be_other.sql";
    const r = run({
      [other]: `create table if not exists public.plain (id uuid primary key, org_id uuid not null);
alter table public.plain enable row level security;
create policy plain_read on public.plain for select to authenticated using (org_id is not null);
create or replace function public.plain_fn() returns int language sql security invoker as $$ select 1 $$;
`,
    });
    expect(r.hits.filter((h) => h.rule.startsWith("S28 ")), r.out).toEqual([]);
  });
  it("the grant of a CR-018 table to the service role alone, with a longer privilege list, passes", () => {
    const r = scanSql(withExtra("grant select, insert, update, delete on public.things to service_role;"));
    expect(r.hits.filter((h) => h.rule.startsWith("S28 ")), r.out).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// The messages and the real repository
// ---------------------------------------------------------------------------------------------------------------------

describe("S24 to S28: a message names the rule, the file and a reason in plain words", () => {
  it("every finding of a run with one violation of each rule has the S2x rule id, a file path and a reason, and never a line of the file", () => {
    const r = run({
      "lib/server/a.ts": "export const f = (store: any, card: any) => store.audit({ details: { headline: card.headline, LEAKCHECK_A: 1 } });\n",
      [FIND]: mutate(FIND, "const port = restrictPort(ctx.port, []);", "const port = ctx.port; // LEAKCHECK_B"),
      [COMMON]: real(COMMON),
      "lib/server/b.ts": "export const LEAKCHECK_C = suppressCompanyAsSystem;\n",
      "app/api/replies/x/route.ts": 'import { processReplyRead } from "@/lib/server/reply-service";\nexport const GET = async () => Response.json({});\n',
      [P_CLASSIFY]: mutate(P_CLASSIFY, "${escapeDataBlock(redactForAi(text))}", "${text}"),
      "supabase/migrations/20261217030000_be_cr018_things.sql": "create table public.things (id uuid primary key);\nalter table public.things enable row level security;\ngrant select on public.things to authenticated; -- LEAKCHECK_D\n",
    });
    expect(r.code).toBe(1);
    expect(r.out).not.toMatch(/LEAKCHECK/);
    const rules = new Set(mine(r).map((h) => h.rule.slice(0, 3)));
    expect([...rules].sort()).toEqual(["S24", "S25", "S26", "S27", "S28"]);
    for (const h of mine(r)) {
      expect(h.file, h.detail).toMatch(/^[\w./()[\]-]+$/);
      expect(h.detail.length, h.rule).toBeGreaterThan(30);
      expect(h.detail, h.rule).toMatch(/^(?:\S+\s+){5}\S+/);
    }
  });
});

describe("the real repository", () => {
  it("passes the whole scan with no S24 to S28 finding, and the pass line names S24 to S28", () => {
    const r = spawnSync(process.execPath, [SCAN], { cwd: process.cwd(), encoding: "utf8" });
    const out = `${r.stdout}${r.stderr}`;
    expect(r.status, out).toBe(0);
    expect(out).not.toMatch(/\[S2[4-8] /);
    expect(out).toMatch(/Safety scan passed: \d+ files checked against rules S1–S14, S18–S20, S21, S22, S23 and S24–S28\./);
  });
  it("the files the S25 and S27 rules look at exist where the rules expect them", () => {
    for (const f of [FIND, REPLY, COMMON, INDEX, P_ANSWER, P_CLASSIFY, C_REPLIES, S_ANSWER]) expect(() => real(f), f).not.toThrow();
  });
});
