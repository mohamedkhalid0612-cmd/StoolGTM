"use client";

import { useId, useState } from "react";
import { ChevronDown } from "lucide-react";
import type { ImportRowResult } from "@/lib/contracts/status";
import { cx } from "@/lib/ui/cx";
import { BentoCard } from "@/components/ui/bento/BentoCard";
import { IconButton } from "@/components/ui/IconButton";
import { RowResultBadge } from "@/components/ui/IntakeBadges";

/**
 * "How the checks work" (Import choices C1 and PH1; plan 5.4): the seven checks in the order the code runs them, each with the
 * result badge it gives. Fixed text written from that order; nothing on it is live. From 768 px it is always open; on phones it
 * starts closed under the upload card or the form and one tap opens it (a 44 px round button, `aria-expanded`).
 *
 *   <HowChecksCard />
 */
const STEPS: readonly { title: string; result: ImportRowResult; text: string }[] = [
  { title: "Required values", result: "REJECTED_INVALID", text: "Missing or wrong: only that row stops." },
  { title: "Already in your list", result: "DUPLICATE", text: "Same domain: linked to the original." },
  { title: "Do-not-contact list", result: "SUPPRESSED", text: "Added for the record, never researched." },
  { title: "Existing clients", result: "BLOCKED_EXISTING_CLIENT", text: "Added for the record, never researched." },
  { title: "Possible personal data", result: "ON_HOLD", text: "Free-mail contact or a sole-trader note." },
  { title: "Country rules", result: "ON_HOLD", text: "Not GB, US, DE, IN, AE or MY: a reviewer or admin decides." },
  { title: "Everything else", result: "ACCEPTED", text: "Added. Research does not start by itself." },
];

export function HowChecksCard({ className }: { className?: string }) {
  const [open, setOpen] = useState(false);
  const bodyId = useId();
  return (
    <BentoCard
      title="How the checks work"
      description={
        <>
          <span className="md:hidden">7 steps in this order; the first that applies decides.</span>
          <span className="hidden md:inline">In this order; the first that applies decides.</span>
        </>
      }
      actions={
        <IconButton
          label="The 7 steps of the checks"
          icon={ChevronDown}
          aria-expanded={open}
          aria-controls={bodyId}
          onClick={() => setOpen((o) => !o)}
          className={cx("md:hidden", open && "[&_svg]:rotate-180")}
        />
      }
      className={className}
      bodyClassName="gap-0"
    >
      <div id={bodyId} className={cx("flex-1 flex-col", open ? "flex" : "hidden md:flex")}>
        <ol className="m-0 flex list-none flex-1 flex-col justify-between gap-[9px] p-0">
          {STEPS.map((s, i) => (
            <li key={i} className="grid grid-cols-[26px_minmax(0,1fr)] items-start gap-2.5">
              <span aria-hidden className="flex size-[26px] items-center justify-center rounded-full bg-surface-sunken text-[12.5px] font-bold text-brand">
                {i + 1}
              </span>
              <div>
                <div className="flex min-h-[26px] flex-wrap items-center gap-x-2 gap-y-1 text-sm font-semibold">
                  {s.title}
                  <RowResultBadge result={s.result} />
                </div>
                <p className="m-0 mt-px text-[13px] leading-snug text-ink-muted">{s.text}</p>
              </div>
            </li>
          ))}
        </ol>
        <p className="m-0 mt-3 border-t border-line pt-3 text-[12.5px] leading-normal text-ink-muted">
          Run in code, never AI, for imports, Add one company by hand and Discover. A similar name is only flagged; email problems show as flags.
        </p>
      </div>
    </BentoCard>
  );
}
