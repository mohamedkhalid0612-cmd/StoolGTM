import { Building2, ClipboardCheck, FileUp, House, ListChecks, MailCheck, Megaphone, MonitorSmartphone, Pause, Search, Tag, Target, Users, type LucideIcon } from "lucide-react";
import { can } from "@/lib/ui/permissions";

export interface NavItem {
  href: string;
  label: string;
  icon: LucideIcon;
  adminOnly?: boolean;
}

/**
 * The app's pages in workflow order, the same list in the top bar pills and in the Menu (CR-012 shell board, rows 1, 2
 * and 5). Members comes last and only admins see it (`can(roles, "admin")`, CR-012 decision 12). Approvals (M5) comes after Companies, where a
 * draft is written, and every role sees it: a researcher reads the queue and the drafts, a reviewer or admin decides. Outreach (CR-015) comes right after Approvals,
 * where a decided draft goes on: the messages a person marked as sent and what happened to them. Everyone reads it; a reviewer or admin records the outcomes.
 * Campaigns (CR-015 phase C) comes right after Outreach: the named groups of companies and how far each has come. Everyone reads it; a reviewer or admin manages them.
 * The LinkedIn queue (CR-016 phase E2) comes right after Campaigns: the connection requests and approved messages the LinkedIn companion works through. Every role sees the page
 * (a Researcher gets a note and the numbers, because the queue names people); a reviewer or admin cancels waiting tasks.
 */
export const NAV: NavItem[] = [
  { href: "/dashboard", label: "Home", icon: House },
  { href: "/icp", label: "ICP", icon: Target },
  { href: "/offers", label: "Offers", icon: Tag },
  { href: "/discover", label: "Discover", icon: Search },
  { href: "/import", label: "Import", icon: FileUp },
  { href: "/companies", label: "Companies", icon: Building2 },
  { href: "/approvals", label: "Approvals", icon: ClipboardCheck },
  { href: "/outreach", label: "Outreach", icon: MailCheck },
  { href: "/campaigns", label: "Campaigns", icon: Megaphone },
  { href: "/linkedin", label: "LinkedIn queue", icon: MonitorSmartphone },
  { href: "/holds", label: "Holds", icon: Pause },
  { href: "/lists", label: "Lists", icon: ListChecks },
  { href: "/members", label: "Members", icon: Users, adminOnly: true },
];

export function navFor(roles: readonly string[]): NavItem[] {
  const admin = can(roles, "admin");
  return NAV.filter((i) => !i.adminOnly || admin);
}

export function isActive(pathname: string, href: string): boolean {
  return pathname === href || pathname.startsWith(`${href}/`);
}

/** The first two letters of the email address, as on the account button (shell board row 9, choice A). */
export function initials(email: string): string {
  return email.slice(0, 2).toUpperCase();
}

/** Roles as words: "Admin, Researcher, Reviewer". */
export function roleWords(roles: string[]): string[] {
  return roles.map((r) => r.charAt(0).toUpperCase() + r.slice(1));
}
