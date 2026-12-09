"use client";

import { useEffect, useRef, useState } from "react";
import { CircleHelp, ExternalLink, Globe, Pencil, RefreshCw, User } from "lucide-react";
import type { IcpSection, IcpVersion } from "@/lib/contracts/icp";
import { badgeFor, groupByQuote, hasEarlier, SECTION_META, sectionItems, type DisplayItem } from "@/lib/ui/icp-sections";
import { cx } from "@/lib/ui/cx";
import { BentoCard } from "@/components/ui/bento/BentoCard";
import { PillButton } from "@/components/ui/Pill";
import { TipChip } from "./parts";
import { SectionEditor } from "./SectionEditor";

export function VerifiedBadge() {
  return <TipChip tone="ok" icon={Globe} label="Verified on your website" description="A quote on your website supports this, and code has checked that the quote is on the page." />;
}
export function FromYouBadge() {
  return <TipChip tone="info" icon={User} label="From you" description="You typed or supplied this. It has not been checked against your website." />;
}
export function EarlierBadge() {
  return <TipChip tone="warn" icon={CircleHelp} label="From an earlier version, not verified" description="An earlier version of the method saved this without a quote on your website. Read your website again to check it." />;
}
export function NotKnownBadge() {
  return <TipChip tone="neutral" icon={CircleHelp} label="Not known" description="Your website does not say this and you have not told us yet." />;
}

function ItemBadge({ item }: { item: DisplayItem }) {
  if (item.label === "EARLIER_VERSION") return <EarlierBadge />;
  return item.label === "VERIFIED_ON_SITE" ? <VerifiedBadge /> : <FromYouBadge />;
}

/** One section of the ICP: its badge, its values with their quotes, Edit and (for admins) Regenerate this section. */
export function IcpSectionCard({
  version,
  section,
  canEdit,
  question,
  regenerating,
  regenerateDisabled,
  restoreFocus,
  onFocusRestored,
  onRegenerate,
  onSaved,
}: {
  version: IcpVersion;
  section: IcpSection;
  canEdit: boolean;
  /** The targeted question for this section when it is missing. */
  question?: string;
  regenerating: boolean;
  regenerateDisabled: boolean;
  /** After a save or a read the cards remount (their key holds the version): put the keyboard back on this card's button, once the buttons are usable again. */
  restoreFocus?: "edit" | "regenerate" | null;
  onFocusRestored?: () => void;
  onRegenerate: (s: IcpSection) => void;
  onSaved: (v: IcpVersion) => void;
}) {
  const meta = SECTION_META[section];
  const items = sectionItems(version, section);
  const badge = badgeFor(items);
  const [editing, setEditing] = useState(false);
  const editBtn = useRef<HTMLButtonElement>(null);
  const regenBtn = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!restoreFocus || regenerating || regenerateDisabled) return;
    (restoreFocus === "edit" ? editBtn : regenBtn).current?.focus();
    onFocusRestored?.();
  }, [restoreFocus, regenerating, regenerateDisabled, onFocusRestored]);

  function close() {
    setEditing(false);
    requestAnimationFrame(() => editBtn.current?.focus());
  }

  return (
    <BentoCard
      title={meta.title}
      titleAs="h3"
      description={meta.help}
      className={cx(badge === "NOT_KNOWN" && "shadow-none outline-[1.5px] -outline-offset-[1.5px] outline-line-strong outline-dashed")}
      bodyClassName="gap-3"
      actions={
        canEdit && !editing ? (
          <div className="flex gap-1.5">
            <PillButton
              ref={editBtn}
              variant="sunken"
              icon={Pencil}
              className="w-11 px-0!"
              onClick={() => setEditing(true)}
              disabled={regenerating || regenerateDisabled}
              title="Edit"
            >
              <span className="sr-only">Edit {meta.title}</span>
            </PillButton>
            <PillButton
              ref={regenBtn}
              variant="sunken"
              icon={RefreshCw}
              className="w-11 px-0!"
              onClick={() => onRegenerate(section)}
              loading={regenerating}
              disabled={regenerateDisabled}
              title="Regenerate this section"
            >
              <span className="sr-only">Regenerate this section: {meta.title}</span>
            </PillButton>
          </div>
        ) : null
      }
    >
      <div className="flex flex-wrap gap-1.5">
        {badge === "VERIFIED" || badge === "MIXED" ? <VerifiedBadge /> : null}
        {badge === "FROM_YOU" || badge === "MIXED" ? <FromYouBadge /> : null}
        {hasEarlier(items) ? <EarlierBadge /> : null}
        {badge === "NOT_KNOWN" ? <NotKnownBadge /> : null}
      </div>

      {editing ? (
        <SectionEditor
          version={version}
          section={section}
          autoFocus
          submitLabel="Save as a new version"
          onCancel={close}
          onSaved={(v) => {
            setEditing(false);
            onSaved(v);
          }}
        />
      ) : items.length === 0 && section === "employees" && canEdit ? (
        // The website does not say how large the customers are: offer the input right here (owner request 2026-11-30).
        <SectionEditor
          version={version}
          section={section}
          label="Your website does not say how large your customer companies are. Choose the minimum and the maximum. It is required before you can go on to offers."
          submitLabel="Save company size"
          onSaved={onSaved}
        />
      ) : items.length === 0 ? (
        <p className="m-0 rounded-[14px] bg-warning-soft px-3.5 py-3 text-sm leading-normal text-warning">
          <b className="font-semibold">Not known.</b> <span className="text-ink-muted">{question ?? "Your website does not say this, so it is not used until you add it."}</span>
        </p>
      ) : (
        <ul className="m-0 flex list-none flex-col gap-2 p-0">
          {groupByQuote(items).map((g) => (
            <li key={g.items.map((i) => `${i.text}-${i.label}`).join("|")} className="flex flex-col gap-1.5 rounded-[14px] bg-surface-sunken px-3.5 py-3 has-[a]:pb-0.5">
              {g.items.length === 1 ? (
                <p className="m-0 flex flex-wrap items-center gap-x-2.5 gap-y-1.5 text-[15px] leading-[1.4] font-medium text-ink">
                  <span>{g.items[0].text}</span>
                  {badge === "MIXED" || g.items[0].label === "EARLIER_VERSION" ? <ItemBadge item={g.items[0]} /> : null}
                </p>
              ) : (
                <ul aria-label={`${meta.title} from one quote`} className="m-0 flex list-none flex-wrap gap-1.5 p-0">
                  {g.items.map((i) => (
                    <li key={`${i.text}-${i.label}`} className="inline-flex min-h-[34px] items-center gap-1.5 rounded-full bg-surface px-3 text-sm font-medium text-ink shadow-[inset_0_0_0_1px_var(--p-line)]">
                      {i.text}
                      {badge === "MIXED" || i.label === "EARLIER_VERSION" ? <ItemBadge item={i} /> : null}
                    </li>
                  ))}
                </ul>
              )}
              {g.snippet ? (
                <>
                  <blockquote className="m-0 text-[13px] leading-normal text-ink-muted">&ldquo;{g.snippet}&rdquo;</blockquote>
                  {g.source_url && /^https?:\/\//i.test(g.source_url) ? ( // a quote from the user's own text (source "user:...") has no page to open
                    <a href={g.source_url} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center gap-1 self-start text-[13px] font-semibold text-link underline underline-offset-[3px]">
                      View source
                      <ExternalLink aria-hidden className="size-3.5" />
                      <span className="sr-only"> (opens in a new tab)</span>
                    </a>
                  ) : null}
                </>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </BentoCard>
  );
}
