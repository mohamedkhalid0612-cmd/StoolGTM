/**
 * The claim loop (`run`) and the one-task rehearsal (`rehearse`).
 *
 *   ask the server for the next task  ->  open the browser and do the ONE step  ->  report a fixed code  ->  wait  ->  ask again
 *
 * What the server decides, the program obeys: it never asks more often than the server says (`retry_after_seconds`, never below the minimum poll), it never raises a limit, and when the server says
 * that sending is off, paused or stopped by the kill switch it says so in plain words and checks again later at the server's pace.
 *
 * While a task is held the program sends heartbeats (they keep the server's clock in step and show the device is alive; they do not extend the lease, so the steps also check how much of the
 * lease is left before anything that cannot be undone). The server's clock is read from the heartbeat answer at the MIDDLE of the request's round trip and carried forward with a
 * monotonic clock (one that no change of the computer's clock can move); a sample whose round trip took more than 5 seconds is ignored (the program asks again), and a lease that ends more than
 * 330 seconds after the server's time is refused (the lease is 300 seconds: anything longer is a wrong answer, and the task is not worked).
 *
 * The browser is started once as a check (and closed again) BEFORE the first task is claimed, so a missing Chrome or a locked profile is found while nothing is held. If the browser cannot be
 * started for a task that was claimed, the task is reported (nothing was done) and the program STOPS: it does not go on claiming tasks it cannot work. When a step ends with NEEDS_PERSON the result is reported at once, the browser window STAYS OPEN for the person, the program waits until the
 * person says they are done, and stops: it never tries to get past a login page, a security check, a restriction notice or a limit message.
 *
 * A rehearsal claims one task, looks at the page, and reports REHEARSED (the task goes back to the queue). The server hands the same oldest task out again on the next claim, so a rehearsal
 * looks at ONE task and then stops.
 *
 * CR-018: two more kinds go through the same loop, FIND_CONTACTS (a people search of one company; the claim carries no profile link) and CHECK_REPLY (read the contact's messages). A claim whose fields
 * do not fit its kind is answered FAILED / UNEXPECTED_ERROR before any browser is started. Their results carry names, headlines, profile links and message texts: personal data that goes to the dashboard
 * in the result and nowhere else.
 *
 * Nothing printed or logged here holds a name, a headline, a profile link, a message text, a token or a hash: log lines carry a kind, a task id, a state and a code (see log.mjs).
 */
import { ApiProblem } from "./api.mjs";
import { resolveTarget } from "./linkedin-urls.mjs";
import { HEARTBEAT_STATE_TEXT, NO_TASK_TEXT, UNAUTHORIZED_TEXT } from "./messages.mjs";
import { POLL_MIN_SECONDS, claimShapeFits, kindHasProfileLink } from "./protocol.mjs";
import { failed, needsPerson } from "./tasks/common.mjs";
import { runStep } from "./tasks/index.mjs";

export const EXIT = { OK: 0, ERROR: 1, NEEDS_PERSON: 2, UNAUTHORIZED: 3 };

/** The longest the program waits between two asks, whatever the server says (seconds). */
const MAX_WAIT_SECONDS = 3600;

/** A heartbeat whose round trip took longer than this says too little about the server's time (milliseconds). */
export const MAX_ROUND_TRIP_MS = 5_000;
/** The lease is 300 seconds. One that ends more than this long after the server's time is not believed (milliseconds). */
export const MAX_LEASE_AHEAD_MS = 330_000;
/** How many times the program asks for the server's time when the answers keep coming back slowly. */
const CLOCK_ATTEMPTS = 3;

/**
 * The server's time, so the lease (a server time) can be compared with a clock that may be a little off. A sample is the server's time from a heartbeat answer, taken at the MIDDLE of the
 * request's round trip, and it is carried forward with a monotonic clock (the computer's own clock is not used at all, so changing it moves nothing).
 */
export class ServerClock {
  /** @param {() => number} monotonic milliseconds from a clock that only moves forward */
  constructor(monotonic) {
    this.monotonic = monotonic;
    this.serverMs = null;
    this.at = 0;
  }

