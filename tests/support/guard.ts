/**
 * Safety guard for the live test harness (WS-QA). Pure functions: no network, no env.
 *
 * Rules (testing-strategy.md §2, "Database and Edge Function tests without Docker"):
 *  - every organization a test creates is named `test_<runId>_<prefix>`;
 *  - destructive operations (delete/patch with the secret key) are REFUSED for any organization whose
 *    name does not start with `test_`;
 *  - nothing is ever reset or dropped.
 */
export const TEST_ORG_PREFIX = "test_";

export class TestGuardError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TestGuardError";
  }
}

/** Short random id that makes names unique per test run (8 hex chars). */
export function newRunId(): string {
  return crypto.randomUUID().replace(/-/g, "").slice(0, 8);
}

export function testOrgName(runId: string, prefix: string): string {
  if (!/^[a-f0-9]{8}$/.test(runId)) throw new TestGuardError(`Bad run id: ${runId}`);
  const safe = prefix.toLowerCase().replace(/[^a-z0-9_-]/g, "-").slice(0, 60) || "org";
  return `${TEST_ORG_PREFIX}${runId}_${safe}`;
}

export function isTestOrgName(name: unknown): name is string {
  return typeof name === "string" && name.startsWith(TEST_ORG_PREFIX) && name.length > TEST_ORG_PREFIX.length;
}

/** Throws unless the organization name marks it as a test organization. */
export function assertTestOrgName(name: unknown, context = "operation"): asserts name is string {
  if (!isTestOrgName(name)) {
    throw new TestGuardError(
      `REFUSED ${context}: organization name ${JSON.stringify(typeof name === "string" ? name.slice(0, 40) : name)} does not start with "${TEST_ORG_PREFIX}". Destructive test operations only touch test organizations.`,
    );
  }
}

/** Synthetic users only ever use the reserved `.example` TLD (RFC 2606). */
export function syntheticEmail(runId: string, n: number): string {
  return `qa-${runId}-${n}@qa.example`;
}

export function isSyntheticEmail(email: unknown): email is string {
  return typeof email === "string" && /^qa-[a-f0-9]{8}-\d+@qa\.example$/.test(email);
}

/** Tables that are never touched by destructive helpers: the audit log is insert-only (FR-LOG-1). */
export const NEVER_DELETE_TABLES = ["audit_events"] as const;
