/**
 * Loads and runs the persona scoring of ONE draft version for the approval view (CR-014). No React in here: the hook `usePersonaScores` is a thin wrapper
 * that calls `start()` when the panel appears and `stop()` when it goes away, so the whole behaviour is tested with a fake fetch and fake timers.
 *
 *   start()   reads GET persona-scores. A scoring that is already PENDING (the server starts one by itself after a draft is ready) is followed.
 *   score()   POST. 201: the result is there. 202 (development queue): polls GET persona-scores/[taskId] every few seconds until it is done or failed.
 *             409 and 429 become plain sentences and the page reads what is really there.
 *   stop()    stops the timer and ignores every answer still on its way. Safe to call twice; `start()` may follow (React strict mode runs both).
 *
 * Polling stops on `done`, on `failed`, on stop(), after a long wait and after repeated failures to reach the server. A failed read never touches the
 * draft: this controller has no way to approve, reject, edit or send anything.
 */
import { ApiClientError } from "@/lib/ui/api";
import type { PersonaScoreView } from "@/lib/contracts/persona-score";
import { personaApi, type PersonaApi } from "./persona-api";
import { INITIAL_PERSONA_STATE, plainLoadError, plainScoreError, type PersonaState } from "./persona-model";

export const PERSONA_POLL_MS = 3000;
/** The development queue can wait for a person for a long time (as for drafts): look for half an hour, then stop and say so. */
export const PERSONA_POLL_MAX_MS = 30 * 60 * 1000;
export const PERSONA_POLL_MAX_FAILURES = 5;

export interface PersonaControllerOptions {
  api?: PersonaApi;
  pollMs?: number;
  maxMs?: number;
  maxFailures?: number;
  now?: () => number;
}

export class PersonaController {
  private state: PersonaState = INITIAL_PERSONA_STATE;
  private readonly listeners = new Set<() => void>();
  /** Bumped by start() and stop(): an answer that belongs to an older epoch is dropped. */
  private epoch = 0;
  private running = false;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private pollingSince = 0;
  private failures = 0;
  private readonly api: PersonaApi;
  private readonly pollMs: number;
  private readonly maxMs: number;
  private readonly maxFailures: number;
  private readonly now: () => number;

  constructor(
    private readonly draftId: string,
    opts: PersonaControllerOptions = {},
  ) {
    this.api = opts.api ?? personaApi;
    this.pollMs = opts.pollMs ?? PERSONA_POLL_MS;
    this.maxMs = opts.maxMs ?? PERSONA_POLL_MAX_MS;
    this.maxFailures = opts.maxFailures ?? PERSONA_POLL_MAX_FAILURES;
    this.now = opts.now ?? (() => Date.now());
  }

  // ---- the store the hook reads ----------------------------------------------------------------------------------

