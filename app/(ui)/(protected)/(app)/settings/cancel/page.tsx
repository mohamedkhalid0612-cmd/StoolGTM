import type { Metadata } from "next";
import { CancelPage } from "@/components/cancel/CancelView";

export const metadata: Metadata = { title: "Cancel your organization" };

export default function CancelRoute() {
  return <CancelPage />;
}
