/**
 * CR-016 phase E1: the one clock of the LinkedIn services (settings, contacts, queue, claim, results). A test fixes it with `setLinkedinClock` so the window, the limits, the lease and the
 * waiting rules are deterministic. In production it is the system clock. Nothing else in this phase reads the time.
 */
let nowOverride: (() => Date) | null = null;

export function setLinkedinClock(fn: (() => Date) | null): void {
  nowOverride = fn;
}

export const linkedinNow = (): Date => (nowOverride ? nowOverride() : new Date());
