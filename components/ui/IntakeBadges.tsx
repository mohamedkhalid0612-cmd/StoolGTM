import { Ban, CircleCheck, CircleHelp, CircleX, Copy, Globe, Mail, MailQuestion, MailWarning, Pause, ShieldOff, UserRound, TriangleAlert, type LucideIcon } from "lucide-react";
import type { RowFlag } from "@/lib/contracts/company";
import type { EmailStatus, HoldReason, ImportRowResult } from "@/lib/contracts/status";
import type { BadgeTone } from "./Badge";
import { Chip } from "./Chip";

interface Info {
  label: string;
  description: string;
  tone: BadgeTone;
  icon: LucideIcon;
}

/** Result of one import row. Icon + text + explanation, never colour alone (NFR-A11Y-3). */
export const ROW_RESULT_INFO = {
  ACCEPTED: { label: "Accepted", description: "Passed every check. The company was added and research can start.", tone: "success", icon: CircleCheck },
  REJECTED_INVALID: { label: "Rejected", description: "A required value is missing or wrong. This row was not imported; the other rows were.", tone: "danger", icon: CircleX },
  DUPLICATE: { label: "Duplicate", description: "This company is already in your list. Nothing new was created; it is linked to the original.", tone: "neutral", icon: Copy },
  SUPPRESSED: { label: "Suppressed", description: "On your do-not-contact list. Added for the record, but never researched.", tone: "danger", icon: ShieldOff },
  BLOCKED_EXISTING_CLIENT: { label: "Existing client", description: "On your existing-client list. Added for the record, but never researched.", tone: "danger", icon: Ban },
  ON_HOLD: { label: "On hold", description: "Added, but waiting for a person to check it. Nothing runs until a reviewer or admin releases it.", tone: "warning", icon: Pause },
} as const satisfies Record<ImportRowResult, Info>;

/** Extra facts about a row that did not change its result. */
export const ROW_FLAG_INFO = {
  POSSIBLE_DUPLICATE: { label: "Possible duplicate", description: "Another company has a very similar name but a different domain. Nothing was merged; please check.", tone: "warning", icon: Copy },
  DOMAIN_MISMATCH: { label: "Email domain differs", description: "The contact's email is on a different domain from the company's website. Check it is the right person.", tone: "warning", icon: Globe },
  EMAIL_INVALID_SYNTAX: { label: "Email not saved", description: "The email address is not written in a valid format, so it was not saved. The company was still imported.", tone: "warning", icon: MailWarning },
  EMAIL_FREEMAIL: { label: "Free-mail address", description: "The contact uses a personal mailbox (such as gmail.com). The company is on hold because it may be personal data.", tone: "warning", icon: Mail },
  SOLE_TRADER_NOTE: { label: "Sole trader", description: "The notes say this may be a sole trader, which can be personal data. The company is on hold for a check.", tone: "warning", icon: UserRound },
} as const satisfies Record<RowFlag, Info>;

/** FR-REC-2: an email is never "verified". The best status is "not checked". */
export const EMAIL_STATUS_INFO = {
  UNCHECKED: { label: "Not checked", description: "Supplied by you and written in a valid format. We have not checked that the mailbox exists.", tone: "neutral", icon: MailQuestion },
  INVALID_SYNTAX: { label: "Invalid format", description: "This address is not written in a valid format.", tone: "danger", icon: MailWarning },
  FREEMAIL: { label: "Free-mail address", description: "A personal mailbox such as gmail.com. Treated as possible personal data.", tone: "warning", icon: Mail },
  DOMAIN_MISMATCH: { label: "Different domain", description: "The email is on a different domain from the company's website. We have not checked it.", tone: "warning", icon: Globe },
} as const satisfies Record<EmailStatus, Info>;

export const HOLD_REASON_INFO = {
  PERSONAL_DATA_RISK: { label: "Personal data risk", description: "A free-mail contact or a sole-trader note means this may be personal data. A reviewer or admin decides.", tone: "warning", icon: TriangleAlert },
  REGION_RULES_UNKNOWN: { label: "Region rules unknown", description: "We do not yet know the contact rules for this country. A reviewer or admin decides.", tone: "warning", icon: CircleHelp },
  MANUAL: { label: "Held by a person", description: "A person put this company on hold. A reviewer or admin can release it.", tone: "warning", icon: Pause },
} as const satisfies Record<HoldReason, Info>;

function fromInfo(info: Info, className?: string) {
  return <Chip tone={info.tone} icon={info.icon} label={info.label} description={info.description} className={className} />;
}

export function RowResultBadge({ result }: { result: ImportRowResult }) {
  return fromInfo(ROW_RESULT_INFO[result]);
}
export function RowFlagBadge({ flag }: { flag: RowFlag }) {
  return fromInfo(ROW_FLAG_INFO[flag]);
}
export function EmailStatusBadge({ status }: { status: EmailStatus }) {
  return fromInfo(EMAIL_STATUS_INFO[status]);
}
export function HoldReasonBadge({ reason }: { reason: HoldReason }) {
  return fromInfo(HOLD_REASON_INFO[reason]);
}
