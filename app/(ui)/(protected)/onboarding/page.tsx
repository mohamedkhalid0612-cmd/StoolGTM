import type { Metadata } from "next";
import { OnboardingForm } from "@/components/auth/OnboardingForm";

export const metadata: Metadata = { title: "Set up your organization" };

export default function OnboardingPage() {
  return <OnboardingForm />;
}
