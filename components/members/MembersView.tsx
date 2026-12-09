"use client";

import { useCallback, useEffect, useState } from "react";
import { Users } from "lucide-react";
import type { Member } from "@/lib/contracts/org";
import { api } from "@/lib/ui/api";
import { can } from "@/lib/ui/permissions";
import { removeText, teamNumbers } from "@/lib/ui/members-view";
import { BentoCell, BentoGrid } from "@/components/ui/bento/BentoGrid";
import { FadeIn, PageHeader } from "@/components/ui/Card";
import { ErrorBox } from "@/components/ui/ErrorBox";
import { useSession } from "@/components/shell/SessionProvider";
import { Banner, ConfirmWindow, EmptyBox, SkeletonBlock } from "@/components/imports/parts";
import { InviteCard } from "./InviteCard";
import { MemberCard } from "./MemberCard";
import { TeamCard } from "./TeamCard";

/** Grey placeholders in the shape of the new cards: one team card and three member cards (Members board, "loading"). */
function Loading() {
  return (
    <div role="status" aria-label="Loading members" className="flex flex-col gap-4">
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {[0, 1, 2].map((i) => (
          <div key={i} className="flex flex-col gap-4 rounded-card bg-surface p-5 shadow-card sm:p-6">
            <div className="flex items-start gap-3">
              <SkeletonBlock className="size-10 shrink-0 rounded-full" />
              <div className="flex flex-1 flex-col gap-2 pt-2">
                <SkeletonBlock className="h-4 w-4/5" />
                <SkeletonBlock className="h-6 w-20" />
              </div>
            </div>
            <SkeletonBlock className="h-5 w-full" />
            <SkeletonBlock className="h-11 w-32" />
          </div>
        ))}
      </div>
    </div>
  );
}

/**
 * Members and roles (FR-ORG-2; CR-012 Members board). Admin only: other roles see one notice instead of the list, and the list is
 * never loaded for them. Admins see "Your team" (4 of 12 columns) beside the invite card (8), then a card for each person, two across
 * from 768 px and three across from 1,280 px. The page needs only email, roles and status, so nothing else is shown.
 */
export function MembersView() {
  const { me } = useSession();
  const isAdmin = can(me?.roles, "admin");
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
    } catch (err) {
      setRemoveError(err instanceof Error ? err.message : "We could not remove that person.");
    } finally {
      setRemoving(false);
      setPendingRemove(null);
    }
  }

  if (!isAdmin) {
    return (
      <FadeIn>
        <PageHeader title="Members and roles" />
        <Banner tone="info" title="Admins manage members">
          Only an admin can invite people or change roles. Ask an admin of {me?.org.name} if you need a different role.
        </Banner>
      </FadeIn>
    );
  }

  const count = members ? teamNumbers(members).total : 0;

  return (
    <FadeIn>
      <PageHeader
        title="Members and roles"
        description="Invite teammates and decide what each person can do. Role changes are recorded, and removing someone ends their access immediately."
      />
      <div className="flex flex-col gap-4">
        <BentoGrid>
          <BentoCell span={{ xl: 4 }}>
            {error ? (
              <div className="flex flex-1 items-center justify-center">
                <ErrorBox message={error} onRetry={() => void load()} />
              </div>
            ) : members === null ? (
              <div role="status" aria-label="Loading your team" className="flex flex-1 flex-col">
                <SkeletonBlock className="min-h-72 flex-1" />
              </div>
            ) : (
              <TeamCard members={members} />
            )}
          </BentoCell>
          <BentoCell span={{ xl: 8 }}>
            <InviteCard onInvited={(m) => setMembers((list) => (list === null ? list : [...list, m]))} />
          </BentoCell>
        </BentoGrid>

        {removeError ? (
          <Banner tone="danger" title="Member not removed">
            <p>{removeError}</p>
          </Banner>
        ) : null}

        {error ? null : members === null ? (
          <Loading />
        ) : members.length === 0 ? (
          <EmptyBox icon={Users} title="No members yet">
            Invite a teammate above. You can hold every role yourself if you work alone.
          </EmptyBox>
        ) : (
          <>
            <h2 className="m-0 mt-2 text-[18px] leading-tight font-semibold tracking-[-0.01em] md:text-xl">Members ({count})</h2>
            <BentoGrid as="ul" role="list">
              {members.map((m) => (
                <BentoCell key={m.user_id} as="li" span={{ md: 3, xl: 4 }}>
                  <MemberCard
                    member={m}
                    isSelf={m.user_id === me?.user.id}
                    onChanged={(updated) => setMembers((list) => (list ?? []).map((x) => (x.user_id === updated.user_id ? updated : x)))}
                    onRemove={setPendingRemove}
                  />
                </BentoCell>
              ))}
            </BentoGrid>
          </>
        )}
      </div>
      <ConfirmWindow
        open={pendingRemove !== null}
        title={`Remove ${pendingRemove?.email ?? "this person"}?`}
        confirmLabel="Remove member"
        tone="danger"
        busy={removing}
        onConfirm={() => void confirmRemove()}
        onCancel={() => setPendingRemove(null)}
      >
        <p className="m-0">{removeText(pendingRemove?.status ?? "active", me?.org.name ?? "your organization")}</p>
      </ConfirmWindow>
    </FadeIn>
  );
}
