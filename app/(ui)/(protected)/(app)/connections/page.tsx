import type { Metadata } from "next";
import { ConnectionsPage } from "@/components/linkedin/ConnectionsPage";

export const metadata: Metadata = { title: "Connections" };

// The workspace session must load before this page can render.
export const instant = false;

export default function ConnectionsRoute() {
  return <ConnectionsPage />;
}
