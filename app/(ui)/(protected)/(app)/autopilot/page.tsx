import type { Metadata } from "next";
import { AutopilotPage } from "@/components/autopilot/AutopilotView";

export const metadata: Metadata = { title: "Autopilot" };

export default function AutopilotRoute() {
  return <AutopilotPage />;
}
