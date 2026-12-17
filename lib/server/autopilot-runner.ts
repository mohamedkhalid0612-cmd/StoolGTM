/**
 * CR-018 phase F1: HOW the tick runs. Three ways, none of them a person's click, and none of them starts anything the tick's own rules do not allow:
 *
 *   1. POST /api/autopilot/tick: a scheduler outside the app calls it with the shared secret (`checkTickSecret`).
 *   2. An in-process timer, only when the server is started with AUTOPILOT_TICK=inprocess (instrumentation.ts calls `startAutopilotTimer`). Never on the edge, never when the variable is absent.
 *   3. An opportunistic call at the end of the companion's claim (`tickFromClaim`): the companion's computer polls anyway, so a claim is a free clock. At most once a minute for an organization,
 *      fire and forget: it never fails and never slows the claim, and it does nothing for an organization whose Autopilot is off or paused.
 *
 * The secret is read from the environment at the moment of the call, compared in constant time, never logged and never put in an answer.
 */
import { createHash, timingSafeEqual } from "node:crypto";
import { after } from "next/server";
import type { AutopilotTickResult } from "@/lib/contracts";
import { kindOf } from "./autopilot-core";
import { purgeExpiredReplyTexts } from "./autopilot-reply-read-step";
import { runAutopilotTick } from "./autopilot-tick-service";
import { ApiError } from "./errors";
import { linkedinNow } from "./linkedin-clock";
import type { Store } from "./store";

/** A secret shorter than this is treated as not set: a guessable secret would be worse than none. */
export const TICK_SECRET_MIN_LENGTH = 16;
export const TICK_NOT_CONFIGURED_MESSAGE = "Autopilot's scheduled run is not set up on this server.";
export const TICK_UNAUTHORIZED_MESSAGE = "This call is not allowed.";

const digest = (v: string): Buffer => createHash("sha256").update(v, "utf8").digest();

/**
 * Checks the `Authorization: Bearer <secret>` header of the tick route against env AUTOPILOT_TICK_SECRET. No secret on the server: 503 `AUTOPILOT_TICK_NOT_CONFIGURED` and nothing runs. A missing,
 * malformed or wrong header: 401. Both sides are hashed first, so the comparison takes the same time whatever the guess and whatever its length.
 */
export function checkTickSecret(authorization: string | null, env: Record<string, string | undefined> = process.env): void {
  const secret = (env.AUTOPILOT_TICK_SECRET ?? "").trim();
  if (secret.length < TICK_SECRET_MIN_LENGTH) throw new ApiError("AUTOPILOT_TICK_NOT_CONFIGURED", TICK_NOT_CONFIGURED_MESSAGE);
  const match = authorization === null ? null : /^Bearer (\S+)$/.exec(authorization);
  const given = match ? match[1] : "";
  const same = timingSafeEqual(digest(given), digest(secret));
  if (!match || !same) throw new ApiError("UNAUTHENTICATED", TICK_UNAUTHORIZED_MESSAGE);
}

// ---------------------------------------------------------------------------------------------------------------------
// The tick that the runner calls (a test replaces it)
// ---------------------------------------------------------------------------------------------------------------------

type Tick = (orgId?: string) => Promise<AutopilotTickResult>;
let tick: Tick = runAutopilotTick;
/** Tests replace the tick the timer and the claim hook call, so they can count calls without running the work. `null` restores it. */
export function setAutopilotTick(fn: Tick | null): void {
  tick = fn ?? runAutopilotTick;
}

// ---------------------------------------------------------------------------------------------------------------------
// 3. From the companion's claim
// ---------------------------------------------------------------------------------------------------------------------

/** At most one opportunistic tick per organization per minute. */
export const CLAIM_TICK_MIN_GAP_MS = 60_000;
const lastFromClaim = new Map<string, number>();
/** The retention purge of reply texts also runs from the claim (at most once a minute for the whole server): an organization that is off or paused (a complaint pauses it) gets no tick, and its reply texts must still go on time. */
let lastPurgeFromClaim = 0;
export const resetClaimTickMemory = (): void => {
  lastFromClaim.clear();
  lastPurgeFromClaim = 0;
};

/**
 * Called at the end of the claim's housekeeping. Returns at once (it never waits for the tick) and never throws. For an organization whose Autopilot is off, paused or never set up it reads one
 * row and does nothing else. The tick it starts is the same one the route runs, for this organization only.
 */
export function tickFromClaim(store: Store, orgId: string): void {
  const work = async (): Promise<void> => {
    try {
      const nowMs = linkedinNow().getTime();
      if (nowMs - lastPurgeFromClaim >= CLAIM_TICK_MIN_GAP_MS) {
        lastPurgeFromClaim = nowMs;
        try {
          await purgeExpiredReplyTexts(store, linkedinNow());
        } catch (e) {
          console.warn(`Autopilot: the claim could not remove expired reply texts (${kindOf(e)}).`);
        }
      }
      const last = lastFromClaim.get(orgId);
      if (last !== undefined && nowMs - last < CLAIM_TICK_MIN_GAP_MS) return;
      const settings = await store.getAutopilotSettings(orgId);
      if (!settings || !settings.enabled || settings.paused) return;
      lastFromClaim.set(orgId, nowMs);
      await tick(orgId);
    } catch (e) {
      console.warn(`Autopilot: the tick started by the companion's claim failed (${kindOf(e)}).`);
    }
  };
  const p = work();
  try {
    after(p); // keeps a serverless function alive until the tick stops, without making the claim wait
  } catch {
    // not inside a request (tests, scripts): the promise already runs on its own
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// 2. The in-process timer
// ---------------------------------------------------------------------------------------------------------------------

export const TIMER_INTERVAL_MS = 60_000;
const TIMER_KEY = Symbol.for("stoolgtm.autopilot.timer");
type Holder = { [TIMER_KEY]?: ReturnType<typeof setInterval> };

/** True only when the server was started with AUTOPILOT_TICK=inprocess. Any other value, or none, means no timer. */
export const timerWanted = (env: Record<string, string | undefined> = process.env): boolean => (env.AUTOPILOT_TICK ?? "").trim().toLowerCase() === "inprocess";

/**
 * Starts the one timer of this process (a hot reload in development calls it again: the timer is kept on `globalThis`, so there is never more than one). Every minute it runs one tick; a tick that
 * is still running is not started again. Returns true when it started a timer. Does nothing unless `timerWanted`.
 */
export function startAutopilotTimer(env: Record<string, string | undefined> = process.env): boolean {
  if (!timerWanted(env)) return false;
  const holder = globalThis as unknown as Holder;
  if (holder[TIMER_KEY]) return false;
  let running = false;
  const timer = setInterval(() => {
    if (running) return;
    running = true;
    void tick()
      .catch((e: unknown) => console.warn(`Autopilot: the timer's tick failed (${kindOf(e)}).`))
      .finally(() => {
        running = false;
      });
  }, TIMER_INTERVAL_MS);
  timer.unref?.(); // the timer never keeps the process alive
  holder[TIMER_KEY] = timer;
  return true;
}

/** Stops the timer (tests, and a clean shutdown). */
export function stopAutopilotTimer(): void {
  const holder = globalThis as unknown as Holder;
  const timer = holder[TIMER_KEY];
  if (timer) clearInterval(timer);
  delete holder[TIMER_KEY];
}
