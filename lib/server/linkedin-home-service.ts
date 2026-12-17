/**
 * CR-016 phase E2: the LinkedIn companion's numbers for Home (contract: the optional `linkedin` object of GET /api/dashboard/summary, `LinkedinHomeNumbers`). Every role that can open Home gets
 * it; the organization id comes from the session. Numbers only: the store reads counts, never a contact's name, a profile link or a text, and nothing here writes an audit row or logs a value.
 *
 * `enabled` and `paused` come from the settings (the defaults when the organization never saved any: off, not paused). "Today" is the calendar day of the settings time zone, read from the one
 * LinkedIn clock, so a message the companion delivered after midnight in that zone counts for the new day. A failed read leaves `linkedin` out of the summary (Home still opens), like the
 * outreach numbers.
 */
import type { LinkedinHomeNumbers } from "@/lib/contracts";
import { toHomeNumbers, zonedDayStart, zonedNextDayStart } from "@/lib/domain/linkedin";
import { ApiError } from "./errors";
import { linkedinNow } from "./linkedin-clock";
import { settingsOf } from "./linkedin-core";
import type { Store } from "./store";

const kindOf = (e: unknown): string => (e instanceof ApiError ? `${e.name}:${e.code}` : e instanceof Error ? e.name : "unknown");

/** The Home numbers of the companion, or `undefined` when they could not be read (Home then leaves `linkedin` out). Never throws. */
export async function readLinkedinHomeNumbers(store: Store, orgId: string): Promise<LinkedinHomeNumbers | undefined> {
  try {
    const at = linkedinNow();
    const settings = await settingsOf(store, orgId);
    const counts = await store.linkedinHomeCounts(orgId, zonedDayStart(at, settings.timezone).toISOString(), zonedNextDayStart(at, settings.timezone).toISOString());
    return toHomeNumbers(settings, counts);
  } catch (e) {
    console.warn(`LinkedIn numbers could not be read: ${kindOf(e)}`);
    return undefined;
  }
}