  /** @returns {boolean} true when the sample was good enough to be used */
  record(serverTime, sentAt, receivedAt) {
    const t = Date.parse(serverTime);
    if (Number.isNaN(t) || receivedAt - sentAt > MAX_ROUND_TRIP_MS) return false;
    this.serverMs = t;
    this.at = sentAt + (receivedAt - sentAt) / 2;
    return true;
  }

  get known() {
    return this.serverMs !== null;
  }

  nowMs() {
    return this.serverMs + (this.monotonic() - this.at);
  }
}

/**
 * @typedef {Object} LoopDeps
 * @property {import("./api.mjs").CompanionApi} api
 * @property {() => Promise<import("./browser-port.mjs").BrowserPort>} openBrowser   starts the browser for one task
 * @property {() => Promise<void>} [checkBrowser]  starts the browser once and closes it again; throws when the browser cannot be used at all (done before anything is claimed)
 * @property {{ has(taskId: string): Promise<boolean>, add(taskId: string): Promise<void> }} [sentLog]   the local record of the messages that were sent (needed for MESSAGE tasks)
 * @property {boolean} rehearse
 * @property {string | null} [allowOrigin]         the local stand-in page of a test; never set in real use
 * @property {ReturnType<import("./log.mjs").makeLogger>} log
 * @property {(line: string) => void} say          a plain sentence for the person
 * @property {(ms: number, signal: AbortSignal) => Promise<void>} sleep   waiting between asks; ends early when the signal is aborted
 * @property {(ms: number) => Promise<void>} pause   a fixed short wait inside a step or between report attempts; never cut short
 * @property {AbortSignal} signal                  aborted when the person asks the program to stop
 * @property {() => Promise<void>} waitForPerson   returns when the person says they are done in the browser window
 * @property {() => number} [monotonic]           a clock that only moves forward, in milliseconds (the default is performance.now)
 * @property {number} [heartbeatEveryMs]
 * @property {number[]} [reportBackoffMs]          the fixed waits between attempts to report a result
 * @property {boolean} [contactVerification]      can apply an employer and role check before outreach
 */

/**
 * @param {LoopDeps} deps
 * @returns {Promise<number>} the exit code (see EXIT)
 */
