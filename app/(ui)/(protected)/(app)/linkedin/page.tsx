import type { Metadata } from "next";
import { LinkedinQueueView } from "@/components/linkedin/LinkedinQueueView";

export const metadata: Metadata = { title: "LinkedIn queue" };

export default function LinkedinQueuePage() {
  return <LinkedinQueueView />;
}
