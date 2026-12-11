import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PersonaController, PERSONA_POLL_MS } from "./persona-controller";
import { phaseOf, SCORE_CONFLICT_TEXT, scoreLimitText } from "./persona-model";
import { DRAFT_ID, HIGH_PROPOSAL, scoreView, TASK_ID } from "./persona-fixtures";
import { PERSONA_SCORE_MAX_PER_VERSION, type PersonaScoreView } from "@/lib/contracts/persona-score";

/**
 * The controller is the whole behaviour of the panel (load, score, poll, stop), so it is tested here with a fake `fetch` and fake timers. There is no DOM
 * library in this project, so the React hook around it is kept to three lines (`start` on mount, `stop` on unmount) and is not rendered in a test.
 */

type Reply = { status: number; body: unknown };
const GET_VIEW = `GET /api/drafts/${DRAFT_ID}/persona-scores`;
const POST_SCORE = `POST /api/drafts/${DRAFT_ID}/persona-scores`;
const GET_TASK = `GET /api/drafts/persona-scores/${TASK_ID}`;

const ok = (body: unknown, status = 200): Reply => ({ status, body });
const error = (status: number, code: string, message: string): Reply => ({ status, body: { error: { code, message } } });
const waiting = (message = "Waiting for the AI step."): Reply => ok({ status: "waiting_for_ai", task_id: TASK_ID, message });
const pending202 = (): Reply => waiting();
const pendingView = (over: Partial<PersonaScoreView> = {}) => scoreView(null, { state: "PENDING", scorings_used: 1, can_score: false, ...over });

/** A fake server: each route has a list of answers; the last one repeats. Every request is logged. */
function fakeServer(routes: Record<string, Reply[]>) {
  const calls: string[] = [];
  const cursor: Record<string, number> = {};
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const key = `${init?.method ?? "GET"} ${url}`;
      calls.push(key);
      const list = routes[key];
      if (!list) return new Response(JSON.stringify({ error: { code: "NOT_FOUND", message: `no route ${key}` } }), { status: 404 });
      const at = Math.min(cursor[key] ?? 0, list.length - 1);
      cursor[key] = (cursor[key] ?? 0) + 1;
      return new Response(JSON.stringify(list[at].body), { status: list[at].status, headers: { "content-type": "application/json" } });
    }),
  );
  return { calls, count: (key: string) => calls.filter((c) => c === key).length };
}

/** Lets the pending promises (the fetch, the json read, the schema check) finish without moving the clock. */
const settle = () => vi.advanceTimersByTimeAsync(0);

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function started(routes: Record<string, Reply[]>) {
  const server = fakeServer(routes);
  const c = new PersonaController(DRAFT_ID);
  c.start();
  return { c, server };
}

describe("reading the scoring", () => {
  it("starts as loading, then shows what the server says", async () => {
    const { c } = started({ [GET_VIEW]: [ok(scoreView(HIGH_PROPOSAL))] });
    expect(phaseOf(c.getState())).toBe("loading");
    await settle();
    expect(phaseOf(c.getState())).toBe("ready");
    expect(c.getState().view?.result?.band).toBe("HIGH");
    c.stop();
  });

  it("an answer that is not a PersonaScoreView is refused and the person is told, in words", async () => {
    const { c } = started({ [GET_VIEW]: [ok({ state: "READY", result: null })] });
    await settle();
    expect(phaseOf(c.getState())).toBe("load_error");
    expect(c.getState().loadError).toBe("The server sent an unexpected response. Please try again.");
    c.stop();
  });

  it("a failed first read can be tried again", async () => {
    const { c, server } = started({ [GET_VIEW]: [error(500, "INTERNAL", "Something went wrong. Please try again."), ok(scoreView(null))] });
    await settle();
    expect(phaseOf(c.getState())).toBe("load_error");
    c.reload();
    await settle();
    expect(phaseOf(c.getState())).toBe("not_scored");
    expect(server.count(GET_VIEW)).toBe(2);
    c.stop();
  });

  it("every state of the server's view maps to one phase", async () => {
    const cases: [PersonaScoreView, string][] = [
      [scoreView(null), "not_scored"],
      [scoreView(HIGH_PROPOSAL), "ready"],
      [scoreView(null, { state: "FAILED", failure: "The AI did not return a usable answer." }), "failed"],
      [pendingView(), "pending"],
    ];
    for (const [view, phase] of cases) {
      const { c } = started({ [GET_VIEW]: [ok(view)] });
      await settle();
      expect(phaseOf(c.getState())).toBe(phase);
      c.stop();
    }
  });
});

