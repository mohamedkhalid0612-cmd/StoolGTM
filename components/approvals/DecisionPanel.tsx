"use client";

import { useId } from "react";
import { Check, ClipboardCopy, Download, MessageSquare, Pencil, Undo2, X } from "lucide-react";
import type { DraftView } from "@/lib/contracts/draft";
import { actionGate, approveGate, COPY_LABEL, decisionSet, type DraftAction, type Gate } from "@/lib/ui/approvals";
import { Btn } from "@/components/companies/Btn";
import { OpenOnLinkedIn } from "@/components/outreach/OpenOnLinkedIn";
import { ConsentBox } from "./ConsentBox";

export type Busy = null | "approve" | "reject" | "revoke" | "copy-email" | "copy-linkedin" | "export";

/** The key hint on a button (PRD §6.6: shortcuts come with on-screen hints). Hidden from screen readers: `aria-keyshortcuts` on the button says it there. */
function Kbd({ children, onBrand = false }: { children: string; onBrand?: boolean }) {
  return (
    <kbd aria-hidden className={`rounded-md px-[6px] py-[1px] font-sans text-[11.5px] font-semibold ${onBrand ? "bg-on-brand/20" : "bg-ink/10"}`}>
      {children}
    </kbd>
  );
}

/**
 * The decision buttons (PRD §6.5 "Approval view", bottom row): Reject, Edit, Approve while the draft is ready; Revoke, Copy email, Copy for LinkedIn and
 * Export CSV once it is approved; the three copy buttons again after it was exported. There is no bulk button and no Send button anywhere (FR-APR-4,
 * AC29): the product never sends.
 *
 * A button that is off keeps `aria-disabled` and stays reachable by keyboard, and the plain reason it is off is in the page next to it and tied to the
 * button with `aria-describedby`. The server's `can` decides; the Germany consent box is the one extra condition on Approve (F5, AC28).
 * Presentational: the page owns the state and the requests.
 */
export function DecisionPanel({
  view,
  roles,
  newestVersion,
  consent,
  onConsent,
  busy,
  onApprove,
  onReject,
  onEdit,
  onRevoke,
  onCopy,
  onExport,
}: {
  view: DraftView;
  roles: readonly string[];
  newestVersion: number | null;
  consent: boolean;
  onConsent: (checked: boolean) => void;
  busy: Busy;
  onApprove: () => void;
  onReject: () => void;
  onEdit: () => void;
  onRevoke: () => void;
  onCopy: (format: "email" | "linkedin") => void;
  onExport: () => void;
}) {
  const uid = useId();
  const set = decisionSet(view.state);
  const working = busy !== null;
  const gates: Partial<Record<DraftAction, Gate>> = {};
  if (set === "decide") {
    gates.approve = approveGate(view, roles, consent, newestVersion);
    gates.reject = actionGate("reject", view, roles, newestVersion);
    gates.edit = actionGate("edit", view, roles, newestVersion);
  } else if (set === "after" || set === "copy") {
    if (set === "after") gates.revoke = actionGate("revoke", view, roles, newestVersion);
    gates.copy = actionGate("copy", view, roles, newestVersion);
    gates.export = actionGate("export", view, roles, newestVersion);
  }
  const reasonId = (a: DraftAction) => `${uid}-why-${a}`;
  // One line per distinct reason, so three buttons off for the same reason say it once; each button points at the line that explains it.
  const reasons = (Object.keys(gates) as DraftAction[]).flatMap((a) => (gates[a]?.reason ? [{ action: a, reason: gates[a]!.reason! }] : []));
  const shown = reasons.filter((r, i) => reasons.findIndex((x) => x.reason === r.reason) === i);
  const idFor = (action: DraftAction) => {
    const first = reasons.find((r) => r.reason === gates[action]?.reason);
    return first ? reasonId(first.action) : undefined;
  };
  /** `aria-disabled` while the server says no or something else is running; the click does nothing then. */
  const off = (a: DraftAction) => !gates[a]?.allowed || working;
  const props = (a: DraftAction, run: () => void) => ({
    "aria-disabled": off(a) || undefined,
    "aria-describedby": idFor(a),
    onClick: off(a) ? undefined : run,
  });

  const consentShown = view.consent_required && (set === "decide" || view.consent_confirmed);

  return (
    <div className="flex flex-col gap-3.5">
      {consentShown ? <ConsentBox checked={consent} onChange={onConsent} disabled={!view.can.approve || working} confirmed={view.consent_confirmed && set !== "decide"} /> : null}

      {set === "decide" ? (
        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
          <Btn variant="ghost" loading={busy === "reject"} aria-keyshortcuts="R" {...props("reject", onReject)}>
            <X aria-hidden className="size-4" />
            Reject…
            <Kbd>R</Kbd>
          </Btn>
          <Btn variant="sec" aria-keyshortcuts="E" {...props("edit", onEdit)}>
            <Pencil aria-hidden className="size-4" />
            Edit
            <Kbd>E</Kbd>
          </Btn>
          <Btn variant="pri" className="sm:ml-auto" loading={busy === "approve"} aria-keyshortcuts="A" {...props("approve", onApprove)}>
            <Check aria-hidden className="size-4" />
            Approve
            <Kbd onBrand>A</Kbd>
          </Btn>
        </div>
      ) : null}

      {set === "after" || set === "copy" ? (
        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
          {set === "after" ? (
            <Btn variant="ghost" loading={busy === "revoke"} {...props("revoke", onRevoke)}>
              <Undo2 aria-hidden className="size-4" />
              Revoke approval
            </Btn>
          ) : null}
          <Btn variant="pri" loading={busy === "copy-email"} {...props("copy", () => onCopy("email"))}>
            <ClipboardCopy aria-hidden className="size-4" />
            {COPY_LABEL.email}
          </Btn>
          <Btn variant="sec" loading={busy === "copy-linkedin"} {...props("copy", () => onCopy("linkedin"))}>
            <MessageSquare aria-hidden className="size-4" />
            {COPY_LABEL.linkedin}
          </Btn>
          {/* CR-015: a plain link to a LinkedIn company search, for any draft that can be copied. No request of ours, nothing stored. */}
          {view.can.copy ? <OpenOnLinkedIn companyName={view.company_name} /> : null}
          <Btn variant="sec" loading={busy === "export"} {...props("export", onExport)}>
            <Download aria-hidden className="size-4" />
            {COPY_LABEL.export}
          </Btn>
        </div>
      ) : null}

      {set === "after" ? (
        <p className="m-0 text-[13px] leading-snug text-ink-muted">
          Email copy: subject, message and the footer reminder. LinkedIn copy: the message only. Copying or exporting ends the option to revoke. Nothing is sent by this product.
        </p>
      ) : null}
      {set === "copy" ? <p className="m-0 text-[13px] leading-snug text-ink-muted">Copying again is allowed and is logged. Nothing is sent by this product.</p> : null}
      {(set === "after" || set === "copy") && view.can.copy ? (
        <p className="m-0 text-[13px] leading-snug text-ink-muted">Open on LinkedIn opens a search for this company in a new tab. This product sends nothing and does not record the click.</p>
      ) : null}

      {shown.length > 0 ? (
        <ul className="m-0 flex list-none flex-col gap-1 p-0">
          {shown.map((r) => (
            <li key={r.action} id={reasonId(r.action)} className="text-[13.5px] leading-snug text-ink-muted">
              {r.reason}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
