"use client";

import { motion } from "framer-motion";
import { cx } from "@/lib/ui/cx";

export function Card({ className, children, as: Tag = "section", ...rest }: React.HTMLAttributes<HTMLElement> & { as?: "section" | "div" | "li" }) {
  return (
    <Tag className={cx("rounded-card bg-card p-5 shadow-card sm:p-6", className)} {...rest}>
      {children}
    </Tag>
  );
}

/** Fade-in and slide-up on mount. MotionConfig (providers.tsx) disables the movement when the user prefers reduced motion. */
export function FadeIn({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <motion.div className={className} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.25, ease: "easeOut" }}>
      {children}
    </motion.div>
  );
}

export function PageHeader({ title, description, action }: { title: string; description?: string; action?: React.ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
      <div className="min-w-0 space-y-1.5">
        <h1 className="text-[2rem] leading-[1.05] font-medium tracking-[-0.03em] text-ink sm:text-display">{title}</h1>
        {description ? <p className="max-w-3xl text-sm text-ink-muted sm:text-base">{description}</p> : null}
      </div>
      {action}
    </div>
  );
}
