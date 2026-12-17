/** Shared helpers of the companion's tests: tasks, leases, hashes. Nothing here touches the network or a real browser. */
import { createHash } from "node:crypto";
import { profileUrlFor } from "../../src/linkedin-urls.mjs";

export const sha256 = (text: string): string => createHash("sha256").update(text, "utf8").digest("hex");

/** Fake text for a message (no real person, no real company). */
export const TEXT = "Hello, I saw that your new clinic opened in October and would like to ask how hiring is going.";
export const SLUG = "test-person-4711";
export const PROFILE = profileUrlFor(SLUG);
export const FAR = 10 * 60_000;

export type Kind = "CONNECT" | "CHECK_CONNECTION" | "MESSAGE" | "FIND_CONTACTS" | "CHECK_REPLY";
export interface TestTask {
  task_id: string;
  kind: Kind;
  /** Absent for FIND_CONTACTS (a search is about a company). */
  profile_url?: string;
  lease_expires_at: string;
  text?: string;
  text_hash?: string;
  /** FIND_CONTACTS only. */
  company_name?: string;
  title_keywords?: string[];
  max_results?: number;
  /** CHECK_REPLY only. */
  max_messages?: number;
}

let counter = 0;
const nextId = (): string => `00000000-0000-4000-8000-${String(++counter).padStart(12, "0")}`;

/** The company and the job-title phrases of the tests of FIND_CONTACTS: made-up business and made-up ICP, no real person or company. */
export const FIND_COMPANY = "Fakeplace Test Clinics";
export const FIND_TITLES = ["head of people", "hr director"];

export function makeTask(kind: Kind, o: Partial<TestTask> = {}): TestTask {
  const base: TestTask = { task_id: nextId(), kind, lease_expires_at: new Date(Date.now() + 300_000).toISOString() };
  if (kind !== "FIND_CONTACTS") base.profile_url = PROFILE;
  if (kind === "MESSAGE") {
    base.text = TEXT;
    base.text_hash = sha256(TEXT);
  }
  if (kind === "FIND_CONTACTS") {
    base.company_name = FIND_COMPANY;
    base.title_keywords = [...FIND_TITLES];
    base.max_results = 5;
  }
  if (kind === "CHECK_REPLY") base.max_messages = 5;
  return { ...base, ...o };
}

/** A lease with this much time left, always. */
export const lease = (ms: number = FAR) => ({ msLeft: () => ms });
/** A lease that answers with these values one after the other (the last one repeats). */
export const leaseSequence = (values: number[]) => {
  let i = 0;
  return { msLeft: () => values[Math.min(i++, values.length - 1)] };
};
export const noSleep = async (): Promise<void> => {};

/** An in-memory stand-in for the local record of sent messages (settings.mjs `fileSentLog`): ids only. */
export function memorySentLog(initial: string[] = []) {
  const ids = [...initial];
  return {
    ids,
    has: async (id: string) => ids.includes(id),
    add: async (id: string) => {
      ids.push(id);
    },
  };
}
