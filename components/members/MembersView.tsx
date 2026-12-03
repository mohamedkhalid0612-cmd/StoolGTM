"use client";

import { useCallback, useEffect, useState } from "react";
import { CircleCheck, Mail, UserX, Users } from "lucide-react";
import { Roles, type Member } from "@/lib/contracts/org";
import type { Role } from "@/lib/contracts/status";
import { api, ApiClientError } from "@/lib/ui/api";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card, FadeIn, PageHeader } from "@/components/ui/Card";
import { SummaryCard } from "@/components/ui/Stats";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { CheckboxGroup, TextField } from "@/components/ui/Field";
import { Alert, EmptyState, ErrorState, Skeleton } from "@/components/ui/States";
import { useSession } from "@/components/shell/SessionProvider";
import { ROLE_OPTIONS } from "./roles";

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function MemberStatus({ status }: { status: Member["status"] }) {
  if (status === "active") return <Badge tone="success" icon={CircleCheck} label="Active" description="This person can sign in and use the organization." />;
  if (status === "invited") return <Badge tone="info" icon={Mail} label="Invited" description="Invitation created. Access starts when they join with this email." />;
  return <Badge tone="danger" icon={UserX} label="Removed" description="This person no longer has access to the organization." />;
}

function InviteForm({ onInvited }: { onInvited: (m: Member) => void }) {
  const [email, setEmail] = useState("");
  const [roles, setRoles] = useState<Role[]>(["researcher"]);
  const [errors, setErrors] = useState<{ email?: string; roles?: string }>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    setFormError(null);
    setDone(null);
    const found: typeof errors = {};
    if (!email.trim()) found.email = "Enter the email address to invite";
    else if (!EMAIL.test(email.trim())) found.email = "Enter a valid email address, like name@company.com";
    const rolesResult = Roles.safeParse(roles);
    if (!rolesResult.success) found.roles = "Choose at least one role";
    setErrors(found);
    if (found.email) return void form.querySelector<HTMLInputElement>("#invite-email")?.focus();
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
        form.querySelector<HTMLInputElement>("#invite-email")?.focus();
      } else {
        setFormError(err instanceof Error ? err.message : "We could not invite that person. Please try again.");
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card aria-labelledby="invite-heading">
      <h2 id="invite-heading" className="mb-4 text-lg">
        Invite a member
      </h2>
      <form onSubmit={onSubmit} noValidate className="space-y-5">
        {formError ? <Alert tone="danger" title="Invitation not created">{formError}</Alert> : null}
        {done ? <Alert tone="success" title="Invitation created">{done} is now listed as invited.</Alert> : null}
        <TextField
          id="invite-email"
          type="email"
          label="Email"
          autoComplete="off"
          value={email}
          onChange={(e) => {
            setEmail(e.target.value);
            setErrors((x) => ({ ...x, email: undefined }));
          }}
          error={errors.email}
          className="sm:max-w-md"
        />
        <CheckboxGroup
          idPrefix="invite-roles"
          legend="Roles"
          hint="Choose one or more. A person with several roles can approve their own drafts; this is recorded in the audit log."
          options={ROLE_OPTIONS}
          value={roles}
          onChange={(v) => {
            setRoles(v);
            setErrors((x) => ({ ...x, roles: undefined }));
          }}
          error={errors.roles}
        />
        <Button type="submit" loading={busy}>
          Send invitation
        </Button>
      </form>
    </Card>
  );
}

function MemberRow({ member, isSelf, onChanged, onRemove }: { member: Member; isSelf: boolean; onChanged: (m: Member) => void; onRemove: (m: Member) => void }) {
  const [roles, setRoles] = useState<Role[]>(member.roles);
  const [error, setError] = useState<string | undefined>();
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const removed = member.status === "removed";
  const dirty = roles.length !== member.roles.length || roles.some((r) => !member.roles.includes(r));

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
    <Card as="li" className={removed ? "opacity-70" : undefined}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <p className="min-w-0 font-medium text-ink">
          {member.email}
          {isSelf ? <span className="ml-2 text-sm font-normal text-muted-aa">(you)</span> : null}
        </p>
        <MemberStatus status={member.status} />
      </div>
      {removed ? null : (
        <div className="mt-4 space-y-4">
          <CheckboxGroup
            idPrefix={`roles-${member.user_id}`}
            legend={`Roles for ${member.email}`}
            options={ROLE_OPTIONS}
            value={roles}
            onChange={(v) => {
              setRoles(v);
              setSaved(false);
              setError(undefined);
            }}
            error={error}
          />
          <div className="flex flex-wrap items-center gap-3">
            <Button variant="secondary" onClick={save} disabled={!dirty} loading={busy}>
              Save roles<span className="sr-only"> for {member.email}</span>
            </Button>
            <Button variant="ghost" onClick={() => onRemove(member)} className="text-danger">
              Remove<span className="sr-only"> {member.email}</span>
            </Button>
            <span role="status" className="text-sm text-primary">
              {saved ? "Roles saved." : ""}
            </span>
          </div>
        </div>
      )}
    </Card>
  );
}

