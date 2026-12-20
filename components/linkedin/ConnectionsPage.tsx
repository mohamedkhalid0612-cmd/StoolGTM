"use client";

import { useState } from "react";
import { Banner } from "@/components/companies/Banner";
import { Btn } from "@/components/companies/Btn";
import { useSession } from "@/components/shell/SessionProvider";
import { BentoSkeleton } from "@/components/ui/BentoSkeleton";
import { FadeIn, PageHeader } from "@/components/ui/Card";
import { ErrorBox } from "@/components/ui/ErrorBox";
import { BentoCard } from "@/components/ui/bento/BentoCard";
import { linkedinApi } from "@/lib/ui/api-linkedin";
import { companionStatus, linkedinQueueHref, LINKEDIN_SETTINGS_HREF, pairingAddress } from "@/lib/ui/linkedin";
import { can } from "@/lib/ui/permissions";
import type { LinkedinSettingsView } from "@/lib/contracts/linkedin";
import { COMPANION_DOWNLOAD, desktopCompanionLink } from "@/lib/ui/desktop-companion";
import { DevicesCard } from "./DevicesCard";
import { BODY, CompanionStatusChip, NOTE } from "./parts";
import { useLinkedinSettings } from "./useLinkedinSettings";

export function LinkedinAccountCard({ settings, canManage, onChanged }: {
  settings: LinkedinSettingsView;
  canManage: boolean;
  onChanged: (next: LinkedinSettingsView) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [switchLink, setSwitchLink] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const active = settings.enabled && !settings.paused && !settings.kill_switch;

  async function prepareSwitch() {
    setBusy(true);
    setError(null);
    try {
      const address = pairingAddress(window.location.origin);
      if (!address) throw new Error("Open Connections over HTTPS to manage the desktop companion.");
      const { devices } = await linkedinApi.listDevices();
      const paired = devices.filter((device) => device.revoked_at === null).map((device) => device.id);
      if (paired.length === 0) throw new Error("Connect this computer before switching accounts.");
      if (active) onChanged(await linkedinApi.control("PAUSE"));
      setSwitchLink(desktopCompanionLink("account", address.api, { devices: paired }));
    } catch (err) {
      setError(err instanceof Error ? err.message : "The account switch could not be prepared.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <BentoCard
      title="LinkedIn"
      description="Connect once. Autopilot uses the account signed in to your desktop companion."
      actions={<CompanionStatusChip status={companionStatus(settings)} />}
    >
      {error ? <Banner tone="danger">{error}</Banner> : null}
      {!canManage ? <p className={BODY}>A workspace admin can connect a computer or switch accounts.</p> : (
        <>
          {settings.devices === 0 ? (
            <p className={BODY}>Install the companion on the computer you’ll use for LinkedIn outreach, then connect it to this workspace.</p>
          ) : switchLink && !active ? (
            <>
              <p role="status" className={BODY}>Outreach is stopped. Open the companion to switch accounts in its LinkedIn window.</p>
              <p className={NOTE}>Review the queue before resuming. Pending invitations belong to the account that sent them.</p>
              <div><Btn variant="pri" onClick={() => { window.location.href = switchLink; }}>Open account switch</Btn></div>
            </>
          ) : (
            <>
              <div><Btn variant="pri" loading={busy} onClick={() => void prepareSwitch()}>Switch LinkedIn account</Btn></div>
              {active ? <p className={NOTE}>Switching pauses outreach for this workspace while you sign in.</p> : null}
            </>
          )}
          <div className="flex flex-wrap gap-2">
            <Btn size="sm" variant="ghost" onClick={() => { window.location.href = COMPANION_DOWNLOAD; }}>Download for Windows</Btn>
            {settings.devices ? <Btn size="sm" variant="ghost" href={linkedinQueueHref("active")}>Review queue</Btn> : null}
            {settings.devices ? <Btn size="sm" variant="ghost" href={LINKEDIN_SETTINGS_HREF}>LinkedIn settings</Btn> : null}
          </div>
        </>
      )}
    </BentoCard>
  );
}

export function ConnectionsPage() {
  const { me } = useSession();
  const isAdmin = can(me?.roles, "admin");
  const { settings, error, reload, replace } = useLinkedinSettings();
  return (
    <FadeIn>
      <PageHeader title="Connections" description="Manage the accounts and computers connected to this workspace." />
      {settings ? (
        <div className="grid gap-4 xl:grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)]">
          <LinkedinAccountCard settings={settings} canManage={isAdmin} onChanged={replace} />
          <DevicesCard isAdmin={isAdmin} deviceCount={settings.devices} desktop onRefresh={reload} />
        </div>
      ) : error ? (
        <ErrorBox title="Could not load connections" message={error} onRetry={() => void reload()} />
      ) : (
        <BentoSkeleton label="Loading connections…" />
      )}
    </FadeIn>
  );
}
