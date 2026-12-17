import type { Metadata } from "next";
import { RepliesPage } from "@/components/replies/RepliesView";

export const metadata: Metadata = { title: "Replies" };

export default function RepliesRoute() {
  return <RepliesPage />;
}
