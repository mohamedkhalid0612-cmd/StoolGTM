import { describe, expect, it } from "vitest";
import { DRAFT_TRANSITIONS, canDraftTransition, type DraftState, type Role } from "@/lib/contracts";
import { hasAnyRole } from "./roles";
import {
  COPYABLE_STATES,
  DRAFT_REVIEWER_ROLES,
  DRAFT_WRITER_ROLES,
  REVOKE_PATH,
  WRITE_AGAIN_REFUSAL,
  WRITE_AGAIN_STATES,
  assertDraftMove,
  canWriteAgain,
  draftPermissions,
  startStatesOf,
  wrongStateMessage,
  type DraftAction,
} from "./draft-states";

const STATES = Object.keys(DRAFT_TRANSITIONS) as DraftState[];
const ACTIONS: DraftAction[] = ["approve", "reject", "edit", "revoke", "copy", "export"];
const can = (roles: Role[], state: DraftState, over: Partial<{ isNewest: boolean; companyBlocked: boolean }> = {}) => draftPermissions({ roles, state, isNewest: true, companyBlocked: false, ...over });

describe("who may write and who may decide (decision 10)", () => {
  it("writers are Researcher only (Admin counts as every role; PRD 5.2); deciders are Reviewer only (Admin counts)", () => {
    expect(DRAFT_WRITER_ROLES).toEqual(["researcher"]);
    expect(DRAFT_REVIEWER_ROLES).toEqual(["reviewer"]);
  });

  it("a person who holds only the Reviewer role is not a writer; a Researcher and an Admin are", () => {
    const writes = (roles: Role[]) => hasAnyRole(roles, DRAFT_WRITER_ROLES);
    expect(writes(["reviewer"])).toBe(false);
    expect(writes(["researcher"])).toBe(true);
    expect(writes(["admin"])).toBe(true);
    expect(writes(["reviewer", "researcher"])).toBe(true);
  });

  it("a Researcher can do nothing with a draft, in any state", () => {
    for (const state of STATES) expect(Object.values(can(["researcher"], state)).every((v) => v === false)).toBe(true);
  });

  it("a Reviewer and an Admin can act exactly where the action starts", () => {
    for (const roles of [["reviewer"], ["admin"]] as Role[][]) {
      for (const state of STATES) {
        const p = can(roles, state);
        for (const a of ACTIONS) expect(p[a], `${roles[0]} ${a} in ${state}`).toBe(startStatesOf(a).includes(state));
      }
    }
  });

  it("only the newest version can be acted on", () => {
    for (const state of STATES) expect(Object.values(can(["reviewer"], state, { isNewest: false })).every((v) => v === false)).toBe(true);
  });

  it("approve, copy and export are refused for a company on hold or blocked; reject, edit and revoke are not", () => {
    expect(can(["reviewer"], "DRAFT_READY", { companyBlocked: true })).toMatchObject({ approve: false, reject: true, edit: true });
    expect(can(["reviewer"], "APPROVED", { companyBlocked: true })).toMatchObject({ revoke: true, copy: false, export: false });
    expect(can(["reviewer"], "EXPORTED", { companyBlocked: true })).toMatchObject({ copy: false, export: false });
  });

  it("copy and export work from APPROVED and EXPORTED only", () => {
    expect(COPYABLE_STATES).toEqual(["APPROVED", "EXPORTED"]);
    expect(startStatesOf("revoke")).toEqual(["APPROVED"]);
    expect(startStatesOf("approve")).toEqual(["DRAFT_READY"]);
  });
});

describe("writing a new version (decision 8)", () => {
  it("is allowed with no draft, or when the newest is waiting, revoked, rejected, voided or not ready", () => {
    expect(canWriteAgain(null)).toBe(true);
    for (const s of ["DRAFT_READY", "REVOKED", "REJECTED", "NEEDS_RESOLUTION", "VOIDED"] as DraftState[]) expect(canWriteAgain(s)).toBe(true);
    expect(WRITE_AGAIN_STATES).toHaveLength(5);
  });

  it("is refused in every other state, each with a plain reason", () => {
    for (const s of STATES.filter((x) => !WRITE_AGAIN_STATES.includes(x))) {
      expect(canWriteAgain(s)).toBe(false);
      expect(WRITE_AGAIN_REFUSAL[s], s).toMatch(/\./);
    }
  });
});

describe("plain refusals", () => {
  it("name the state in words and say what the action needs, never a draft text", () => {
    expect(wrongStateMessage("approve", "REJECTED")).toBe("This draft cannot be approved: it is rejected. It can only be approved while it is waiting for a decision.");
    expect(wrongStateMessage("revoke", "EXPORTED")).toMatch(/already copied or exported.*before the draft is first copied or exported/);
    for (const s of STATES) for (const a of ACTIONS) expect(wrongStateMessage(a, s)).toMatch(/^This draft cannot be /);
    // EDITED is a replaced version, never one that is "being edited"
    expect(wrongStateMessage("approve", "EDITED")).toBe("This draft cannot be approved: it is no longer the newest version (a newer one replaced it). It can only be approved while it is waiting for a decision.");
    expect(WRITE_AGAIN_REFUSAL.EDITED).not.toMatch(/being edited/);
  });
});

describe("the state machine", () => {
  it("revoke is two legal moves: APPROVED to REVOKED, then back to DRAFT_READY", () => {
    expect(REVOKE_PATH).toEqual(["REVOKED", "DRAFT_READY"]);
    expect(canDraftTransition("APPROVED", "REVOKED")).toBe(true);
    expect(canDraftTransition("REVOKED", "DRAFT_READY")).toBe(true);
    expect(() => assertDraftMove("APPROVED", "REVOKED")).not.toThrow();
  });

  it("every move an action makes is in the transition table, and nothing leads to SENT", () => {
    const moves: [DraftState, DraftState][] = [["DRAFT_READY", "APPROVED"], ["DRAFT_READY", "REJECTED"], ["DRAFT_READY", "EDITED"], ["APPROVED", "EXPORTED"], ["DRAFT_READY", "VOIDED"], ["APPROVED", "VOIDED"]];
    for (const [from, to] of moves) expect(canDraftTransition(from, to), `${from} to ${to}`).toBe(true);
    expect(() => assertDraftMove("EXPORTED", "APPROVED")).toThrow(/Illegal/);
    expect(() => assertDraftMove("APPROVED", "SENT")).toThrow(/Illegal/);
    for (const s of STATES) expect(DRAFT_TRANSITIONS[s]).not.toContain("SENT");
  });
});