  getState = (): PersonaState => this.state;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };

  private set(patch: Partial<PersonaState>): void {
    this.state = { ...this.state, ...patch };
    for (const l of [...this.listeners]) l();
  }

  // ---- life cycle ------------------------------------------------------------------------------------------------

  start = (): void => {
    this.epoch++;
    this.running = true;
    this.cancelTimer();
    this.pollingSince = 0;
    this.failures = 0;
    if (this.state !== INITIAL_PERSONA_STATE) this.set({ ...INITIAL_PERSONA_STATE });
    void this.read(true);
  };

  stop = (): void => {
    this.epoch++;
    this.running = false;
    this.cancelTimer();
  };

  /** Reads the scoring again (the "Try again" of a failed first read). */
  reload = (): void => {
    if (!this.running) return;
    this.set({ loading: !this.state.view, loadError: null, notice: null });
    void this.read(true);
  };

  // ---- reading ---------------------------------------------------------------------------------------------------

  /** One read of GET persona-scores. The server's answer is the truth about the state: it replaces what the page believed. */
  private async read(first: boolean): Promise<PersonaScoreView | null> {
    const epoch = this.epoch;
    try {
      const view = await this.api.get(this.draftId);
      if (epoch !== this.epoch) return null;
      this.apply(view);
      return view;
    } catch (e) {
      if (epoch !== this.epoch) return null;
      if (first && !this.state.view) this.set({ loading: false, loadError: plainLoadError(e) });
      return null;
    }
  }

  /** Takes a view from the server: shows it, and follows it while it says PENDING. */
  private apply(view: PersonaScoreView): void {
    const pending = view.state === "PENDING" ? (this.state.pending ?? { taskId: null, message: null, lastError: null }) : null;
    this.set({ view, loading: false, loadError: null, pending, starting: false });
    if (view.state === "PENDING") this.followPending();
    else this.endPolling();
  }

  // ---- scoring ---------------------------------------------------------------------------------------------------

  score = async (): Promise<void> => {
    const s = this.state;
    if (!this.running || !s.view || s.starting || s.pending || s.view.state === "PENDING") return;
    const epoch = this.epoch;
    this.set({ starting: true, notice: null });
    try {
      const out = await this.api.score(this.draftId);
      if (epoch !== this.epoch) return;
      if ("task_id" in out) {
        this.set({ starting: false, pending: { taskId: out.task_id, message: out.message, lastError: null } });
        this.followPending();
      } else {
        this.apply(out);
      }
    } catch (e) {
      if (epoch !== this.epoch) return;
      this.set({ starting: false, notice: plainScoreError(e) });
      // 409 and 429 mean the page was out of date (a scoring is running, the count ran out, the draft changed): read what is really there.
      if (e instanceof ApiClientError && (e.status === 409 || e.status === 429)) await this.read(false);
    }
  };

  // ---- polling ---------------------------------------------------------------------------------------------------

  /** Makes sure one look is on its way (never two). */
  private followPending(): void {
    if (!this.running || this.timer !== null) return;
    if (this.pollingSince === 0) this.pollingSince = this.now();
    this.next();
  }

  private schedule(): void {
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.tick();
    }, this.pollMs);
  }

  private cancelTimer(): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
  }

  private endPolling(): void {
    this.cancelTimer();
    this.pollingSince = 0;
    this.failures = 0;
  }

  /** Looks again soon, unless the wait has gone on too long. */
  private next(): void {
    if (this.now() - this.pollingSince > this.maxMs) {
      this.endPolling();
      this.set({ notice: "Still waiting for the scoring. Open this draft again later to see the result." });
      return;
    }
    this.schedule();
  }

  private async tick(): Promise<void> {
    const epoch = this.epoch;
    if (!this.running) return;
    const taskId = this.state.pending?.taskId ?? null;
    try {
      if (taskId) {
        const status = await this.api.getTask(taskId);
        if (epoch !== this.epoch) return;
        this.failures = 0;
        if (status.status === "waiting_for_ai") {
          this.set({ pending: { taskId: status.task_id, message: status.message, lastError: status.last_error ?? null } });
          this.next();
        } else if (status.status === "done") {
          this.set({ pending: null, notice: null });
          this.apply(status.scores);
        } else {
          await this.afterFailedTask(status.error.message, epoch);
        }
        return;
      }
      const view = await this.api.get(this.draftId);
      if (epoch !== this.epoch) return;
      this.failures = 0;
      this.apply(view); // keeps looking while the server still says PENDING
    } catch (e) {
      if (epoch !== this.epoch) return;
      if (taskId && e instanceof ApiClientError && e.status === 404) {
        // The task is gone (the queue was cleared): follow the stored scoring instead.
        this.set({ pending: { taskId: null, message: null, lastError: null } });
        this.next();
        return;
      }
      this.failures++;
      if (this.failures >= this.maxFailures) {
        this.endPolling();
        this.set({ notice: "We lost touch with the server, so this page stopped checking. Reload the page to see the latest result." });
        return;
      }
      this.next();
    }
  }

  /** The task ended as failed: read the stored failure; when that cannot be read, show the task's own sentence. */
  private async afterFailedTask(message: string, epoch: number): Promise<void> {
    this.endPolling();
    // Still "in progress" on screen until the stored answer is read, but the finished task is not asked about again.
    this.set({ pending: { taskId: null, message: null, lastError: null } });
    const view = await this.read(false);
    if (epoch !== this.epoch || view) return;
    const old = this.state.view;
    this.set({ pending: null, ...(old ? { view: { ...old, state: "FAILED" as const, failure: message, can_score: old.scorings_used < old.scorings_max } } : {}) });
  }
}
