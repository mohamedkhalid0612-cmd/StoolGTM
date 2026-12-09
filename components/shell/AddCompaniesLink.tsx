"use client";

import Link from "next/link";
import { Plus } from "lucide-react";
import { can } from "@/lib/ui/permissions";
import { useSession } from "./SessionProvider";

/**
 * "Add companies" in the Home and Companies page headers (CR-012 shell board row 1, Companies choice A1): opens the Import
 * page. Admins and researchers only (`can(roles, "import")`); reviewers cannot import, so they do not see it.
 */
export function AddCompaniesLink() {
  const { me } = useSession();
  if (!can(me?.roles, "import")) return null;
  return (
    <Link
      href="/import"
      className="inline-flex min-h-11 items-center gap-2 rounded-full bg-accent px-4 text-sm font-semibold text-on-accent no-underline hover:bg-accent-strong hover:text-on-accent"
    >
      <Plus aria-hidden className="size-4" />
      Add companies
    </Link>
  );
}
