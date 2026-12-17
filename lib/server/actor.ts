/**
 * Who acts (CR-018 phase F1). Almost every service function acts for a signed-in person (`SessionContext`). The Autopilot acts for nobody: it runs the SAME steps a person would (start a
 * discovery, confirm it, research a company, write a draft, score it, queue it), but as the system. This file gives those shared steps one honest type for both:
 *
 *   ActingContext = SessionContext | AutopilotContext
 *
 * An `AutopilotContext` has NO `user` property on purpose. A step that still reads `ctx.user.id` does not compile for it, so a person's id can never be made up for the system, and a step that
 * writes "who did this" must go through `uid(ctx)`, which is the person's id for a person and `null` for the system (every such column is nullable; the audit log's `actor` is null for the system).
 *
 * Audit rows written while the Autopilot acts say so: `details.actor_kind = "autopilot"` (see `autopilotAuditStore` below). A person's call is never touched: `uid(ctx)` is exactly `ctx.user.id`
 * for a person, so every existing request behaves byte for byte as before.
 *
 * This file approves nothing and sends nothing. The only code that may approve for the system is lib/server/draft-autopilot.ts.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import type { Role } from "@/lib/contracts";
import type { SessionContext } from "./auth";
import type { AuditEvent, Store } from "./store";

/** The system acting for ONE organization. No user, ever. `roles` lets the shared steps' role checks pass for the system (it is allowed what a team member with every role is allowed, no more). */
export interface AutopilotContext {
  readonly autopilot: true;
  org: { id: string; name: string };
  roles: Role[];
}

export type ActingContext = SessionContext | AutopilotContext;

export const isAutopilot = (ctx: ActingContext): ctx is AutopilotContext => "autopilot" in ctx && ctx.autopilot === true;

/** The id a row records for "who": the person's, or `null` for the system. */
export const uid = (ctx: ActingContext): string | null => (isAutopilot(ctx) ? null : ctx.user.id);

export function autopilotContext(org: { id: string; name: string }): AutopilotContext {
  return { autopilot: true, org: { id: org.id, name: org.name }, roles: ["admin"] };
}

// ---------------------------------------------------------------------------------------------------------------------
// The audit mark: everything the Autopilot writes to the audit log carries `actor_kind: "autopilot"`
// ---------------------------------------------------------------------------------------------------------------------

const running = new AsyncLocalStorage<true>();

/** Runs `fn` as the Autopilot: audit rows written inside it (and in what it starts) with no actor carry `details.actor_kind = "autopilot"`. */
export function runAsAutopilot<T>(fn: () => Promise<T>): Promise<T> {
  return running.run(true, fn);
}

/** True inside `runAsAutopilot`. */
export const autopilotActive = (): boolean => running.getStore() === true;

const decorated = new WeakMap<object, Store>();

/**
 * The store as the shared steps see it while the Autopilot runs: the same object, except that `audit` adds `actor_kind: "autopilot"` to an event that has no actor. The check is made at CALL time
 * (not when this wrapper was made), so a wrapper that outlives one tick (a dispatcher that kept the store it first saw) never marks a person's or another process's audit row.
 */
export function autopilotAuditStore(store: Store): Store {
  const known = decorated.get(store);
  if (known) return known;
  const wrapped = new Proxy(store, {
    get(target, prop) {
      if (prop === "audit") {
        return (event: AuditEvent): Promise<void> => (autopilotActive() && event.actor === null ? target.audit({ ...event, details: { ...(event.details ?? {}), actor_kind: "autopilot" } }) : target.audit(event));
      }
      const value = Reflect.get(target, prop, target) as unknown;
      return typeof value === "function" ? (value as (...a: unknown[]) => unknown).bind(target) : value;
    },
  });
  decorated.set(store, wrapped);
  return wrapped;
}

const actingDecorated = new WeakMap<object, Store>();

/**
 * The store for ONE explicit act of the system: `audit` adds `actor_kind: "autopilot"` to an event that has no actor, whether or not `runAsAutopilot` is active around the call. The context argument is
 * the proof that the system is the one acting (a person's context is refused), so a function that takes an `AutopilotContext` (lib/server/draft-autopilot.ts) marks its own rows even when called
 * on its own.
 */
export function autopilotActingStore(ctx: AutopilotContext, store: Store): Store {
  if (!isAutopilot(ctx)) throw new Error("only the system's own context may act as the system");
  const known = actingDecorated.get(store);
  if (known) return known;
  const wrapped = new Proxy(store, {
    get(target, prop) {
      if (prop === "audit") {
        return (event: AuditEvent): Promise<void> => (event.actor === null ? target.audit({ ...event, details: { ...(event.details ?? {}), actor_kind: "autopilot" } }) : target.audit(event));
      }
      const value = Reflect.get(target, prop, target) as unknown;
      return typeof value === "function" ? (value as (...a: unknown[]) => unknown).bind(target) : value;
    },
  });
  actingDecorated.set(store, wrapped);
  return wrapped;
}
