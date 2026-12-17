"use client";

import { useState } from "react";
import { AUTOPILOT_DEFAULTS, type AutopilotSettingsView, type AutopilotStatus } from "@/lib/contracts/autopilot";
import { AUTOPILOT_SENDS_NOTHING_NOTE, howItWorksLines } from "@/lib/ui/autopilot";
import { can } from "@/lib/ui/permissions";
import { Banner } from "@/components/companies/Banner";
import { useSession } from "@/components/shell/SessionProvider";
import { BentoCell, BentoGrid } from "@/components/ui/bento/BentoGrid";
import { BentoCard } from "@/components/ui/bento/BentoCard";
import { BentoSkeleton } from "@/components/ui/BentoSkeleton";
import { FadeIn, PageHeader } from "@/components/ui/Card";
import { ErrorBox } from "@/components/ui/ErrorBox";
import { HeldCard } from "./HeldCard";
import { SettingsCard } from "./SettingsCard";
import { NumbersCard, StatusCard } from "./StatusCards";
import { useAutopilotSettings, useAutopilotStatus } from "./useAutopilot";

/**
 * What Autopilot does and never does. The follow-up words follow the Read replies SETTING (not a build flag): on, "one follow-up after N days without a reply"; off, the note that it asks for
 * follow-ups on its own only while Read replies is on. A screen that does not know the setting shows the "off" words.
 */
export function HowItWorksCard({ readReplies = false, followUpAfterDays = AUTOPILOT_DEFAULTS.follow_up_after_days }: { readReplies?: boolean; followUpAfterDays?: number }) {
  return (
    <BentoCard title="How it works" description="What Autopilot does, and what it never does." tone="sunken" bodyClassName="gap-3">
      <ul className="m-0 flex list-disc flex-col gap-2 pl-5 text-sm leading-[1.55] text-ink">
        {howItWorksLines(readReplies, followUpAfterDays).map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
    </BentoCard>
  );
}

/**
 * What the page shows once the settings and the status are read: the state and its controls, today's numbers, the settings, what Autopilot does, and the held list. Pure of requests
 * except for the cards that read or write their own data, so the layout is tested with the markup alone. `isAdmin` decides who may change anything and `canSeeHeld` who sees the list of
 * held messages (it names companies); the server checks both again.
 */
export function AutopilotBody({
  settings,
  status,
  isAdmin,
  canSeeHeld,
  now,
  onSettings,
}: {
  settings: AutopilotSettingsView;
  status: AutopilotStatus;
  isAdmin: boolean;
  canSeeHeld: boolean;
  now: Date;
  onSettings: (next: AutopilotSettingsView) => void | Promise<void>;
}) {
  return (
    <BentoGrid>
      <BentoCell span={{ md: 6, xl: 7 }}>
        <StatusCard status={status} settings={settings} canEdit={isAdmin} canSeeHeld={canSeeHeld} now={now} onChanged={onSettings} />
      </BentoCell>
      <BentoCell span={{ md: 6, xl: 5 }}>
        <NumbersCard status={status} settings={settings} />
      </BentoCell>
      <BentoCell span={{ md: 6, xl: 7 }}>
        <SettingsCard settings={settings} canEdit={isAdmin} onSaved={onSettings} />
      </BentoCell>
      <BentoCell span={{ md: 6, xl: 5 }}>
        <HowItWorksCard readReplies={settings.read_replies === true} followUpAfterDays={settings.follow_up_after_days} />
      </BentoCell>
      <BentoCell>
        <HeldCard canSeeHeld={canSeeHeld} now={now} />
      </BentoCell>
    </BentoGrid>
  );
}

/**
 * The Autopilot page (CR-018 phase F1). Autopilot is an organization-level mode, off by default, in which the system runs the loop and releases a message to the LinkedIn companion when a
 * code-enforced gate passes. Everyone reads the state and today's numbers; an Admin switches it on (after typing a confirmation), pauses and resumes it and changes the numbers; a Reviewer
 * or Admin sees the messages the gate held; a Researcher sees one note instead of that list.
 */
export function AutopilotPage() {
  const { me } = useSession();
  const isAdmin = can(me?.roles, "admin");
  const canSeeHeld = can(me?.roles, "review");
  const settings = useAutopilotSettings();
  const status = useAutopilotStatus();
  const [now] = useState(() => new Date());
  const error = settings.error ?? status.error;
  const retry = () => {
    void settings.reload();
    void status.reload();
  };
  // What a save or a pause changed is read again, so the state and the numbers on screen are what the server holds.
  const onSettings = async (next: AutopilotSettingsView) => {
    settings.replace(next);
    await status.reload();
  };
  return (
    <FadeIn>
      <PageHeader title="Autopilot" description="When it is on, the system runs the steps from finding a company to releasing a message, inside the numbers you set. It is off until an Admin switches it on." />
      <div className="flex flex-col gap-4">
        <Banner tone="info">{AUTOPILOT_SENDS_NOTHING_NOTE}</Banner>
        {error && (!settings.settings || !status.status) ? (
          <ErrorBox className="mx-auto" title="Could not load Autopilot" message={error} onRetry={retry} />
        ) : settings.settings && status.status ? (
          <AutopilotBody settings={settings.settings} status={status.status} isAdmin={isAdmin} canSeeHeld={canSeeHeld} now={now} onSettings={onSettings} />
        ) : (
          <BentoSkeleton label="Loading Autopilot…" />
        )}
      </div>
    </FadeIn>
  );
}
