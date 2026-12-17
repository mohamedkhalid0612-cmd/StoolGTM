/**
 * CR-018 phases F2 to F4 (WS-QA): PRIVACY of the people search and of the replies, on the real app with the mock AI and a fake companion (project-docs/cr018-kickoff.md, the privacy rules of
 * lib/contracts/replies.ts and lib/contracts/people.ts: a reply text, a contact name, a headline and a profile link are personal data; they are stored only where a screen strictly needs them and
 * are never in an audit row, a status, a summary, the held list, the bell, Home or an error). WRITTEN, NOT RUN by its author: the coordinator runs it after the 11 CR-018 migrations are applied and the
 * app is rebuilt and restarted. It never starts, stops or touches a server.
 *
 * NEEDS (the skip prints which is missing): the three Supabase variables; APP_BASE_URL = the MOCK-AI app on 3057 started with
 *   STOOL_ALLOW_DEV_PROVIDERS=1 AI_PROVIDER=mock RUN_DISPATCHER=inprocess AUTOPILOT_TICK_SECRET=<16+ characters>   and M5_READY=1; AUTOPILOT_TICK_SECRET in THIS process too (never printed).
 * Run one file at a time:   node node_modules/vitest/vitest.mjs run tests/acceptance/CR018-F501.test.ts --no-file-parallelism
 *
 * ONE SCENE SET, built once on first use (every case calls `world()`, so a case also runs alone), in organization W5 (decision roles, an offer, LinkedIn on, one computer, Autopilot on with find contacts,
 * read replies and answer replies on, and the booking link). Every marker is a made-up string with the run id: "Zqhead<runId>" in a headline, "Zqcard <runId> <tag>" as a card name, "zc-<runId>-<tag>" in a
 * card link, "Zqtext<runId><a-d>" in a reply text, "Zqmark <runId> <tag>" as a contact name.
 *   FIND   a researched company with no contact is searched (a real claim); the companion reports THREE cards (the right one, one of another company, one with a title that does not match): the right
 *          card is saved, the other two are stored nowhere, no headline is stored anywhere.
 *   READS  four delivered messages whose contacts write back: an INTERESTED one (answered, released, queued), a MEETING_CONFIRMED one (recorded), an UNSUBSCRIBE (stopped, suppressed) and a price question
 *          (handed over). Each reply text ends with its own marker.
 *
 * CASES:
 *   P1  premises: the search saved exactly the right card; the claim and the result answer carry no card text
 *   P2  premises: the four reads produced the four paths
 *   P3  no audit row of W5 (or of the other organization) holds a reply text, a name, a link, a headline or the booking link
 *   P4  the tables of W5: reply texts only in `replies`; contact names and links only in `outreach_contacts`; the other cards and every headline nowhere; the booking link only in the settings row and the answer
 *   P5  the answers of the screens (Autopilot status, summary, held, settings; LinkedIn usage, settings, tasks; Home; the bell; the tick's own answer) hold none of them, for an Admin, a Reviewer and a Researcher
 *   P6  the replies screen: exactly the contract's fields, the markers only in `text` and `contact_name`, only this organization's replies; another organization sees none and cannot touch one
 *   P7  refusals and errors hold no marker
 *   P8  (skipped, not testable here) the server's log lines
 *
 * ASSUMPTIONS (an unverifiable one is a TEST fault if a case fails on it; the message names it):
 *   - the delivered-message recipe of F102 N7 works live (seedDelivered); the mock classifier reads a reply that ends with an unknown word as it reads the same reply without it;
 *   - the audit table of W5 holds fewer than 1000 rows, and every table of SCAN_TABLES has an org_id column (a PostgREST read returns at most 1000 rows: a larger table would hide a leak);
 *   - the Home routes (/api/dashboard/summary and /activity) and the LinkedIn routes are readable by an Admin; a Researcher may get 403 on some (accepted), never a marker;
 *   - the LinkedIn task list shows contact names by design (it is the Reviewer's task screen): contact names are not looked for there, texts, other cards and headlines are;
 *   - the answer the mock writes does not copy the reply (rule A9), so no reply marker is in the answer draft.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ClaimResponse } from "../../lib/contracts/linkedin";
import { HAND_OVER_REASONS } from "../../lib/contracts/replies";
import { announceSkip, appBase, live } from "../support/env";
import {
  body, enable, expectError, leakCounts, leaksIn, lk, makeLight, pairDevice, runZone, setCompanyStatus, waitForGap, dbTasks, type FakeCompanion, type Leaks, type M5World,
} from "../support/cr016-live";
import { cr018SkipReason, runTick, switchOn, tickSkipReason, tickUntil } from "../support/cr018-live";
import {
  LONG, ROLES, answersOf, auditAll, auditRows, bellOf, cancelQueued, cardOf, companyName, contactsFull, dbFinds, dbReplies, detailsOf, handleReplyRaw, keysOf, makeRoleWorld, outreachRow, repliesRaw, retireResearched,
  runRead, scanTables, seedDelivered, sendCards, sendTexts, settle, textOfDraft, contactFull, type Card, type Delivered,
} from "../support/cr018-f2f4-live";
import { seedCompany } from "../support/m5";
import { createHarness, type Harness, type TestClient } from "../support/supabase";

const gate = cr018SkipReason(true) ?? tickSkipReason();
announceSkip("CR018-F501 (privacy of the search and the replies: needs the app, M5_READY=1 and AUTOPILOT_TICK_SECRET)", gate);

const REPLY_VIEW_KEYS = ["answer_draft_id", "class", "company", "contact_id", "contact_name", "expires_at", "hand_over", "id", "received_at", "state", "text"];
const slugOf = (c: Card): string => c.profile_url.split("/in/")[1] ?? "";

interface Scene { d: Delivered; text: string; resText: string }
interface Found { company: { id: string; name: string }; chosen: Card; decoys: Card[]; head: string; taskId: string; claimText: string; resText: string }
interface World { found: Found; a: Scene; b: Scene; c: Scene; p: Scene }

describe.skipIf(!!gate)("CR-018 F2 to F4: privacy of the people search and of the replies (real app, mock AI, fake companion)", () => {
  let h: Harness;
  let W5: M5World;
  let WX: M5World;
  let cW: FakeCompanion;
  let zone = "";
  let before: Leaks;
  let worldP: Promise<World> | null = null;
  const base = (): string => appBase!;
  const o5 = (): string => W5.org.id;
  const LINK = (): string => `https://cal.com/qa-${h.runId}`;
  const TXT = (tag: string): string => `Zqtext${h.runId}${tag}`;
  const world = (): Promise<World> => (worldP ??= buildWorld());
  const queuedFor = (d: Delivered) => dbTasks(h, o5(), `&kind=eq.MESSAGE&state=eq.QUEUED&contact_id=eq.${d.contact.id}`);
  const replyOf = async (s: Scene) => (await dbReplies(h, o5(), `&contact_id=eq.${s.d.contact.id}`))[0]!;

  /** The needles of the personal data, by group. */
  const groups = (w: World) => {
    const scenes = [w.a, w.b, w.c, w.p];
    return {
      texts: [...["a", "b", "c", "d"].map(TXT), "quick chat about it", "booked a time for Tuesday", "unsubscribe me from this", "How much does this cost"],
      names: scenes.flatMap((s) => [s.d.contact.name, s.d.contact.slug]),
      chosen: [w.found.chosen.name, slugOf(w.found.chosen)],
      decoys: w.found.decoys.flatMap((c) => [c.name, slugOf(c)]),
      head: [w.found.head],
    };
  };
  const everything = (w: World): string[] => {
    const g = groups(w);
    return [...g.texts, ...g.names, ...g.chosen, ...g.decoys, ...g.head];
  };

  async function buildWorld(): Promise<World> {
    // ---- FIND: a researched company with no contact, searched through a real claim ----
    const company = await seedCompany(W5, { name: companyName(h, "p5find") });
    const queued = await tickUntil(base(), async () => (await dbFinds(h, o5(), `&company_id=eq.${company.id}`)).length === 1, { tries: 8, delayMs: 1_500 });
    expect(queued.reached, `after ${queued.passes} passes the tick queued a search for the company (is find contacts on, are there decision roles?)`).toBe(true);
    await cancelQueued(W5, ["MESSAGE", "CHECK_REPLY", "CONNECT"]);
    await waitForGap(h, o5(), 2);
    const raw = await cW.claimRaw();
    const claim = body(raw, 200, ClaimResponse);
    expect(claim.task?.kind, `a search is handed out (reason: ${claim.reason})`).toBe("FIND_CONTACTS");
    const taskId = claim.task!.task_id;
    await settle(); // the claim starts a pass of its own: let it end before the result
    const head = `Zqhead${h.runId}`;
    const chosen = cardOf(h, "ok", `${ROLES[0]} at ${company.name} | ${head}`);
    const decoys = [cardOf(h, "other", `${ROLES[0]} at Otherfirm Holdings | ${head}`), cardOf(h, "intern", `Intern at ${company.name} | ${head}`)];
    const res = await sendCards(cW, taskId, [decoys[0]!, chosen, decoys[1]!]);
    expect(res.status, `the search result was accepted (HTTP ${res.status}: ${res.text.slice(0, 200)})`).toBe(200);
    await setCompanyStatus(W5, company.id, "ON_HOLD"); // nothing else of the tick may act on it
    const found: Found = { company, chosen, decoys, head, taskId, claimText: raw.text, resText: res.text };

    // ---- READS: four delivered messages whose contacts write back ----
    const mk = async (tag: string, text: string): Promise<Scene> => {
      const d = await seedDelivered(W5, cW.deviceId!, tag);
      const { res: r } = await runRead(W5, cW, d.contact.id, (id) => sendTexts(cW, id, [text]));
      expect(r.status, `the read result was accepted (HTTP ${r.status}: ${r.text.slice(0, 200)})`).toBe(200);
      return { d, text, resText: r.text };
    };
    const a = await mk("p5a", `Thanks for reaching out, this sounds good. I would be interested in a quick chat about it. ${TXT("a")}`);
    const b = await mk("p5b", `Thanks, I have booked a time for Tuesday. Looking forward to our call. ${TXT("b")}`);
    const c = await mk("p5c", `Please unsubscribe me from this. ${TXT("c")}`);
    const p = await mk("p5d", `How much does this cost? ${TXT("d")}`);
    const w = { found, a, b, c, p };
    const done = await tickUntil(base(), async () => {
      const ra = await replyOf(a);
      const rb = await replyOf(b);
      const rp = await replyOf(p);
      return (await queuedFor(a.d)).length >= 1 && ra.state === "ANSWERED" && rb.state === "CLOSED" && rp.state === "HANDED_OVER";
    }, { tries: 10, delayMs: 2_000 });
    expect(done.reached, `after ${done.passes} passes the four reads have run their paths (a: ${(await replyOf(a)).state}, b: ${(await replyOf(b)).state}, p: ${(await replyOf(p)).state})`).toBe(true);
    return w;
  }

  /** Reads one answer of a route as one person and returns the raw result (status and text). */
  const get = (c: TestClient, path: string) => c.app("GET", path);

  beforeAll(async () => {
    h = createHarness(live!, { appBase });
    before = await leakCounts(h);
    zone = runZone();
    W5 = await makeRoleWorld(h, "ap5a", ROLES, { offer: true });
    WX = await makeLight(h, "ap5x");
    await enable(W5.admin, zone, { message_wait_days_after_accept: 0, limits: { message_daily: 40 } });
    cW = await pairDevice(W5.admin, base(), "QA computer F501");
    await switchOn(W5.admin, { find_contacts: true, read_replies: true, answer_replies: true, booking_link: LINK() });
    console.info(`[CR018-F501] marker prefixes for a manual grep of the server log: Zqhead${h.runId}, Zqtext${h.runId}, Zqcard ${h.runId}, zc-${h.runId}, Zqmark ${h.runId}`);
  }, LONG);

  afterAll(async () => {
    await h?.cleanup();
    if (before) expect(await leakCounts(h), "this file leaves no organization, task, contact or computer behind").toEqual(before);
  }, LONG);

  beforeEach(async () => {
    if (worldP !== null) await cancelQueued(W5, ["MESSAGE", "CHECK_REPLY", "CONNECT"]);
    await retireResearched(W5);
  }, LONG);

  it("P1. premises: the search saved exactly the right card; the claim and the result answer carry no card text", async () => {
    const w = await world();
    const contacts = await contactsFull(h, o5(), `&company_id=eq.${w.found.company.id}`);
    expect(contacts.map((c) => [c.name, c.profile_url, c.source, c.added_by]), "exactly the card that names the company and a wanted title").toEqual([[w.found.chosen.name, w.found.chosen.profile_url, "companion_search", null]]);
    const searched = (await auditRows(h, o5(), ["LINKEDIN_PEOPLE_SEARCHED"])).filter((a) => a.target_id === w.found.taskId);
    expect([searched.length, detailsOf(searched[0]!).outcome, detailsOf(searched[0]!).cards], "the audit row: the outcome and the number of cards").toEqual([1, "SAVED", 3]);
    expect(leaksIn(w.found.claimText, everything(w)), "the claim holds no card, name or text").toEqual([]);
    expect(leaksIn(w.found.resText, everything(w)), "the result answer does not echo the cards").toEqual([]);
  }, LONG);

  it("P2. premises: the four reads produced the four paths (answered, meeting recorded, stopped, handed over)", async () => {
    const w = await world();
    expect(await replyOf(w.a), "INTERESTED is answered").toMatchObject({ state: "ANSWERED", class: "INTERESTED" });
    expect((await answersOf(h, o5(), `&company_id=eq.${w.a.d.companyId}`)).length, "with one answer").toBe(1);
    expect(await replyOf(w.b), "MEETING_CONFIRMED is closed").toMatchObject({ state: "CLOSED", class: "MEETING_CONFIRMED" });
    expect((await outreachRow(h, o5(), w.b.d.outreachId)).outcome, "and recorded").toBe("MEETING");
    expect(await replyOf(w.c), "UNSUBSCRIBE is closed").toMatchObject({ state: "CLOSED", class: "UNSUBSCRIBE" });
    expect((await contactFull(h, o5(), w.c.d.contact.id)).do_not_contact, "and the contact is stopped").toBe(true);
    const price = await replyOf(w.p);
    expect([price.state, price.hand_over], "the price question goes to a person").toEqual(["HANDED_OVER", expect.arrayContaining(["PRICE_OR_CONTRACT"])]);
    for (const r of await dbReplies(h, o5())) for (const x of r.hand_over) expect(HAND_OVER_REASONS as readonly string[], "fixed words only").toContain(x);
  }, LONG);

  it("P3. no audit row holds a reply text, a name, a link, a headline or the booking link", async () => {
    const w = await world();
    const rows = await auditAll(h, o5());
    expect(rows.length, "the audit table was read whole (under the 1000-row page of the data API)").toBeLessThan(1000);
    expect(leaksIn(rows, [...everything(w), "cal.com"]), "W5's audit rows").toEqual([]);
    const text = JSON.stringify(rows);
    for (const action of ["LINKEDIN_PEOPLE_SEARCHED", "LINKEDIN_CONTACT_FOUND", "REPLIES_READ", "REPLY_CLASSIFIED", "REPLY_HANDED_OVER", "CONTACT_STOPPED", "MEETING_RECORDED", "REPLY_ANSWER_WRITTEN"]) {
      expect(text.includes(`"${action}"`), `the sweep looked at real ${action} rows`).toBe(true);
    }
    expect(leaksIn(await auditAll(h, WX.org.id), everything(w)), "the other organization's audit rows").toEqual([]);
    const orgless = await h.readAdmin<{ details: unknown }>("audit_events", "select=details&org_id=is.null&action=eq.REPLIES_PURGED&order=id.desc&limit=50");
    expect(leaksIn(orgless, everything(w)), "the retention job's rows (no organization)").toEqual([]);
  }, LONG);

  it("P4. the tables: reply texts only in replies; contact names and links only in outreach_contacts; the other cards and every headline nowhere; the booking link only in the settings and the answer", async () => {
    const w = await world();
    const g = groups(w);
    const tablesOf = (hits: string[]): string[] => [...new Set(hits.map((x) => x.split(":")[0]!))].sort();
    expect(tablesOf(await scanTables(h, o5(), g.texts)), "reply texts: only the replies table").toEqual(["replies"]);
    expect(tablesOf(await scanTables(h, o5(), g.names)), "contact names and links: only the contacts table").toEqual(["outreach_contacts"]);
    expect(tablesOf(await scanTables(h, o5(), g.chosen)), "the saved card: only the contacts table").toEqual(["outreach_contacts"]);
    expect(await scanTables(h, o5(), g.decoys), "the other cards: nowhere").toEqual([]);
    expect(await scanTables(h, o5(), g.head), "the headlines: nowhere").toEqual([]);
    const linkTables = tablesOf(await scanTables(h, o5(), ["cal.com"]));
    expect(linkTables.every((t) => ["autopilot_settings", "drafts"].includes(t)), `the booking link is only in the settings row and in answers (found in: ${linkTables.join(", ")})`).toBe(true);
    for (const a of await answersOf(h, o5())) expect(leaksIn(textOfDraft(a), [...g.texts, ...g.names]), "an answer holds no reply text and no name").toEqual([]);
    const replies = await dbReplies(h, o5());
    expect(replies.every((r) => r.text !== null && r.text.includes("Zqtext")), "the replies table holds each text whole, as the screen needs it").toBe(true);
  }, LONG);

  it("P5. the answers of the screens hold no text, name, link or headline, for an Admin, a Reviewer and a Researcher", async () => {
    const w = await world();
    const g = groups(w);
    const all = everything(w);
    const noNames = [...g.texts, ...g.decoys, ...g.head];
    const routes: [string, string[]][] = [
      ["/api/autopilot/status", [...all, "cal.com"]],
      ["/api/autopilot/summary", [...all, "cal.com"]],
      ["/api/autopilot/held?limit=50", [...all, "cal.com"]],
      ["/api/autopilot/settings", all], // the Admin's settings screen shows the booking link by design
      ["/api/linkedin/usage", [...all, "cal.com"]],
      ["/api/linkedin/settings", [...all, "cal.com"]],
      ["/api/linkedin/tasks?state=all", [...noNames, "cal.com"]], // the task screen shows contact names by design
      ["/api/dashboard/summary", [...all, "cal.com"]],
      ["/api/dashboard/activity?from=2026-11-01&to=2026-12-31&tz=UTC", [...all, "cal.com"]], // the route needs a date range (400 without one)
    ];
    for (const [who, c] of [["Admin", W5.admin], ["Reviewer", W5.reviewer], ["Researcher", W5.researcher]] as const) {
      for (const [path, needles] of routes) {
        const res = await get(c, path);
        if (who === "Admin") expect(res.status, `${who} ${path}: HTTP ${res.status} ${res.text.slice(0, 120)}`).toBe(200);
        else expect([200, 403], `${who} ${path}: HTTP ${res.status}`).toContain(res.status);
        expect(leaksIn(res.text, needles), `${who} ${path}: no personal data`).toEqual([]);
      }
      const items = JSON.stringify(await bellAll(c));
      expect(leaksIn(items, [...all, "cal.com"]), `${who}: the bell holds no personal data`).toEqual([]);
    }
    const tick = await runTick(base());
    expect(leaksIn(tick, [...all, "cal.com"]), "the tick's own answer holds numbers only").toEqual([]);
    const bell = JSON.stringify(await bellAll(W5.admin));
    expect(bell.includes("reply_needs_you"), "the bell sweep looked at a real reply_needs_you item (the price question)").toBe(true);
    expect(bell.includes("meeting_booked"), "and at a real meeting_booked item").toBe(true);
  }, LONG);

  it("P6. the replies screen: exactly the contract's fields, the markers only in text and contact_name, only this organization's replies; another organization sees none and cannot touch one", async () => {
    const w = await world();
    const all = everything(w);
    const mine = await repliesRaw(W5.reviewer, "?filter=all&limit=50");
    expect(mine.status, mine.text.slice(0, 200)).toBe(200);
    const items = (mine.json as { items: Record<string, unknown>[] }).items;
    expect(items.length, "the four replies").toBe(4);
    const stored = new Map((await dbReplies(h, o5())).map((r) => [r.id, r]));
    for (const item of items) {
      expect(keysOf(item), "exactly the contract's fields").toEqual(REPLY_VIEW_KEYS);
      const row = stored.get(item.id as string)!;
      expect(item.text, "the text of this organization's own reply is shown here").toBe(row.text);
      const { text: _text, contact_name: _name, ...rest } = item; // the two places a screen strictly needs
      void _text;
      void _name;
      expect(leaksIn(rest, [...all, "cal.com"]), "no other field holds a text, a name or a link").toEqual([]);
    }
    expectError(await repliesRaw(W5.researcher), 403, "FORBIDDEN");
    const other = await repliesRaw(WX.admin, "?filter=all&limit=50");
    expect([other.status, (other.json as { items: unknown[]; total: number }).items, (other.json as { total: number }).total], "the other organization sees no reply of W5").toEqual([200, [], 0]);
    expect(leaksIn(other.text, all), "and none of its markers").toEqual([]);
    expect(leaksIn(JSON.stringify(await bellAll(WX.admin)), all), "its bell holds none").toEqual([]);
    expect(leaksIn((await get(WX.admin, "/api/autopilot/status")).text, all), "its status holds none").toEqual([]);
    const price = await replyOf(w.p);
    const cross = await handleReplyRaw(WX.reviewer, price.id);
    expect(leaksIn(cross.text, all), "a foreign id: the refusal holds no marker").toEqual([]);
    expectError(cross, 404, "NOT_FOUND");
    expect((await replyOf(w.p)).state, "and the reply is untouched").toBe("HANDED_OVER");
    const denied = (await auditRows(h, WX.org.id, ["CROSS_ORG_ACCESS_DENIED"])).filter((a) => a.target_id === price.id);
    expect(denied.map((a) => [a.target_type, leaksIn(a, all)]), "the attempt is audited with ids only").toEqual([["reply", []]]);
  }, LONG);

  it("P7. refusals and errors hold no marker: a person cannot queue for a stopped contact; a foreign company or contact is 404; no refusal shows a name", async () => {
    const w = await world();
    const all = everything(w);
    const stopped = await lk(W5.reviewer).queue({ kind: "CONNECT", contact_id: w.c.d.contact.id });
    expect(stopped.status, stopped.text.slice(0, 200)).toBe(409);
    expect(leaksIn(stopped.text, all), "the refusal for a stopped contact holds no name or link").toEqual([]);
    const read = await lk(W5.reviewer).queue({ kind: "CHECK_REPLY", contact_id: w.c.d.contact.id });
    expect(read.status, read.text.slice(0, 200)).toBe(409);
    expect(leaksIn(read.text, all), "nor does the refusal of a new read").toEqual([]);
    const foreign = await seedCompany(WX, { name: companyName(h, "p7x") });
    for (const res of [
      await lk(W5.reviewer).queue({ kind: "FIND_CONTACTS", company_id: foreign.id }),
      await lk(W5.reviewer).contacts(foreign.id),
      await lk(W5.reviewer).queue({ kind: "CHECK_REPLY", contact_id: foreign.id }),
    ]) {
      expect([404, 400], `a foreign id: ${res.text.slice(0, 160)}`).toContain(res.status);
      expect(leaksIn(res.text, [...all, foreign.name]), "its refusal names nothing").toEqual([]);
    }
    expect(leaksIn(await auditAll(h, o5()), [...all, "cal.com"]), "and no audit row of those attempts holds a marker").toEqual([]);
  }, LONG);

  it.skip(`P8. the server's log lines hold no reply text, name, headline or link (NOT TESTABLE from this file: the server's log is not readable by a test; grep the 3057 server output after the run for the prefixes printed at the start of this file)`, () => {});
});

/** Every bell item of a person, as the server sent it, across the pages. */
async function bellAll(c: TestClient): Promise<unknown[]> {
  const out: unknown[] = [];
  let query = "?limit=50";
  for (let page = 0; page < 12; page += 1) {
    const { res, list } = await bellOf(c, query);
    out.push(...(res.json as { notifications: unknown[] }).notifications);
    if (list.next_cursor === null) break;
    query = `?limit=50&cursor=${encodeURIComponent(list.next_cursor)}`;
  }
  return out;
}
