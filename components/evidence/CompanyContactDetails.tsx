"use client";

import { useEffect, useState } from "react";
import type { FindingView } from "@/lib/contracts/evidence";
import { api } from "@/lib/ui/api";
import { ContactDetailsCard } from "./ContactDetailsCard";

/**
 * The company's own contact details (contact page, role emails, phone) found on its website during research, shown in the Contacts section.
 * Re-read when the company's status changes (a run finished). A failed read shows nothing rather than a wrong "none found".
 */
export function CompanyContactDetails({ companyId, status }: { companyId: string; status: string }) {
  const [findings, setFindings] = useState<FindingView[] | null>(null);
  useEffect(() => {
    let stale = false;
    (async () => {
      try {
        const r = await api.getFindings(companyId);
        if (!stale) setFindings(r.findings);
      } catch {
        if (!stale) setFindings(null);
      }
    })();
    return () => {
      stale = true;
    };
  }, [companyId, status]);
  if (findings === null) return null;
  return <ContactDetailsCard findings={findings} />;
}