describe("a scoring that is already in progress when the page opens", () => {
  it("is followed by reading the stored scoring every few seconds, and stops when it is ready", async () => {
    const { c, server } = started({ [GET_VIEW]: [ok(pendingView()), ok(pendingView()), ok(scoreView(HIGH_PROPOSAL, { scorings_used: 1 }))] });
    await settle();
    expect(phaseOf(c.getState())).toBe("pending");
    expect(server.count(GET_VIEW)).toBe(1);

    await vi.advanceTimersByTimeAsync(PERSONA_POLL_MS);
    expect(server.count(GET_VIEW)).toBe(2);
    expect(phaseOf(c.getState())).toBe("pending");

    await vi.advanceTimersByTimeAsync(PERSONA_POLL_MS);
    expect(server.count(GET_VIEW)).toBe(3);
    expect(phaseOf(c.getState())).toBe("ready");

    await vi.advanceTimersByTimeAsync(PERSONA_POLL_MS * 5);
    expect(server.count(GET_VIEW)).toBe(3); // stopped
    c.stop();
  });
});

describe("starting a scoring", () => {
  it("201: the result is shown at once and nothing is polled", async () => {
    const { c, server } = started({ [GET_VIEW]: [ok(scoreView(null))], [POST_SCORE]: [ok(scoreView(HIGH_PROPOSAL), 201)] });
    await settle();
    await c.score();
    expect(phaseOf(c.getState())).toBe("ready");
    expect(server.count(POST_SCORE)).toBe(1);
    await vi.advanceTimersByTimeAsync(PERSONA_POLL_MS * 3);
    expect(server.calls.filter((x) => x.includes("persona-scores/"))).toHaveLength(0);
    c.stop();
  });

  it("the request is a POST with an empty JSON body", async () => {
    const { c } = started({ [GET_VIEW]: [ok(scoreView(null))], [POST_SCORE]: [ok(scoreView(HIGH_PROPOSAL), 201)] });
    await settle();
    await c.score();
    const post = vi.mocked(fetch).mock.calls.find(([, init]) => init?.method === "POST");
    expect(post?.[1]?.body).toBe("{}");
    c.stop();
  });

  it("202: shows the waiting message, polls the task every few seconds, and stops when it is done", async () => {
    const done = ok({ status: "done", scores: scoreView(HIGH_PROPOSAL, { scorings_used: 1 }) });
    const { c, server } = started({ [GET_VIEW]: [ok(scoreView(null))], [POST_SCORE]: [pending202()], [GET_TASK]: [waiting("Still waiting for the AI step."), waiting("Still waiting for the AI step."), done] });
    await settle();
    await c.score();
    expect(phaseOf(c.getState())).toBe("pending");
    expect(c.getState().pending).toEqual({ taskId: TASK_ID, message: "Waiting for the AI step.", lastError: null });
    expect(server.count(GET_TASK)).toBe(0); // polling starts after one interval, not at once

    await vi.advanceTimersByTimeAsync(PERSONA_POLL_MS);
    expect(server.count(GET_TASK)).toBe(1);
    expect(c.getState().pending?.message).toBe("Still waiting for the AI step.");
    await vi.advanceTimersByTimeAsync(PERSONA_POLL_MS);
    expect(server.count(GET_TASK)).toBe(2);
    expect(phaseOf(c.getState())).toBe("pending");

    await vi.advanceTimersByTimeAsync(PERSONA_POLL_MS);
    expect(server.count(GET_TASK)).toBe(3);
    expect(phaseOf(c.getState())).toBe("ready");
    expect(c.getState().pending).toBeNull();

    await vi.advanceTimersByTimeAsync(PERSONA_POLL_MS * 10);
    expect(server.count(GET_TASK)).toBe(3); // stopped on done
    c.stop();
  });

  it("202 then the task fails: polling stops, the stored failure is read and shown, and the message is not touched", async () => {
    const failedView = scoreView(null, { state: "FAILED", failure: "The AI did not return a usable answer.", scorings_used: 1 });
    const { c, server } = started({
      [GET_VIEW]: [ok(scoreView(null)), ok(failedView)],
      [POST_SCORE]: [pending202()],
      [GET_TASK]: [ok({ status: "failed", error: { code: "INTERNAL", message: "The scoring failed." } })],
    });
    await settle();
    await c.score();
    await vi.advanceTimersByTimeAsync(PERSONA_POLL_MS);
    expect(phaseOf(c.getState())).toBe("failed");
    expect(c.getState().view?.failure).toBe("The AI did not return a usable answer.");
    await vi.advanceTimersByTimeAsync(PERSONA_POLL_MS * 10);
    expect(server.count(GET_TASK)).toBe(1); // stopped on failed
    c.stop();
  });

  it("202 then the task fails and the stored failure cannot be read: the task's own sentence is shown", async () => {
    const { c } = started({
      [GET_VIEW]: [ok(scoreView(null)), error(500, "INTERNAL", "Something went wrong. Please try again.")],
      [POST_SCORE]: [pending202()],
      [GET_TASK]: [ok({ status: "failed", error: { code: "INTERNAL", message: "The scoring failed twice." } })],
    });
    await settle();
    await c.score();
    await vi.advanceTimersByTimeAsync(PERSONA_POLL_MS);
    expect(phaseOf(c.getState())).toBe("failed");
    expect(c.getState().view?.failure).toBe("The scoring failed twice.");
    expect(c.getState().view?.can_score).toBe(true);
    c.stop();
  });

  it("a second click while one is running sends nothing", async () => {
    const { c, server } = started({ [GET_VIEW]: [ok(scoreView(null))], [POST_SCORE]: [pending202()], [GET_TASK]: [waiting()] });
    await settle();
    const first = c.score();
    void c.score();
    await first;
    await c.score();
    expect(server.count(POST_SCORE)).toBe(1);
    c.stop();
  });

  it("keeps the earlier result on screen while a newer scoring is in progress, and after it failed", async () => {
    const earlier = scoreView(HIGH_PROPOSAL, { scorings_used: 1 });
    const failedAgain = scoreView(HIGH_PROPOSAL, { state: "FAILED", failure: "Not usable.", scorings_used: 2 });
    const { c } = started({ [GET_VIEW]: [ok(earlier), ok(failedAgain)], [POST_SCORE]: [pending202()], [GET_TASK]: [ok({ status: "failed", error: { code: "INTERNAL", message: "Not usable." } })] });
    await settle();
    await c.score();
    expect(phaseOf(c.getState())).toBe("pending");
    expect(c.getState().view?.result).not.toBeNull();
    await vi.advanceTimersByTimeAsync(PERSONA_POLL_MS);
    expect(phaseOf(c.getState())).toBe("failed");
    expect(c.getState().view?.result?.band).toBe("HIGH");
    c.stop();
  });
});

