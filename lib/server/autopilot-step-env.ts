/**
 * CR-018 phases F2 to F4: what one extra step of the Autopilot tick may use. The tick (autopilot-tick-service.ts) builds one of these per step from its own organization run, so a step written in its own
 * file needs nothing else from the tick: it cannot start work for another organization, cannot run after Autopilot was switched off or paused, and its numbers are counted in one place.
 *
 *   people step   (F2, autopilot-people-step.ts)       queues FIND_CONTACTS for researched companies without a contact; nothing else
 *   reply read    (F3, autopilot-reply-read-step.ts)   queues CHECK_REPLY for contacts that were written to and are due a look; classifies the stored replies (code first, then the AI)
 *   answer step   (F4, autopilot-answer-step.ts)       for every classified reply: close, hand over, or write the answer (a sequence 3 draft); the existing gate and queue steps release and queue it
 *
 * Every step: runs only when its switch in the Autopilot settings is on (`find_contacts`, `read_replies`, `answer_replies`); calls `env.more()` before every item and stops when it answers false; takes every
 * daily number with `env.take(...)` (atomic); counts what it did with `env.count(...)`; never throws for a plain refusal (the tick skips it) and never writes a name, a headline, a link or a reply text to a log or
 * an audit row. All side effects go through the same shared service functions a person's click calls, run as the system (the tick already set the actor).
 */
import type { AutopilotDayNumbers, AutopilotTickResult } from "@/lib/contracts";
import type { AutopilotContext } from "./actor";
import type { AutopilotSettingsRow } from "./autopilot-store";
import type { Store } from "./store";

/** The counts a pass reports (the tick result without `organizations`); the same names go into the AUTOPILOT_TICK audit row. */
export type AutopilotCountKey = keyof Omit<AutopilotTickResult, "organizations">;

export interface AutopilotStepEnv {
  store: Store;
  ctx: AutopilotContext;
  /** The settings as the tick last read them (`more()` reads them again). */
  settings(): AutopilotSettingsRow;
  at: Date;
  /** The organization's calendar day in its LinkedIn time zone. */
  day: string;
  /** May another item start? Re-reads the settings; false when Autopilot is off or paused, the time budget is used up, or the lease is not this tick's any more. */
  more(): Promise<boolean>;
  /** Atomic daily number (`autopilot_take`): true and counted only while the new number stays within `limit`. */
  take(metric: keyof AutopilotDayNumbers, limit: number): Promise<boolean>;
  /** Adds to this pass's counts. */
  count(key: AutopilotCountKey, n?: number): void;
  /** Records one failed item (the pass keeps going and reports failures in its audit row). */
  failed(): void;
}
