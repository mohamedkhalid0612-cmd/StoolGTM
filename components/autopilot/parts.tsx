"use client";

import { Bot, CircleCheck, OctagonAlert, Pause, PowerOff, type LucideIcon } from "lucide-react";
import type { AutopilotState } from "@/lib/contracts/autopilot";
import { AUTOPILOT_BADGE_DESCRIPTION, AUTOPILOT_BADGE_LABEL, type AutopilotStatusModel } from "@/lib/ui/autopilot";
import { Chip } from "@/components/ui/Chip";

/**
 * The small pieces the Autopilot screens share (CR-018 phase F1): the Autopilot page, the Home card and the draft screens use the same words and icons. Meaning is never colour alone:
 * every chip has an icon and words.
 */

export const STATE_ICON: Record<AutopilotState, LucideIcon> = { OFF: PowerOff, PAUSED: Pause, BLOCKED: OctagonAlert, RUNNING: CircleCheck };

/** Off, Paused, Blocked or Running, as a chip with its explanation. */
export function AutopilotStateChip({ model }: { model: Pick<AutopilotStatusModel, "key" | "label" | "tone" | "text"> }) {
  return <Chip tone={model.tone} icon={STATE_ICON[model.key]} label={model.label} description={model.text} />;
}

/** The small "Autopilot" badge on a draft that the system released (not a person). A person's approval shows nothing like it. */
export function AutopilotBadge({ className }: { className?: string }) {
  return <Chip tone="info" icon={Bot} label={AUTOPILOT_BADGE_LABEL} description={AUTOPILOT_BADGE_DESCRIPTION} className={className} />;
}
