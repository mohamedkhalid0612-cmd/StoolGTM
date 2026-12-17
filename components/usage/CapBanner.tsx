"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Banner } from "@/components/companies/Banner";
import type { CancellationView, UsageView } from "@/lib/contracts/governance";
import { governanceApi } from "@/lib/ui/api-governance";
import { bannerFor, GOVERNANCE_CHANGED_EVENT, type BannerModel } from "@/lib/ui/governance";

/**
 * The small banner at the top of every page of the app (FR-CAP-2, FR-CAP-5): at 80% "You have used N% of your ... limit", at 100% the sentence the server gives for CAP_REACHED, and for a
 * cancelled organization the read-only sentence with the date. Nothing is drawn for a quiet organization. It is a status line, not a popup: it never takes the keyboard. Numbers only.
 * `BannerStrip` is the pure part (tested with markup alone); `CapBanner` reads the two views, again after every page change and after a cancellation or an undo. A failed read draws nothing.
 */
export function BannerStrip({ model }: { model: BannerModel | null }) {
  if (!model) return null;
  return (
    <Banner
      tone={model.tone === "danger" ? "danger" : "warn"}
      title={model.title}
      className="mb-4"
      data-banner={model.kind}
      action={
        <Link href={model.href} className="inline-flex min-h-11 items-center text-sm font-semibold underline underline-offset-[3px]">
          {model.linkLabel}
        </Link>
      }
    >
      {model.lines.map((line) => (
        <span key={line} className="block">
          {line}
        </span>
      ))}
    </Banner>
  );
}

export function CapBanner() {
  const pathname = usePathname();
  const [views, setViews] = useState<{ usage: UsageView | null; cancellation: CancellationView | null }>({ usage: null, cancellation: null });
  const [tick, setTick] = useState(0);

  useEffect(() => {
    const again = () => setTick((n) => n + 1);
    window.addEventListener(GOVERNANCE_CHANGED_EVENT, again);
    return () => window.removeEventListener(GOVERNANCE_CHANGED_EVENT, again);
  }, []);

  useEffect(() => {
    let stale = false;
    void Promise.all([governanceApi.usage().catch(() => null), governanceApi.cancellation().catch(() => null)]).then(([usage, cancellation]) => {
      if (!stale) setViews({ usage, cancellation });
    });
    return () => {
      stale = true;
    };
  }, [pathname, tick]);

  return <BannerStrip model={bannerFor(views.usage, views.cancellation)} />;
}
