/** Shared assertions for API-level suites (WS-QA). Uses the ApiError shape from lib/contracts/org.ts. */
import { expect } from "vitest";
import { ApiError, type ApiErrorCode } from "../../lib/contracts/org";
import type { HttpResult } from "./supabase";

/** Expect an ApiError response with the given status and code. */
export function expectApiError(res: HttpResult, status: number, code: ApiErrorCode): void {
  expect(res.status, `HTTP status (body: ${res.text.slice(0, 200)})`).toBe(status);
  const parsed = ApiError.safeParse(res.json);
  expect(parsed.success, `body must match ApiError, got: ${res.text.slice(0, 200)}`).toBe(true);
  if (parsed.success) expect(parsed.data.error.code).toBe(code);
}

/**
 * Cross-organization denial (NFR-SEC-2): 404 and an EMPTY body, so nothing about the other
 * organization (not even that it exists) is revealed.
 */
/**
 * Cross-organization denial (NFR-SEC-2, AC30): 404 with the generic NOT_FOUND error, no field details and no data.
 * When `baseline` (the response for a NON-EXISTENT id) is given, the two must be identical: another organization's
 * resource must be indistinguishable from a resource that does not exist, so existence is never revealed.
 */
export function expectCrossOrgDenied(res: HttpResult, baseline?: HttpResult): void {
  expect(res.status, "cross-org request must return 404").toBe(404);
  let body: { error?: { code?: string; fields?: unknown } } = {};
  try { body = JSON.parse(res.text); } catch { /* an empty body is also acceptable: it carries no data */ }
  if (res.text !== "") {
    expect(body.error?.code, "cross-org 404 must be the generic NOT_FOUND error (or ORG_NOT_FOUND for users without an organization)").toMatch(/^(NOT_FOUND|ORG_NOT_FOUND)$/);
    expect(body.error?.fields, "cross-org 404 must not carry field details").toBeUndefined();
  }
  if (baseline) {
    expect(res.status, "cross-org response must match the non-existent-id response").toBe(baseline.status);
    expect(res.text, "cross-org response must be identical to the non-existent-id response (no existence leak)").toBe(baseline.text);
  }
}

export function expectOk(res: HttpResult): void {
  expect([200, 201, 204], `expected success, got HTTP ${res.status}: ${res.text.slice(0, 200)}`).toContain(res.status);
}

/** True when a Data API read exposes none of the given values (used to prove no cross-org leak). */
export function bodyLeaks(res: HttpResult, secrets: string[]): string[] {
  return secrets.filter((s) => res.text.includes(s));
}
