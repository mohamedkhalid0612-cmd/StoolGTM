import type { Metadata } from "next";
import { AuditPage } from "@/components/audit/AuditView";

export const metadata: Metadata = { title: "Audit log" };

export default function AuditRoute() {
  return <AuditPage />;
}
