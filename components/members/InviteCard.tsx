"use client";

import { useId, useState } from "react";
import { Roles, type Member } from "@/lib/contracts/org";
import type { Role } from "@/lib/contracts/status";
import { api, ApiClientError } from "@/lib/ui/api";
import { EMAIL_PATTERN } from "@/lib/ui/members-view";
import { BentoCard } from "@/components/ui/bento/BentoCard";
import { Banner, Btn, CheckBox, FieldMessage, Hint, TextInput } from "@/components/imports/parts";
import { ROLE_OPTIONS } from "./roles";

/**
 * "Invite a member" (Members choices A1, B2): an email and the roles with their descriptions, shown once here so the member cards
 * stay short. The button says "Create invitation" because the product cannot yet confirm that an email reaches the person.
 * Existing rules stay: the email is checked, at least one role is needed, the server's refusal shows in a red notice or under
 * Email, and a new person is listed as invited at once.
 */
export function InviteCard({ onInvited }: { onInvited: (m: Member) => void }) {
  const [email, setEmail] = useState("");
  const [roles, setRoles] = useState<Role[]>(["researcher"]);
  const [errors, setErrors] = useState<{ email?: string; roles?: string }>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const base = useId();
  const emailId = "invite-email";
  const rolesErrorId = `${base}-roles-error`;
  const hintId = `${base}-roles-hint`;

  function toggle(role: Role, on: boolean) {
    setRoles((r) => (on ? [...r, role] : r.filter((x) => x !== role)));
    setErrors((x) => ({ ...x, roles: undefined }));
  }

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    setFormError(null);
    setDone(null);
    const found: typeof errors = {};
    if (!email.trim()) found.email = "Enter the email address to invite";
    else if (!EMAIL_PATTERN.test(email.trim())) found.email = "Enter a valid email address, like name@company.com";
    const rolesResult = Roles.safeParse(roles);
    if (!rolesResult.success) found.roles = "Choose at least one role";
    setErrors(found);
    if (found.email) return void form.querySelector<HTMLInputElement>(`#${emailId}`)?.focus();
    if (found.roles) return void form.querySelector<HTMLInputElement>("#invite-roles input")?.focus();

    setBusy(true);
    try {
      const member = await api.invite({ email: email.trim().toLowerCase(), roles });
      onInvited(member);
      setDone(member.email);
      setEmail("");
      setRoles(["researcher"]);
    } catch (err) {
      if (err instanceof ApiClientError && err.fields.email) {
        setErrors({ email: err.fields.email });
        form.querySelector<HTMLInputElement>(`#${emailId}`)?.focus();
      } else {
        setFormError(err instanceof Error ? err.message : "We could not invite that person. Please try again.");
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <BentoCard title="Invite a member" bodyClassName="gap-4">
      <form onSubmit={onSubmit} noValidate className="flex flex-1 flex-col gap-4">
        {formError ? (
          <Banner tone="danger" title="Invitation not created">
            <p>{formError}</p>
          </Banner>
        ) : null}
        {done ? (
          <Banner tone="ok" title="Invitation created">
            <p>{done} is now listed as invited.</p>
          </Banner>
        ) : null}
        <TextInput
          id={emailId}
          type="email"
          label="Email"
          autoComplete="off"
          value={email}
          onChange={(e) => {
            setEmail(e.target.value);
            setErrors((x) => ({ ...x, email: undefined }));
          }}
          error={errors.email}
          wrapClassName="max-w-md"
        />
        <fieldset id="invite-roles" aria-invalid={errors.roles ? true : undefined} aria-describedby={[hintId, errors.roles ? rolesErrorId : null].filter(Boolean).join(" ")} className="m-0 flex min-w-0 flex-col gap-0.5 border-0 p-0">
          <legend className="mb-0.5 p-0 text-[13px] font-semibold text-ink">Roles</legend>
          <Hint id={hintId}>Choose one or more. One person can hold several roles.</Hint>
          <div className="flex flex-col">
            {ROLE_OPTIONS.map((o) => (
              <CheckBox key={o.value} id={`${base}-${o.value}`} checked={roles.includes(o.value)} onChange={(on) => toggle(o.value, on)} invalid={!!errors.roles} className="gap-3 py-2">
                <span className="flex min-w-0 flex-col gap-0.5">
                  <b className="text-sm font-semibold">{o.label}</b>
                  <span className="text-[13px] leading-snug text-ink-muted">{o.description}</span>
                </span>
              </CheckBox>
            ))}
          </div>
          <FieldMessage id={rolesErrorId} message={errors.roles} />
        </fieldset>
        <div>
          <Btn type="submit" loading={busy}>
            Create invitation
          </Btn>
        </div>
      </form>
    </BentoCard>
  );
}
