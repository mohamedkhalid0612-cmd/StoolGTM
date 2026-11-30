/**
 * Typed discovery errors (M4b). The message is plain English and safe to show on the page: it never carries a key, a URL, a snippet or a title.
 * `status` is the HTTP status the API should answer with (503 = not set up, 502 = the search provider failed, 504 = it timed out, 429 = it limited us).
 */
export type DiscoveryErrorCode = "NOT_CONFIGURED" | "NO_QUERIES" | "PROVIDER_FAILED" | "TIMEOUT" | "RATE_LIMITED" | "BAD_RESPONSE";

const STATUS: Record<DiscoveryErrorCode, number> = {
  NOT_CONFIGURED: 503,
  NO_QUERIES: 409,
  PROVIDER_FAILED: 502,
  TIMEOUT: 504,
  RATE_LIMITED: 502,
  BAD_RESPONSE: 502,
};

export class DiscoveryError extends Error {
  readonly status: number;
  constructor(
    readonly code: DiscoveryErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "DiscoveryError";
    this.status = STATUS[code];
  }
}

export const NOT_SET_UP_MESSAGE = "Company search is not set up yet";
