"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Ban, CircleCheck, KeyRound, Laptop, RefreshCw, X } from "lucide-react";
import { LINKEDIN_PAIRING_TTL_MINUTES, type DeviceView } from "@/lib/contracts/linkedin";
import { linkedinApi } from "@/lib/ui/api-linkedin";
import { longDay } from "@/lib/ui/date-range";
import {
  DEVICES_FOR_ADMINS_NOTE,
  deviceSeenWords,
  hidePairing,
  LINKEDIN_ACCOUNT_COMMAND,
  noPairing,
  PAIRING_LABEL_NOTE,
  PAIRING_NEEDS_HTTPS_NOTE,
  PAIRING_OPEN_STEP,
  PAIRING_README_NOTE,
  PAIRING_REHEARSE_STEP,
  PAIRING_RUN_NEXT_STEP,
  PAIRING_RUN_STEP,
  PAIRING_THIS_COMPUTER_NOTE,
  pairCommand,
  pairingAddress,
  pairingExpiryWords,
  REHEARSE_COMMAND,
  RUN_COMMAND,
  showPairing,
  type PairingView,
} from "@/lib/ui/linkedin";
import { COMPANION_DOWNLOAD, desktopCompanionLink } from "@/lib/ui/desktop-companion";
import { timeAgo } from "@/lib/ui/shell-notifications";
import { Banner } from "@/components/companies/Banner";
import { Btn } from "@/components/companies/Btn";
import { BentoCard } from "@/components/ui/bento/BentoCard";
import { BentoSkeleton } from "@/components/ui/BentoSkeleton";
import { Chip } from "@/components/ui/Chip";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { BODY, NOTE } from "./parts";
import { CompanionCommand } from "./CompanionCommand";

/**
 * The one-time pairing code, shown once. It is in the answer that created it and in this panel only: hiding the panel drops it, the list of computers never has it, and it is
 * never put in an address or kept in the browser. The person copies the command to their own computer within the time shown. `now` is the browser's clock. `origin` is the address the
 * person has open (`window.location.origin`, read on the client when the code was created): the companion has no default address, so the command carries it, and a plain http address on
 * this computer (a test) also gets the flag the companion needs for it.
 */
export function PairingPanel({
  code,
  expiresAt,
  now,
  origin,
  onHide,
  headingRef,
  desktop = false,
}: {
  code: string;
  expiresAt: string;
  now: Date;
  origin: string | null;
  onHide: () => void;
  headingRef?: React.Ref<HTMLHeadingElement>;
  desktop?: boolean;
}) {
  const address = pairingAddress(origin);
  const localFlag = address?.thisComputerOnly ? " --insecure-localhost" : "";
  const CMD = "mt-1 block overflow-x-auto rounded-control bg-surface px-3 py-2 font-mono text-[13px] whitespace-pre text-ink select-all";
  return (
    <section aria-labelledby="pairing-heading" className="flex flex-col gap-3 rounded-2xl bg-info-soft p-4 text-ink">
      <div className="flex items-start justify-between gap-3">
        <h3 id="pairing-heading" ref={headingRef} tabIndex={-1} className="m-0 text-[15px] font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus">
          Your pairing code
        </h3>
        <Btn variant="ghost" size="sm" onClick={onHide} aria-label="Hide the pairing code">
          <X aria-hidden className="size-4" />
          Hide
        </Btn>
      </div>
      <p className="m-0 font-mono text-[1.75rem] leading-none font-semibold tracking-[0.18em] text-ink select-all" aria-label={`Pairing code: ${code.split("").join(" ")}`}>
        {code}
      </p>
      <p role="status" className={BODY}>
        {pairingExpiryWords(expiresAt, now)} We will not show this code again.
      </p>
      {desktop ? (
        <>
          <p className={BODY}>Open the desktop companion and sign in to LinkedIn in the window it opens.</p>
          <div className="flex flex-wrap gap-2">
            {address && now.getTime() < Date.parse(expiresAt) ? (
              <Btn variant="pri" onClick={() => { window.location.href = desktopCompanionLink("pair", address.api, { code }); }}>Open companion</Btn>
            ) : <p className={BODY}>Use a fresh code from the Connections page.</p>}
            <Btn variant="ghost" onClick={() => { window.location.href = COMPANION_DOWNLOAD; }}>Download for Windows</Btn>
          </div>
          <p className={NOTE}>If the companion asks for a code, enter the one above.</p>
        </>
      ) : <>
      <ol className="m-0 flex list-decimal flex-col gap-2.5 pl-5 text-sm leading-[1.55]">
        <li>{PAIRING_OPEN_STEP}</li>
        <li>
          {PAIRING_RUN_STEP}
          <div className="mt-1"><CompanionCommand key={code} command={pairCommand(code, origin)} copyLabel="Copy pairing command" /></div>
          <span className="mt-1 block text-[13px] leading-snug text-ink-muted">{PAIRING_LABEL_NOTE}</span>
          {address === null ? (
            <span role="note" className="mt-1 block text-[13px] leading-snug font-medium text-ink">
              {PAIRING_NEEDS_HTTPS_NOTE}
            </span>
          ) : null}
          {address?.thisComputerOnly ? (
            <span role="note" className="mt-1 block text-[13px] leading-snug font-medium text-ink">
              {PAIRING_THIS_COMPUTER_NOTE}
            </span>
          ) : null}
        </li>
        <li>
          Open the dedicated Chrome window, sign in to LinkedIn yourself, and close that window.
          <code className={CMD}>{LINKEDIN_ACCOUNT_COMMAND}</code>
        </li>
        <li>
          {PAIRING_REHEARSE_STEP}
          <code className={CMD}>{REHEARSE_COMMAND}{localFlag}</code>
        </li>
        <li>
          {PAIRING_RUN_NEXT_STEP}
          <code className={CMD}>{RUN_COMMAND}{localFlag}</code>
        </li>
      </ol>
      <p className={NOTE}>
        The companion is then listed below; come back here if you want to remove it later. {PAIRING_README_NOTE}
      </p>
      </>}
    </section>
  );
}

