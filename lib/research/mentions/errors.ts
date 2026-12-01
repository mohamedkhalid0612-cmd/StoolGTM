/**
 * Typed errors of the mentions step (CR-008). Mirrors DiscoveryError: the message is plain English, safe to show on the page and to write to the
 * run log, and never carries a key, a URL, a title or a snippet. A failure of this step never fails the website research (the caller catches it).
 */
import { DiscoveryError } from "../discovery/errors";
import type { SocialLink } from "../../contracts/mentions";

export type MentionsErrorCode = "NOT_CONFIGURED" | "PROVIDER_FAILED" | "TIMEOUT" | "RATE_LIMITED" | "BAD_RESPONSE";

export const MENTIONS_NOT_SET_UP_MESSAGE = "Public search is not set up yet";
export const MENTIONS_DID_NOT_FINISH_MESSAGE = "Public search did not finish";

const MESSAGE: Record<MentionsErrorCode, string> = {
  NOT_CONFIGURED: MENTIONS_NOT_SET_UP_MESSAGE,
  PROVIDER_FAILED: MENTIONS_DID_NOT_FINISH_MESSAGE,
  TIMEOUT: "Public search took too long",
  RATE_LIMITED: "Public search is busy",
  BAD_RESPONSE: MENTIONS_DID_NOT_FINISH_MESSAGE,
};

export class MentionsError extends Error {
  /**
   * The social links read from the company's own website before the search failed. They need no search, so the caller may still save them.
   * Empty when the failure happened before they were read.
   */
  readonly partial: { social_links: SocialLink[]; searches: number };
  constructor(
    readonly code: MentionsErrorCode,
    partial?: { social_links?: SocialLink[]; searches?: number },
  ) {
    super(MESSAGE[code]);
    this.name = "MentionsError";
    this.partial = { social_links: partial?.social_links ?? [], searches: partial?.searches ?? 0 };
  }
}

/**
 * Turns anything a search (or the provider resolver) threw into a MentionsError with a fixed plain message. The original message is never copied:
 * a provider message could carry a URL or a key.
 */
export function toMentionsError(e: unknown, partial?: { social_links?: SocialLink[]; searches?: number }): MentionsError {
  if (e instanceof MentionsError) return e;
  if (e instanceof DiscoveryError) {
    const code: MentionsErrorCode = e.code === "NOT_CONFIGURED" || e.code === "TIMEOUT" || e.code === "RATE_LIMITED" || e.code === "BAD_RESPONSE" ? e.code : "PROVIDER_FAILED";
    return new MentionsError(code, partial);
  }
  return new MentionsError("PROVIDER_FAILED", partial);
}
