/**
 * AC08: Duplicate research run (US04). PRD v2.2 §13.10.   Plan: T-M2-A06.   Requirements: FR-DUP-5.
 * Given S01 with an active run, a second start request returns the active run; one run only.
 * Log event: RUN_ALREADY_ACTIVE.
 *
 * BLOCKED: the research-start route and the run queue are M3 deliverables. Written, skipped, never reported as passed.
 * The database half (unique index research_runs_one_active) belongs to WS-SEC/M3; this suite only needs the route.
 *
 * Test name -> requirement / test ID
 *   "AC08 BLOCKED: needs M3 or M5 - a second research start returns the active run"   AC08  FR-DUP-5  T-M2-A06
 *   "AC08 BLOCKED: needs M3 or M5 - exactly one active run exists for the company"    AC08  FR-DUP-5  T-M2-A06
 *   "AC08 BLOCKED: needs M3 or M5 - RUN_ALREADY_ACTIVE is audited"                    AC08  T-M2-A06
 */
import { describe, expect, it } from "vitest";
import { BLOCKED_M3_M5 } from "../support/m2";

describe("AC08: duplicate research run (BLOCKED)", () => {
  // When M3 lands: import S01, POST the research-start route twice for it, expect the same run id both times,
  // one row in research_runs with status QUEUED/RESEARCHING, and an audit RUN_ALREADY_ACTIVE. Steps to be filled by the M3 suite owner.
  it.skip(`AC08 ${BLOCKED_M3_M5} - a second research start returns the active run`, () => {
    expect.fail("not implemented until the research-start route exists");
  });
  it.skip(`AC08 ${BLOCKED_M3_M5} - exactly one active run exists for the company`, () => {
    expect.fail("not implemented until the research-start route exists");
  });
  it.skip(`AC08 ${BLOCKED_M3_M5} - RUN_ALREADY_ACTIVE is audited`, () => {
    expect.fail("not implemented until the research-start route exists");
  });
});
