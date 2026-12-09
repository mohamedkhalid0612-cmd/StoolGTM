import { describe, expect, it } from "vitest";
import type { Member } from "@/lib/contracts/org";
import { ROLE_OPTIONS } from "@/components/members/roles";
import { MEMBER_SWATCH, removeText, rolesNote, teamNumbers } from "./members-view";

const members: Member[] = [
  { user_id: "u_1", email: "asha@acme.example", roles: ["admin", "researcher", "reviewer"], status: "active" },
  { user_id: "u_2", email: "daniel@acme.example", roles: ["researcher"], status: "active" },
  { user_id: "u_3", email: "tom@acme.example", roles: ["reviewer"], status: "active" },
  { user_id: "u_4", email: "meera@acme.example", roles: ["reviewer"], status: "invited" },
];

describe("Your team (Members choice K1)", () => {
  it("counts members, status and roles from the loaded list; someone with several roles counts in each", () => {
    const n = teamNumbers(members);
    expect(n).toMatchObject({ total: 4, active: 3, invited: 1 });
    expect(n.roles.map((r) => [r.label, r.count])).toEqual([
      ["Admins", 1],
      ["Researchers", 2],
      ["Reviewers", 3],
    ]);
  });

  it("does not count a removed person", () => {
    expect(teamNumbers([...members, { user_id: "u_9", email: "old@acme.example", roles: ["admin"], status: "removed" }])).toMatchObject({ total: 4, active: 3 });
  });

  it("says the roles add up to more than the number of members", () => {
    expect(rolesNote(4)).toBe("Someone with several roles counts in each, so the roles add up to more than 4.");
  });

  it("tells active from invited by pattern as well as colour", () => {
    expect(MEMBER_SWATCH.active.pattern).toBe("hatch");
    expect(MEMBER_SWATCH.invited.pattern).toBe("dots");
  });
});

describe("remove confirm (Members choice C2)", () => {
  it("says an invitation is withdrawn and a member loses access", () => {
    expect(removeText("invited", "Acme Research Ltd")).toBe("Their invitation is withdrawn. They cannot join Acme Research Ltd unless you invite them again.");
    expect(removeText("active", "Acme Research Ltd")).toBe("They lose access to Acme Research Ltd immediately. You can invite them again later.");
  });
});

describe("role descriptions (Members choice R2)", () => {
  it("has the three roles, each described once, in the approved words", () => {
    expect(ROLE_OPTIONS.map((r) => r.value)).toEqual(["admin", "researcher", "reviewer"]);
    expect(ROLE_OPTIONS[2].description).toBe("Manages holds and resolves conflicts.");
    expect(ROLE_OPTIONS[1].description).toBe("Imports and adds companies, starts and cancels research and views results.");
  });
});
