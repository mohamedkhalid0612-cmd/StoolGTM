import type { Metadata } from "next";
import { UsagePage } from "@/components/usage/UsageView";

export const metadata: Metadata = { title: "Usage and limits" };

export default function UsageRoute() {
  return <UsagePage />;
}