/** Members and roles (FR-ORG-2). Admin only: other roles see an explanation instead of the list. */
export function MembersView() {
  const { me, isAdmin } = useSession();
  const [members, setMembers] = useState<Member[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pendingRemove, setPendingRemove] = useState<Member | null>(null);
  const [removing, setRemoving] = useState(false);
  const [removeError, setRemoveError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      setMembers((await api.listMembers()).members);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong.");
    }
  }, []);

  useEffect(() => {
    // Fetch on mount (admins only); state is set after the await.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (isAdmin) void load();
  }, [isAdmin, load]);

  async function confirmRemove() {
    if (!pendingRemove) return;
    setRemoving(true);
    setRemoveError(null);
    try {
      await api.removeMember(pendingRemove.user_id);
      setMembers((list) => (list ?? []).filter((m) => m.user_id !== pendingRemove.user_id));
      setPendingRemove(null);
    } catch (err) {
      setRemoveError(err instanceof Error ? err.message : "We could not remove that person.");
      setPendingRemove(null);
    } finally {
      setRemoving(false);
    }
  }

  if (!isAdmin) {
    return (
      <FadeIn>
        <PageHeader title="Members and roles" />
        <Alert tone="info" title="Admins manage members">
          Only an admin can invite people or change roles. Ask an admin of {me?.org.name} if you need a different role.
        </Alert>
      </FadeIn>
    );
  }

  return (
    <FadeIn>
      <PageHeader
        title="Members and roles"
        description="Invite teammates and decide what each person can do. Role changes are recorded, and removing someone ends their access immediately."
      />
      <div className="space-y-4">
        <InviteForm onInvited={(m) => setMembers((list) => [...(list ?? []), m])} />
        {removeError ? <Alert tone="danger" title="Member not removed">{removeError}</Alert> : null}
        {error ? (
          <ErrorState message={error} onRetry={() => void load()} />
        ) : members === null ? (
          <div role="status" aria-label="Loading members" className="space-y-3">
            <Skeleton className="h-32" />
            <Skeleton className="h-32" />
          </div>
        ) : members.length === 0 ? (
          <EmptyState icon={Users} title="No members yet">
            Invite a teammate above. You can hold every role yourself if you work alone.
          </EmptyState>
        ) : (
          <section aria-labelledby="members-heading">
            <h2 id="members-heading" className="mb-3 text-lg">
              Members ({members.length})
            </h2>
            <SummaryCard
              className="mb-3"
              title="Your team"
              parts={[
                { key: "active", label: "active", count: members.filter((m) => m.status === "active").length, highlight: true },
                { key: "invited", label: "invited, not joined yet", count: members.filter((m) => m.status === "invited").length },
                ...(["admin", "researcher", "reviewer"] as const).map((r) => ({ key: r, label: `${r}s`, count: members.filter((m) => m.roles.includes(r)).length })),
              ]}
            />
            <ul className="space-y-3">
              {members.map((m) => (
                <MemberRow
                  key={m.user_id}
                  member={m}
                  isSelf={m.user_id === me?.user.id}
                  onChanged={(updated) => setMembers((list) => (list ?? []).map((x) => (x.user_id === updated.user_id ? updated : x)))}
                  onRemove={setPendingRemove}
                />
              ))}
            </ul>
          </section>
        )}
      </div>
      <ConfirmDialog
        open={pendingRemove !== null}
        title={`Remove ${pendingRemove?.email ?? "this person"}?`}
        confirmLabel="Remove member"
        busy={removing}
        onConfirm={() => void confirmRemove()}
        onCancel={() => setPendingRemove(null)}
      >
        They lose access to {me?.org.name} immediately. You can invite them again later.
      </ConfirmDialog>
    </FadeIn>
  );
}