describe("a click that the server refuses", () => {
  it("409: a plain sentence, and the page reads what is really there (a scoring already running is followed)", async () => {
    const { c, server } = started({
      [GET_VIEW]: [ok(scoreView(null)), ok(pendingView()), ok(scoreView(HIGH_PROPOSAL))],
      [POST_SCORE]: [error(409, "CONFLICT", "A scoring of this draft version is already pending (code 409).")],
    });
    await settle();
    await c.score();
    expect(c.getState().notice).toBe(SCORE_CONFLICT_TEXT);
    expect(c.getState().notice).not.toMatch(/409|CONFLICT|pending \(/);
    expect(server.count(GET_VIEW)).toBe(2);
    expect(phaseOf(c.getState())).toBe("pending");
    await vi.advanceTimersByTimeAsync(PERSONA_POLL_MS);
    expect(phaseOf(c.getState())).toBe("ready");
    c.stop();
  });

  it("429: a plain sentence that says how many scorings there are and what to do", async () => {
    const used = scoreView(HIGH_PROPOSAL, { scorings_used: 3, can_score: false });
    const { c } = started({ [GET_VIEW]: [ok(scoreView(HIGH_PROPOSAL, { scorings_used: 2 })), ok(used)], [POST_SCORE]: [error(429, "RATE_LIMITED", "Too many.")] });
    await settle();
    await c.score();
    expect(c.getState().notice).toBe(scoreLimitText(PERSONA_SCORE_MAX_PER_VERSION));
    expect(c.getState().notice).toContain("All 3 scorings for this version are used");
    expect(c.getState().view?.scorings_used).toBe(3);
    expect(c.getState().view?.can_score).toBe(false);
    c.stop();
  });

  it("a network failure says so in the client's own plain words", async () => {
    const { c } = started({ [GET_VIEW]: [ok(scoreView(null))] });
    await settle();
    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new TypeError("boom"))));
    await c.score();
    expect(c.getState().notice).toBe("We could not reach the server. Check your connection and try again.");
    expect(phaseOf(c.getState())).toBe("not_scored"); // nothing started
    c.stop();
  });

  it("the sentence goes away when the next click starts", async () => {
    const { c } = started({ [GET_VIEW]: [ok(scoreView(null))], [POST_SCORE]: [error(409, "CONFLICT", "x"), ok(scoreView(HIGH_PROPOSAL), 201)] });
    await settle();
    await c.score();
    expect(c.getState().notice).not.toBeNull();
    await c.score();
    expect(c.getState().notice).toBeNull();
    c.stop();
  });
});

