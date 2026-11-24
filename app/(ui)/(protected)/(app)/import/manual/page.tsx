import type { Metadata } from "next";
import { ManualEntryView } from "@/components/imports/ManualEntryView";

export const metadata: Metadata = { title: "Add a company" };

export default function ManualEntryPage() {
  return <ManualEntryView />;
}
