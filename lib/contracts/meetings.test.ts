/**
 * The booking link rule (lib/contracts/meetings.ts `normalizeBookingLink`): a safe https link in a stored form that the database check `autopilot_settings_booking_link_chk` (migration 20261217023000) takes.
 * Pure, offline. The empty host label (a double dot, a leading or a trailing dot) is refused here, so the settings service answers the plain 422 and never meets a raw check violation (23514).
 */
import { describe, expect, it } from "vitest";
import { BOOKING_LINK_MAX_CHARS, normalizeBookingLink } from "./meetings";

describe("normalizeBookingLink: the host", () => {
  it.each([
    ["a double dot", "https://cal..com/x"],
    ["a leading dot", "https://.cal.com/x"],
    ["a leading dot and a short host", "https://.a.com/"],
    ["a double dot in the middle", "https://a..b.example/x"],
    ["a double dot further on", "https://a.b..c.example/x"],
    ["a trailing dot", "https://cal.com./x"],
    ["two trailing dots", "https://cal.com../x"],
    ["three trailing dots", "https://cal.com.../x"],
    ["two leading dots", "https://..cal.com/x"],
    ["only dots", "https://.../x"],
    ["no dot at all", "https://cal/x"],
    ["an underscore", "https://exa_mple.com/x"],
  ])("refuses %s", (_what, input) => {
    expect(normalizeBookingLink(input), input).toBeNull();
  });

  it.each([
    ["https://cal.com/me", "https://cal.com/me"],
    ["https://Cal.COM/Me/Intro", "https://cal.com/Me/Intro"],
    ["https://a.b.c.example.co.uk/x", "https://a.b.c.example.co.uk/x"],
    ["https://a-b.example/x", "https://a-b.example/x"],
    ["https://a--b.example/x", "https://a--b.example/x"],
    ["https://1.example/x", "https://1.example/x"],
    ["https://cal.com?x=1", "https://cal.com/?x=1"],
  ])("keeps %s", (input, stored) => {
    expect(normalizeBookingLink(input)).toBe(stored);
  });

  it("whatever it returns is a value the database check takes (the check's own pattern, copied: https, labels of letters, digits and hyphens, none empty, a path without space, control character or fragment)", () => {
    const db = /^https:\/\/[a-z0-9-]+(\.[a-z0-9-]+)+(\/[^\s\x00-\x1f\x7f#]*)?$/;
    for (const input of ["https://cal.com/me", "https://Calendly.com/a-b/30min", "https://sub.domain.example.co.uk/a/b/c?x=1&y=2", "https://cal.com", "https://cal.com:443/me", "https://bücher.example/x", "https://cal.com/café"]) {
      const n = normalizeBookingLink(input);
      expect(n, input).not.toBeNull();
      expect(db.test(n!), `${input} -> ${n}`).toBe(true);
      expect(n!.length).toBeLessThanOrEqual(BOOKING_LINK_MAX_CHARS);
    }
  });
});