describe("polling stops and cleans up", () => {
  it("stop() while a task is being polled: no further request, and an answer already on its way is ignored", async () => {
    const { c, server } = started({ [GET_VIEW]: [ok(scoreView(null))], [POST_SCORE]: [pending202()], [GET_TASK]: [ok({ status: "done", scores: scoreView(HIGH_PROPOSAL) })] });
    await settle();
    await c.score();
    c.stop();
    await vi.advanceTimersByTimeAsync(PERSONA_POLL_MS * 5);
    expect(server.count(GET_TASK)).toBe(0);
    expect(phaseOf(c.getState())).toBe("pending"); // nothing moved after the stop
    expect(vi.getTimerCount()).toBe(0);
  });

  it("stop() while a request is in flight: its answer changes nothing and starts no timer", async () => {
    let release: (r: Response) => void = () => undefined;
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>((res) => (release = res))));
    const c = new PersonaController(DRAFT_ID);
    const seen: string[] = [];
    c.subscribe(() => seen.push(phaseOf(c.getState())));
    c.start();
    c.stop();
    release(new Response(JSON.stringify(pendingView()), { status: 200 }));
    await vi.advanceTimersByTimeAsync(PERSONA_POLL_MS * 3);
    expect(phaseOf(c.getState())).toBe("loading");
    expect(vi.getTimerCount()).toBe(0);
  });

  it("stop() then start() again (React strict mode runs both): one fresh read, one timer at a time", async () => {
    const server = fakeServer({ [GET_VIEW]: [ok(pendingView()), ok(pendingView()), ok(scoreView(HIGH_PROPOSAL))] });
    const c = new PersonaController(DRAFT_ID);
    c.start();
    c.stop();
    c.start();
    await settle();
    expect(phaseOf(c.getState())).toBe("pending");
    expect(vi.getTimerCount()).toBe(1);
    await vi.advanceTimersByTimeAsync(PERSONA_POLL_MS * 2);
    expect(phaseOf(c.getState())).toBe("ready");
    expect(server.count(GET_VIEW)).toBe(3);
    c.stop();
  });

  it("stop() twice is harmless", async () => {
    const { c } = started({ [GET_VIEW]: [ok(pendingView())] });
    await settle();
    c.stop();
    c.stop();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("gives up after repeated failures to reach the server, and says so", async () => {
    const { c, server } = started({ [GET_VIEW]: [ok(pendingView()), error(500, "INTERNAL", "x")] });
    await settle();
    await vi.advanceTimersByTimeAsync(PERSONA_POLL_MS * 20);
    expect(server.count(GET_VIEW)).toBe(1 + 5);
    expect(c.getState().notice).toContain("stopped checking");
    expect(vi.getTimerCount()).toBe(0);
    c.stop();
  });

  it("gives up after the longest wait, and says so", async () => {
    const { c } = started({ [GET_VIEW]: [ok(pendingView())] });
    await settle();
    await vi.advanceTimersByTimeAsync(31 * 60 * 1000);
    expect(c.getState().notice).toContain("Still waiting for the scoring");
    expect(vi.getTimerCount()).toBe(0);
    c.stop();
  });

  it("a task that has disappeared (404) falls back to reading the stored scoring", async () => {
    const { c, server } = started({
      [GET_VIEW]: [ok(scoreView(null)), ok(scoreView(HIGH_PROPOSAL))],
      [POST_SCORE]: [pending202()],
      [GET_TASK]: [error(404, "NOT_FOUND", "We could not find that.")],
    });
    await settle();
    await c.score();
    await vi.advanceTimersByTimeAsync(PERSONA_POLL_MS * 2);
    expect(server.count(GET_TASK)).toBe(1);
    expect(phaseOf(c.getState())).toBe("ready");
    c.stop();
  });
});
