/**
 * Politeness limits (FR-RES-2): at most 1 request per second per domain and at most 10 pages per company.
 * The clock is injected so tests never wait in real time.
 */
import { getRegistrableDomain, hostOf } from "./domain";

export interface Clock {
  now(): number; // epoch ms
  sleep(ms: number): Promise<void>;
}

export const systemClock: Clock = {
  now: () => Date.now(),
  sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
};

export const MAX_PAGES_PER_COMPANY = 10;
export const MIN_INTERVAL_MS = 1000;

/** Serializes requests per registrable domain with a minimum spacing. Slots are reserved synchronously, so concurrent callers queue in order. */
export class DomainRateLimiter {
  private next = new Map<string, number>();
  private readonly minIntervalMs: number;

  constructor(
    private readonly clock: Clock = systemClock,
    minIntervalMs: number = MIN_INTERVAL_MS,
  ) {
    // Never faster than 1 request per second, whatever the caller asks for.
    this.minIntervalMs = Math.max(MIN_INTERVAL_MS, minIntervalMs);
  }

  /** Resolves when a request to this domain may start. */
  async acquire(domainOrUrl: string): Promise<void> {
    const key = getRegistrableDomain(domainOrUrl) ?? hostOf(domainOrUrl) ?? domainOrUrl;
    const now = this.clock.now();
    const slot = Math.max(now, this.next.get(key) ?? 0);
    this.next.set(key, slot + this.minIntervalMs);
    const wait = slot - now;
    if (wait > 0) await this.clock.sleep(wait);
  }
}

/** Page budget per company: hard maximum 10 (FR-RES-2), lower values allowed from the job limits. */
export class PageBudget {
  readonly max: number;
  private count = 0;

  constructor(max: number = MAX_PAGES_PER_COMPANY) {
    this.max = Math.max(0, Math.min(Math.floor(max), MAX_PAGES_PER_COMPANY));
  }

  get used(): number {
    return this.count;
  }
  get remaining(): number {
    return this.max - this.count;
  }
  /** Reserves one page; false when the budget is exhausted. */
  tryConsume(): boolean {
    if (this.count >= this.max) return false;
    this.count += 1;
    return true;
  }
}
