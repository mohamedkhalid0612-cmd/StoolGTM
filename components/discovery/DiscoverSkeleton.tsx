import { BentoCell, BentoGrid } from "@/components/ui/bento/BentoGrid";
import { cx } from "@/lib/ui/cx";

/**
 * Grey placeholders in the shape of the cards that follow (Find companies board, "Loading"): an 8 + 4 pair and a full-width card from 1,280 px, one
 * card under another on phones. One `role="status"` wrapper says "Loading"; the blocks are decoration and pulse gently (the pulse stops under reduced motion).
 */
function Block({ className }: { className?: string }) {
  return (
    <div
      aria-hidden
      className={cx(
        "animate-pulse rounded-[10px] bg-[linear-gradient(90deg,var(--p-surface-sunken),color-mix(in_srgb,var(--p-surface-sunken)_50%,var(--p-surface)),var(--p-surface-sunken))]",
        className,
      )}
    />
  );
}

function Card({ chart }: { chart: string }) {
  return (
    <div aria-hidden className="flex min-w-0 flex-1 flex-col gap-3.5 rounded-card bg-surface p-5 shadow-card sm:p-6">
      <Block className="h-[18px] w-[40%]" />
      <Block className="h-11 w-[28%]" />
      <Block className={chart} />
    </div>
  );
}

export function DiscoverSkeleton() {
  return (
    <div role="status" aria-label="Loading" className="flex flex-col gap-4">
      <BentoGrid>
        <BentoCell span={{ xl: 8 }}>
          <Card chart="h-[170px]" />
        </BentoCell>
        <BentoCell span={{ xl: 4 }}>
          <Card chart="h-[170px]" />
        </BentoCell>
      </BentoGrid>
      <BentoGrid>
        <BentoCell>
          <Card chart="h-[220px]" />
        </BentoCell>
      </BentoGrid>
      <span className="sr-only">Loading</span>
    </div>
  );
}
