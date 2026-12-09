import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { MeResponse } from "@/lib/contracts/org";
import type { Role } from "@/lib/contracts/status";
import { can } from "@/lib/ui/permissions";
import { SessionContext, type Session } from "./SessionProvider";
import { AppShell } from "./AppShell";
import { AddCompaniesLink } from "./AddCompaniesLink";

vi.mock("next/navigation", () => ({
  usePathname: () => "/dashboard",
  useRouter: () => ({ replace() {}, push() {}, refresh() {}, prefetch() {} }),
}));

function session(roles: Role[]): Session {
  const me: MeResponse = { user: { id: "u1", email: "sam@agency.example" }, org: { id: "o1", name: "Agency" }, roles };
  return { state: { status: "ready", me }, me, isAdmin: can(roles, "admin"), refresh: async () => {} };
}

function render(roles: Role[], node: React.ReactElement): string {
  return renderToStaticMarkup(<SessionContext.Provider value={session(roles)}>{node}</SessionContext.Provider>);
}

describe("app shell by role (CR-012 shell board, lib/ui/permissions)", () => {
  it("shows a reviewer no Members page and no Add companies", () => {
    const shell = render(["reviewer"], <AppShell>page</AppShell>);
    expect(shell).not.toContain('href="/members"');
    expect(shell).not.toContain("Members");
    expect(render(["reviewer"], <AddCompaniesLink />)).toBe("");
  });

  it("shows an admin the Members page and Add companies", () => {
    expect(render(["admin"], <AppShell>page</AppShell>)).toContain('href="/members"');
    const link = render(["admin"], <AddCompaniesLink />);
    expect(link).toContain("Add companies");
    expect(link).toContain('href="/import"');
  });

  it("shows a researcher Add companies but no Members page", () => {
    expect(render(["researcher"], <AppShell>page</AppShell>)).not.toContain('href="/members"');
    expect(render(["researcher"], <AddCompaniesLink />)).toContain("Add companies");
  });

  it("keeps the page inside the main landmark with the skip link", () => {
    const shell = render(["reviewer"], <AppShell>page body</AppShell>);
    expect(shell).toContain('id="main"');
    expect(shell).toContain('href="#main"');
    expect(shell).toContain("page body");
  });
});
