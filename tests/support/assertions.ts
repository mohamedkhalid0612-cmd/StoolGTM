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
export function expectCrossOrgDenied(res: HttpResult): void {
  expect(res.status, "cross-org request must return 404").toBe(404);
  expect(res.text, "cross-org 404 must have an empty body").toBe("");
}

export function expectOk(res: HttpResult): void {
  expect([200, 201, 204], `expected success, got HTTP ${res.status}: ${res.text.slice(0, 200)}`).toContain(res.status);
}

/** True when a Data API read exposes none of the given values (used to prove no cross-org leak). */
export function bodyLeaks(res: HttpResult, secrets: string[]): string[] {
  return secrets.filter((s) => res.text.includes(s));
}
