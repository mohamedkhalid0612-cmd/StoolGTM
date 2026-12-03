"use client";

import { useRef, useState } from "react";
import { CircleHelp, Globe, Pencil, RefreshCw, User } from "lucide-react";
import type { IcpSection, IcpVersion } from "@/lib/contracts/icp";
import { badgeFor, groupByQuote, hasEarlier, SECTION_META, sectionItems, type DisplayItem } from "@/lib/ui/icp-sections";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { cx } from "@/lib/ui/cx";
import { SectionEditor } from "./SectionEditor";

export function VerifiedBadge() {
  return <Badge tone="success" icon={Globe} label="Verified on your website" description="A quote on your website supports this, and code has checked that the quote is on the page." />;
}
export function FromYouBadge() {
  return <Badge tone="info" icon={User} label="From you" description="You typed or supplied this. It has not been checked against your website." />;
}
export function EarlierBadge() {
  return <Badge tone="warning" icon={CircleHelp} label="From an earlier version, not verified" description="An earlier version of the method saved this without a quote on your website. Read your website again to check it." />;
}
export function NotKnownBadge() {
  return <Badge tone="neutral" icon={CircleHelp} label="Not known" description="Your website does not say this and you have not told us yet." />;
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
  onRegenerate: (s: IcpSection) => void;
  onSaved: (v: IcpVersion) => void;
}) {
  const meta = SECTION_META[section];
  const items = sectionItems(version, section);
  const badge = badgeFor(items);
  const [editing, setEditing] = useState(false);
  const editBtn = useRef<HTMLButtonElement>(null);
  const headingId = `sec-${section}`;

  function close() {
    setEditing(false);
    requestAnimationFrame(() => editBtn.current?.focus());
  }

  return (
    <Card aria-labelledby={headingId} className={cx("space-y-3 shadow-none!", badge === "NOT_KNOWN" && "border-dashed border-muted!")}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 space-y-0.5">
          <h3 id={headingId} className="text-base font-semibold">
            {meta.title}
          </h3>
          <p className="text-[13px] leading-snug text-muted-aa">{meta.help}</p>
        </div>
        {canEdit && !editing ? (
          <div className="flex shrink-0 gap-1.5">
            <Button
              ref={editBtn}
              variant="secondary"
              className="size-11 px-0!"
              onClick={() => setEditing(true)}
              disabled={regenerating || regenerateDisabled}
              aria-label={`Edit ${meta.title}`}
              title="Edit"
            >
              <Pencil aria-hidden className="size-4" />
            </Button>
            <Button
              variant="secondary"
              className="size-11 px-0!"
              onClick={() => onRegenerate(section)}
              loading={regenerating}
              disabled={regenerateDisabled}
              aria-label={`Regenerate this section: ${meta.title}`}
              title="Regenerate this section"
            >
              {regenerating ? null : <RefreshCw aria-hidden className="size-4" />}
            </Button>
          </div>
        ) : null}
      </div>
      <div className="flex flex-wrap gap-2">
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
        <p className="rounded-xl bg-warning-soft p-3.5 text-sm leading-relaxed text-warning">
          Not known.{" "}
          <span className="text-muted-aa">{question ?? "Your website does not say this, so it is not used until you add it."}</span>
        </p>
      ) : (
        <ul className="space-y-2">
          {groupByQuote(items).map((g) => (
            <li key={g.items.map((i) => `${i.text}-${i.label}`).join("|")} className="space-y-1.5 rounded-xl bg-background px-3.5 py-3">
              {g.items.length === 1 ? (
                <p className="flex flex-wrap items-center gap-2 text-[15px] font-medium text-ink">
                  <span>{g.items[0].text}</span>
                  {badge === "MIXED" || g.items[0].label === "EARLIER_VERSION" ? <ItemBadge item={g.items[0]} /> : null}
                </p>
              ) : (
                <ul aria-label={`${meta.title} from one quote`} className="flex flex-wrap gap-1.5">
                  {g.items.map((i) => (
                    <li key={`${i.text}-${i.label}`} className="inline-flex items-center gap-1.5 rounded-full border border-line bg-card px-3 py-1 text-sm font-medium text-ink">
                      {i.text}
                      {badge === "MIXED" || i.label === "EARLIER_VERSION" ? <ItemBadge item={i} /> : null}
                    </li>
                  ))}
                </ul>
              )}
              {g.snippet ? (
                <blockquote className="text-[13px] leading-relaxed text-muted-aa">
                  &ldquo;{g.snippet}&rdquo;
                  {g.source_url && /^https?:\/\//i.test(g.source_url) ? ( // a quote from the user's own text (source "user:...") has no page to open
                    <>
                      {" "}
                      <a href={g.source_url} target="_blank" rel="noopener noreferrer" className="font-semibold">
                        View source<span className="sr-only"> (opens in a new tab)</span>
                      </a>
                    </>
                  ) : null}
                </blockquote>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
