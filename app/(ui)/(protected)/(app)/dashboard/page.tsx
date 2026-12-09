import { Suspense } from "react";
import type { Metadata } from "next";
import { DashboardView } from "@/components/shell/DashboardView";
import { BentoSkeleton } from "@/components/ui/BentoSkeleton";

export const metadata: Metadata = { title: "Home" };

export default function DashboardPage() {
  // Home keeps its date range in the page address (`useSearchParams`), which needs a Suspense boundary.
  return (
    <Suspense fallback={<BentoSkeleton label="Loading your numbers…" />}>
      <DashboardView />
    </Suspense>
  );
}
