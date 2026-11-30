import type { Metadata } from "next";
import { DiscoverView } from "@/components/discovery/DiscoverView";

export const metadata: Metadata = { title: "Find companies" };

export default function DiscoverPage() {
  return <DiscoverView />;
}