/** One computer: its label, when it was paired and last seen, whether it is active, and Remove device for an active one. */
export function DeviceRow({ device, now, onRemove }: { device: DeviceView; now: Date; onRemove: (d: DeviceView) => void }) {
  const removed = device.revoked_at !== null;
  const seen = deviceSeenWords(device.last_seen_at === null ? null : timeAgo(device.last_seen_at, now));
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-line py-3 first:border-t-0 first:pt-0">
      <Laptop aria-hidden className="size-5 shrink-0 text-ink-muted" strokeWidth={1.8} />
      <div className="flex min-w-0 flex-1 basis-48 flex-col gap-0.5">
        <span className="text-sm font-semibold text-ink [overflow-wrap:anywhere]">{device.label}</span>
        <span className="text-[13px] leading-snug text-ink-muted">
          {removed ? `Removed ${timeAgo(device.revoked_at as string, now).toLowerCase()}` : seen} · Paired {longDay(device.created_at.slice(0, 10))}
        </span>
      </div>
      {removed ? (
        <Chip tone="neutral" icon={Ban} label="Removed" description="This computer was removed. It can no longer use the companion. Pair it again with a new code if you want it back." />
      ) : (
        <Chip tone="success" icon={CircleCheck} label="Active" description="This computer is paired and can fetch tasks." />
      )}
      {removed ? null : (
        <Btn variant="ghost" size="sm" onClick={() => onRemove(device)} aria-label={`Remove device ${device.label}`}>
          Remove device
        </Btn>
      )}
    </li>
  );
}

/** The list of computers, newest first. */
export function DeviceList({ devices, now, onRemove, desktop = false }: { devices: readonly DeviceView[]; now: Date; onRemove: (d: DeviceView) => void; desktop?: boolean }) {
  if (devices.length === 0) {
    return <p className={BODY}>No computer is paired yet.{desktop ? " Connect LinkedIn from the computer you’ll use for outreach." : " Create a pairing code and run the command on the computer that will send the messages."}</p>;
  }
  return (
    <ul aria-label="Paired computers" className="m-0 flex list-none flex-col p-0">
      {devices.map((d) => (
        <DeviceRow key={d.id} device={d} now={now} onRemove={onRemove} />
      ))}
    </ul>
  );
}

/**
 * The computers the companion is paired with (Admin): the list, Remove device with a confirmation, and Create pairing code. Another role sees one sentence and how many computers
 * are paired. The device list is Admin-only on the server too (403 otherwise).
 */