export async function runLoop(deps) {
  const { api, openBrowser, rehearse, log, say, signal } = deps;
  const allowOrigin = deps.allowOrigin ?? null;
  const monotonic = deps.monotonic ?? (() => performance.now());
  const clock = new ServerClock(monotonic);
  const heartbeatEveryMs = deps.heartbeatEveryMs ?? 60_000;
  const reportBackoffMs = deps.reportBackoffMs ?? [2_000, 5_000, 10_000, 20_000, 30_000];
  let pollSeconds = POLL_MIN_SECONDS;
  let lastReason = null;

  const waitSeconds = (seconds) => Math.min(MAX_WAIT_SECONDS, Math.max(pollSeconds, seconds));
  const sleepSeconds = (seconds) => deps.sleep(waitSeconds(seconds) * 1000, signal);

  /** What to do about a failed call: an exit code to stop with, or null to wait and ask again. */
  function problemExit(error) {
    if (!(error instanceof ApiProblem)) {
      say("An unexpected error stopped the program.");
      return EXIT.ERROR;
    }
    if (error.kind === "UNAUTHORIZED") {
      say(UNAUTHORIZED_TEXT);
      return EXIT.UNAUTHORIZED;
    }
    say(`${error.message}${rehearse ? "" : " Trying again later."}`);
    return rehearse ? EXIT.ERROR : null;
  }

  let browserChecked = deps.checkBrowser === undefined;
  /** Starts the browser once and closes it again, so that a missing Chrome or a locked profile is found before a task is claimed. @returns {Promise<boolean>} false when the browser cannot be used */
  async function ensureBrowser() {
    if (browserChecked) return true;
    try {
      await deps.checkBrowser();
      browserChecked = true;
      return true;
    } catch (error) {
      say(error instanceof Error && error.name.startsWith("Browser") ? error.message : "The browser cannot be used.");
      return false;
    }
  }
  if (!(await ensureBrowser())) return EXIT.ERROR;

  /**
   * Asks the dashboard for its time (a heartbeat) and uses the answer for the clock when the round trip was short; when it was not, the program asks again (a few times).
   * @returns {Promise<{ hb: Awaited<ReturnType<typeof api.heartbeat>>, usable: boolean }>} the last answer, and whether the clock got a good sample from it
   */
  async function heartbeatWithClock() {
    let hb;
    for (let attempt = 0; attempt < CLOCK_ATTEMPTS; attempt += 1) {
      const sentAt = monotonic();
      hb = await api.heartbeat();
      if (clock.record(hb.server_time, sentAt, monotonic())) return { hb, usable: true };
    }
    return { hb, usable: false };
  }

  try {
    const { hb } = await heartbeatWithClock();
    pollSeconds = Math.max(POLL_MIN_SECONDS, hb.min_poll_seconds);
    say(HEARTBEAT_STATE_TEXT[hb.state]);
  } catch (error) {
    const exit = problemExit(error);
    if (exit !== null) return exit;
  }
  say(rehearse ? "Rehearsal: the program looks at the next task and clicks nothing that connects or sends." : "Running. Press Ctrl+C once to stop after the current task.");

  /** Reports a result; a lost connection is retried with fixed waits. A result is always sent, even when the person asked to stop. @returns {Promise<{ ok: true } | { ok: false, kind: string }>} */
  async function report(task, body) {
    for (let attempt = 0; ; attempt += 1) {
      try {
        await api.result(task.task_id, body, task.kind);
        return { ok: true };
      } catch (error) {
        const kind = error instanceof ApiProblem ? error.kind : "ERROR";
        if (kind !== "NETWORK" && kind !== "SERVER") return { ok: false, kind };
        if (attempt >= reportBackoffMs.length) return { ok: false, kind };
        await deps.pause(reportBackoffMs[attempt]);
      }
    }
  }

  /** Works one claimed task from start to report. @returns {Promise<{ stop: number | null }>} */
  async function handleTask(task) {
    log.task(task.kind, task.task_id, "CLAIMED");
    try {
      await heartbeatWithClock();
    } catch (error) {
      if (error instanceof ApiProblem && error.kind === "UNAUTHORIZED") {
        say(UNAUTHORIZED_TEXT);
        return { stop: EXIT.UNAUTHORIZED };
      }
    }
    const timer = setInterval(() => {
      heartbeatWithClock().catch(() => undefined);
    }, heartbeatEveryMs);
    if (typeof timer.unref === "function") timer.unref();

    let port = null;
    let outcome;
    let startFailed = false;
    let leaseRefused = false;
    try {
      const lease = { msLeft: () => Date.parse(task.lease_expires_at) - clock.nowMs() };
      const ctx = { rehearse, allowOrigin };
      if (!claimShapeFits(task)) {
        // CR-018: a search without a company name or a conversation check with a wrong number does not fit its kind: FAILED, and no browser is started.
        outcome = failed(ctx, "UNEXPECTED_ERROR", "The dashboard handed out a task this program cannot read. Nothing was opened or done.");
      } else if (kindHasProfileLink(task.kind) && resolveTarget(task.profile_url, allowOrigin) === null) {
        // The link is not one the program may open: refused before any browser is started.
        outcome = needsPerson(ctx, "CONTACT_NOT_FOUND");
      } else if (!clock.known) {
        // No usable reading of the dashboard's clock: the program cannot tell how much time the task has left, so it does nothing with it.
        outcome = failed(ctx, "LEASE_LOST", "The dashboard's clock could not be read reliably (the answers came back too slowly), so the program cannot tell how much time this task has left. Nothing was opened or done.");
      } else if (Date.parse(task.lease_expires_at) - clock.nowMs() > MAX_LEASE_AHEAD_MS) {
        // A lease is 300 seconds. One that ends much later than that is a wrong answer: the task is not worked, and the program stops.
        leaseRefused = true;
        outcome = failed(ctx, "LEASE_LOST", "The dashboard handed out a task with a time limit that does not make sense. Nothing was opened or done, and the program stops.");
      } else {
        try {
          port = await openBrowser();
        } catch (error) {
          startFailed = true;
          outcome = failed(ctx, "UNEXPECTED_ERROR", error instanceof Error && error.name.startsWith("Browser") ? error.message : "The browser could not be started. Nothing was done.");
        }
        if (port !== null) outcome = await runStep({ port, task, rehearse, allowOrigin, lease, sleep: deps.pause, sentLog: deps.sentLog });
      }
    } finally {
      clearInterval(timer);
    }

    const body = outcome.result;
    const reported = await report(task, body);
    log.task(task.kind, task.task_id, body.outcome, "code" in body ? body.code : undefined);
    say(outcome.note);
    if (rehearse && outcome.counts !== undefined && Object.keys(outcome.counts).length > 0) {
      say("How many elements on the page matched each name the program looked for (the program acts only where exactly one matches):");
      log.matches(outcome.counts);
    }
    if (startFailed) {
      browserChecked = false;
      say("The browser could not be started for this task, so the program stops here and claims no further task. Check that Chrome is installed and that no other window uses the companion's browser profile, then start the program again.");
      return { stop: EXIT.ERROR };
    }
    if (leaseRefused) return { stop: EXIT.ERROR };

    if (!reported.ok) {
      if (reported.kind === "UNAUTHORIZED") say(UNAUTHORIZED_TEXT);
      else say("The result could not be reported to the dashboard. The dashboard will treat this task as unfinished when its time runs out.");
      const mayHaveSent = task.kind === "MESSAGE" && (outcome.found.outcome === "DONE" || (outcome.found.outcome === "NEEDS_PERSON" && outcome.found.code === "DELIVERY_UNKNOWN"));
      if (mayHaveSent) say("Look at the conversation on LinkedIn: the message may have been sent. Mark the draft as sent in the dashboard only if it is there.");
    }

    if (outcome.keepOpen) {
      // A person is needed: the window stays open for them. The program waits until they are done and then stops.
      if (port !== null) {
        say("The browser window stays open. When you are done in it, come back here.");
        await deps.waitForPerson();
        await port.close();
      }
      return { stop: reported.ok || reported.kind !== "UNAUTHORIZED" ? EXIT.NEEDS_PERSON : EXIT.UNAUTHORIZED };
    }
    if (port !== null) await port.close();
    if (!reported.ok && reported.kind === "UNAUTHORIZED") return { stop: EXIT.UNAUTHORIZED };
    // A delivered message that the dashboard did not take: nothing more is sent until a person has looked at the conversation.
    if (!reported.ok && task.kind === "MESSAGE" && outcome.found.outcome === "DONE") return { stop: EXIT.ERROR };
    return { stop: null };
  }

  while (!signal.aborted) {
    if (!(await ensureBrowser())) return EXIT.ERROR;
    let claim;
    try {
      claim = await api.claim({ rehearse, ...(deps.contactVerification ? { contactVerification: true } : {}) });
    } catch (error) {
      const exit = problemExit(error);
      if (exit !== null) return exit;
      await sleepSeconds(error instanceof ApiProblem && error.retryAfterSeconds ? error.retryAfterSeconds : POLL_MIN_SECONDS);
      continue;
    }

    if (claim.task === null) {
      if (claim.reason !== lastReason) say(NO_TASK_TEXT[claim.reason]);
      lastReason = claim.reason;
      if (rehearse) {
        say("There is nothing to rehearse right now.");
        return EXIT.OK;
      }
      await sleepSeconds(claim.retry_after_seconds);
      continue;
    }
    lastReason = null;

    const { stop } = await handleTask(claim.task);
    if (stop !== null) return stop;
    if (rehearse) return EXIT.OK;
    await sleepSeconds(POLL_MIN_SECONDS);
  }
  say("Stopped.");
  return EXIT.OK;
}
