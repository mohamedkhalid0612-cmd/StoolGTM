"use client";

import Link from "next/link";
import { ArrowRight } from "lucide-react";
import type { LinkedinSettingsView } from "@/lib/contracts/linkedin";
import { LINKEDIN_NOTE } from "@/lib/contracts/linkedin";
import { CONNECTIONS_HREF, linkedinQueueHref } from "@/lib/ui/linkedin";
import { can } from "@/lib/ui/permissions";
import { Banner } from "@/components/companies/Banner";
import { useSession } from "@/components/shell/SessionProvider";
import { BentoCell, BentoGrid } from "@/components/ui/bento/BentoGrid";
import { BentoSkeleton } from "@/components/ui/BentoSkeleton";
import { FadeIn, PageHeader } from "@/components/ui/Card";
import { ErrorBox } from "@/components/ui/ErrorBox";
import { DevicesCard } from "./DevicesCard";
import { ControlCard, UsageCard } from "./SettingsCards";
import { SettingsFormCard } from "./SettingsForm";
import { useLinkedinSettings } from "./useLinkedinSettings";

/**
 * What the settings page shows once the settings are read: the status and controls, today's numbers, the settings form and the computers. Pure of requests except for the cards
 * that read their own numbers, so the layout is tested with the markup alone. `isAdmin` decides who may change anything; the server checks the role again.
 */
export function SettingsBody({ settings, isAdmin, onSettings }: { settings: LinkedinSettingsView; isAdmin: boolean; onSettings: (next: LinkedinSettingsView) => void }) {
  return (
    <BentoGrid>
      <BentoCell span={{ md: 6, xl: 7 }}>
        <ControlCard settings={settings} canEdit={isAdmin} onChanged={onSettings} />
      </BentoCell>
      <BentoCell span={{ md: 6, xl: 5 }}>
        <UsageCard timezone={settings.timezone} refreshKey={settings.updated_at} />
      </BentoCell>
      <BentoCell span={{ md: 6, xl: 7 }}>
        <SettingsFormCard settings={settings} canEdit={isAdmin} onSaved={onSettings} />
      </BentoCell>
      <BentoCell span={{ md: 6, xl: 5 }}>
        <DevicesCard isAdmin={isAdmin} deviceCount={settings.devices} />
      </BentoCell>
    </BentoGrid>
  );
}

/**
 * The LinkedIn companion settings page (CR-016 phase E2). An Admin changes the switch, the limits, the sending window and the waiting days, pauses or resumes the companion, uses the
 * kill switch and pairs or removes computers. A Reviewer or Researcher reads the settings and today's numbers. The companion is a small program on a person's own computer: this page
 * only sets what it may do; the product's server never talks to LinkedIn.
 */
export function LinkedinSettingsPage() {
  const { me } = useSession();
  const isAdmin = can(me?.roles, "admin");
  const model = useLinkedinSettings();
  return (
    <FadeIn>
      <PageHeader
        title="LinkedIn companion"
        description="A small program on your own computer sends the LinkedIn messages and connection requests that a person approved and queued, one at a time and within the limits set here. It never logs in for you."
        action={
          <div className="flex flex-wrap items-center gap-x-4">
            <Link href={CONNECTIONS_HREF} className="inline-flex min-h-11 items-center text-sm font-semibold text-link underline underline-offset-[3px]">
              Connections
            </Link>
            <Link href={linkedinQueueHref()} className="inline-flex min-h-11 items-center gap-1.5 text-sm font-semibold text-link underline underline-offset-[3px]">
              Open the LinkedIn queue
              <ArrowRight aria-hidden className="size-4" />
            </Link>
          </div>
        }
      />
      <div className="flex flex-col gap-4">
        <Banner tone="info">{LINKEDIN_NOTE}</Banner>
        {model.error && !model.settings ? (
          <ErrorBox className="mx-auto" title="Could not load the settings" message={model.error} onRetry={() => void model.reload()} />
        ) : model.settings ? (
          <SettingsBody settings={model.settings} isAdmin={isAdmin} onSettings={model.replace} />
        ) : (
          <BentoSkeleton label="Loading the LinkedIn settings…" />
        )}
      </div>
    </FadeIn>
  );
}
