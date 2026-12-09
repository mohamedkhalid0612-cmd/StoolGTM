"use client";

import { useState } from "react";
import { CircleCheck, Mail, UserX } from "lucide-react";
import type { Member } from "@/lib/contracts/org";
import type { Role } from "@/lib/contracts/status";
import { api } from "@/lib/ui/api";
import { cx } from "@/lib/ui/cx";
import { Avatar } from "@/components/ui/Avatar";
import { Chip } from "@/components/ui/Chip";
import { Btn, CheckBox, FieldMessage } from "@/components/imports/parts";
import { ROLE_OPTIONS } from "./roles";

function MemberStatus({ status }: { status: Member["status"] }) {
  if (status === "active") return <Chip tone="success" icon={CircleCheck} label="Active" description="This person can sign in and use the organization." />;
  if (status === "invited") return <Chip tone="info" icon={Mail} label="Invited" description="Invitation created. Access starts when they join with this email." />;
  return <Chip tone="danger" icon={UserX} label="Removed" description="This person no longer has access to the organization." />;
}

/**
 * One member (Members choices A1, I1, P1): a letter circle, the email ("(you)" for the person signed in), the status chip, the
 * three role ticks, "Save roles" and "Remove". Invited people are in the same list and carry an Invited chip. The role words are
 * shown once, in the invite card. The server's refusal (for example "An organization must keep at least one admin.") shows under
 * the ticks, where the change was made.
 */
export function MemberCard({ member, isSelf, onChanged, onRemove }: { member: Member; isSelf: boolean; onChanged: (m: Member) => void; onRemove: (m: Member) => void }) {
  const [roles, setRoles] = useState<Role[]>(member.roles);
  const [error, setError] = useState<string | undefined>();
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const removed = member.status === "removed";
  const dirty = roles.length !== member.roles.length || roles.some((r) => !member.roles.includes(r));
  const base = `roles-${member.user_id}`;
  const errorId = `${base}-error`;

  function toggle(role: Role, on: boolean) {
    setRoles((r) => (on ? [...r, role] : r.filter((x) => x !== role)));
    setSaved(false);
    setError(undefined);
  }

  async function save() {
    if (roles.length === 0) {
      setError("Choose at least one role");
      return;
    }
    setBusy(true);
    setError(undefined);
    setSaved(false);
    try {
      onChanged(await api.updateRoles(member.user_id, { roles }));
      setSaved(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "We could not save the roles.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={cx("flex min-w-0 flex-1 flex-col gap-4 rounded-card bg-surface p-5 text-ink shadow-card sm:p-6", removed && "opacity-70")}>
      <div className="flex items-start gap-3">
        <Avatar email={member.email} size="sm" ring={false} />
        <div className="flex min-w-0 flex-1 flex-col items-start">
          <p className="m-0 mt-[9px] text-[15.5px] leading-[1.35] font-semibold [overflow-wrap:anywhere]">
            {member.email}
            {isSelf ? <span className="ml-1.5 text-[13px] font-normal text-ink-muted">(you)</span> : null}
          </p>
          <div className="flex min-h-11 items-center">
            <MemberStatus status={member.status} />
          </div>
        </div>
      </div>
      {removed ? null : (
        <>
          <fieldset aria-describedby={error ? errorId : undefined} className="m-0 flex min-w-0 flex-col gap-0.5 border-0 p-0">
            <legend className="mb-0.5 p-0 text-[13px] font-semibold [overflow-wrap:anywhere]">Roles for {member.email}</legend>
            <div className="flex flex-wrap gap-x-4 xl:gap-x-[22px]">
              {ROLE_OPTIONS.map((o) => (
                <CheckBox key={o.value} id={`${base}-${o.value}`} checked={roles.includes(o.value)} onChange={(on) => toggle(o.value, on)} invalid={!!error}>
                  {o.label}
                </CheckBox>
              ))}
            </div>
            <FieldMessage id={errorId} message={error} />
          </fieldset>
          <div className="mt-auto flex flex-wrap items-center gap-2">
            <Btn variant="secondary" onClick={() => void save()} disabled={!dirty} loading={busy}>
              Save roles<span className="sr-only"> for {member.email}</span>
            </Btn>
            <Btn variant="soft" onClick={() => onRemove(member)}>
              Remove<span className="sr-only"> {member.email}</span>
            </Btn>
            <span role="status" className="inline-flex items-center gap-1.5 text-[13.5px] font-semibold text-success">
              {saved ? (
                <>
                  <CircleCheck aria-hidden className="size-4" />
                  Roles saved.
                </>
              ) : null}
            </span>
          </div>
        </>
      )}
    </div>
  );
}
