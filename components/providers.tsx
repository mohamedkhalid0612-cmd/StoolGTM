"use client";

import { MotionConfig } from "framer-motion";
import { MockProvider } from "@/components/mock-provider";

/** Root client providers. MotionConfig makes every Framer Motion animation respect prefers-reduced-motion. */
export function Providers({ children }: { children: React.ReactNode }) {
  return (
    <MotionConfig reducedMotion="user">
      <MockProvider>{children}</MockProvider>
    </MotionConfig>
  );
}
