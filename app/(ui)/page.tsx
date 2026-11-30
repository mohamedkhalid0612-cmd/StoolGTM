import type { Metadata } from "next";
import { LandingPage } from "@/components/landing/LandingPage";

// Public marketing landing page (milestone M1b, design approved 2026-11-30). Signed-in users reach the app from "Sign in".
export const metadata: Metadata = {
  title: { absolute: "StoolGTM · Research-first B2B prospecting" },
  description: "Source-linked research, fit scores for each ICP criterion and message drafts your team approves. Nothing is sent automatically.",
};

export default function Home() {
  return <LandingPage />;
}
