import type { Metadata } from "next";
import { OutreachView } from "@/components/outreach/OutreachView";

export const metadata: Metadata = { title: "Outreach" };

export default function OutreachPage() {
  return <OutreachView />;
}
