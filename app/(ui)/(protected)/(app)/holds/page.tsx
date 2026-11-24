import type { Metadata } from "next";
import { HoldsView } from "@/components/companies/HoldsView";

export const metadata: Metadata = { title: "Holds" };

export default function HoldsPage() {
  return <HoldsView />;
}
