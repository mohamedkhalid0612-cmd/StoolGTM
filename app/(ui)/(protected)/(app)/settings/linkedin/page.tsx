import type { Metadata } from "next";
import { LinkedinSettingsPage } from "@/components/linkedin/LinkedinSettingsView";

export const metadata: Metadata = { title: "LinkedIn companion" };

export default function LinkedinSettingsRoute() {
  return <LinkedinSettingsPage />;
}
