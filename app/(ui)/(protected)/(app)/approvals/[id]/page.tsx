import type { Metadata } from "next";
import { ApprovalView } from "@/components/approvals/ApprovalView";

export const metadata: Metadata = { title: "Approve a draft" };

export default async function ApprovalPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  // `key` makes Next and J open the next draft with fresh state (no consent tick or edit carried over from the last one).
  return <ApprovalView key={id} id={id} />;
}