export function DevicesCard({ isAdmin, deviceCount, desktop = false, onRefresh }: { isAdmin: boolean; deviceCount: number; desktop?: boolean; onRefresh?: () => void }) {
  const [devices, setDevices] = useState<DeviceView[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pairing, setPairing] = useState<PairingView>(noPairing);
  const [pairOrigin, setPairOrigin] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [pairingError, setPairingError] = useState<string | null>(null);
  const [removing, setRemoving] = useState<DeviceView | null>(null);
  const [removeBusy, setRemoveBusy] = useState(false);
  const [removeError, setRemoveError] = useState<string | null>(null);
  const [now, setNow] = useState(() => new Date());
  const headingRef = useRef<HTMLHeadingElement>(null);
  const createRef = useRef<HTMLButtonElement>(null);

  const load = useCallback(async () => {
    try {
      const list = await linkedinApi.listDevices();
      setDevices(list.devices);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong.");
    }
  }, []);

  useEffect(() => {
    if (!isAdmin) return;
    // Fetch on mount; state is set after the await.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [isAdmin, load]);

  useEffect(() => {
    if (!desktop || !isAdmin) return;
    function refresh() {
      void load();
      onRefresh?.();
    }
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [desktop, isAdmin, load, onRefresh]);

  // While a code is shown, the words about its time left keep true.
  useEffect(() => {
    if (!pairing.shown) return;
    const t = setInterval(() => setNow(new Date()), 15_000);
    return () => clearInterval(t);
  }, [pairing.shown]);

  // Focus goes to the code's heading when it appears, so a keyboard or screen-reader user lands on it.
  useEffect(() => {
    if (pairing.shown) headingRef.current?.focus();
  }, [pairing.shown]);

  async function create() {
    if (creating) return;
    setCreating(true);
    setPairingError(null);
    try {
      const created = await linkedinApi.createPairing();
      setNow(new Date());
      setPairOrigin(window.location.origin); // the address this page is open on, read now in the browser; the command carries it
      setPairing(showPairing(created));
    } catch (e) {
      setPairingError(e instanceof Error && e.message ? e.message : "The pairing code could not be created.");
    } finally {
      setCreating(false);
    }
  }

  async function confirmRemove() {
    if (!removing || removeBusy) return;
    setRemoveBusy(true);
    setRemoveError(null);
    try {
      await linkedinApi.removeDevice(removing.id);
      setRemoving(null);
      await load();
    } catch (e) {
      setRemoving(null);
      setRemoveError(e instanceof Error && e.message ? e.message : "The computer could not be removed. Nothing was changed.");
    } finally {
      setRemoveBusy(false);
    }
  }

  if (!isAdmin) {
    return (
      <BentoCard title="Computers" description="The computers the companion runs on.">
        <p className={BODY}>
          {deviceCount === 0 ? "No computer is paired yet." : `${deviceCount} ${deviceCount === 1 ? "computer is" : "computers are"} paired.`} {DEVICES_FOR_ADMINS_NOTE}
        </p>
      </BentoCard>
    );
  }

  return (
    <BentoCard
      title="Computers"
      description="The companion runs on your own computer and fetches its tasks from here."
      busy={!devices && !error}
      actions={
        <Btn variant="pri" size="sm" onClick={() => void create()} loading={creating} ref={createRef}>
          <KeyRound aria-hidden className="size-4" />
          {desktop ? (deviceCount === 0 ? "Connect LinkedIn" : "Add computer") : "Create pairing code"}
        </Btn>
      }
    >
      {pairingError ? <Banner tone="danger">{pairingError}</Banner> : null}
      {pairing.shown ? (
        <PairingPanel
          desktop={desktop}
          code={pairing.shown.code}
          expiresAt={pairing.shown.expires_at}
          now={now}
          origin={pairOrigin}
          headingRef={headingRef}
          onHide={() => {
            setPairing(hidePairing());
            setPairOrigin(null);
            createRef.current?.focus();
          }}
        />
      ) : (
        desktop ? null : <p className={NOTE}>A pairing code works once and for {LINKEDIN_PAIRING_TTL_MINUTES} minutes. It is shown only when you create it.</p>
      )}
      {removeError ? <Banner tone="danger">{removeError}</Banner> : null}
      {error ? (
        <Banner tone="danger" action={<Btn size="sm" onClick={() => void load()}>Try again</Btn>}>
          {error}
        </Banner>
      ) : devices ? (
        <>
          <DeviceList devices={devices} now={now} onRemove={setRemoving} desktop={desktop} />
          <div>
            <Btn size="sm" variant="ghost" onClick={() => { void load(); onRefresh?.(); }}>
              <RefreshCw aria-hidden className="size-4" />
              Refresh devices
            </Btn>
          </div>
        </>
      ) : (
        <BentoSkeleton variant="card" label="Loading the computers…" chartHeight={60} />
      )}
      <ConfirmDialog open={removing !== null} title="Remove this computer?" confirmLabel="Remove device" busy={removeBusy} onConfirm={() => void confirmRemove()} onCancel={() => setRemoving(null)}>
        <p className="m-0">
          {removing ? `${removing.label} stops working at once and can no longer fetch tasks.` : ""} Tasks that are queued stay queued. You can pair a computer again with a new code.
        </p>
      </ConfirmDialog>
    </BentoCard>
  );
}
