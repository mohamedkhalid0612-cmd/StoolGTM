"use client";

import type { Member } from "@/lib/contracts/org";
import { MEMBER_SWATCH, rolesNote, teamNumbers } from "@/lib/ui/members-view";
import { BentoCard } from "@/components/ui/bento/BentoCard";
import { ChartTable } from "@/components/ui/charts/ChartTable";
import { ProgressBar } from "@/components/ui/charts/ProgressBar";
import { StackedBar } from "@/components/ui/charts/StackedBar";
import { KpiValue } from "@/components/ui/Kpi";

/**
 * "Your team" (Members choice K1): the number of members (active and invited together, the same figure as "Members (n)") as the
 * big number, a patterned bar of active against invited, one bar per role, a line saying people with several roles count in each,
 * and "Show as table". No change chip: the product keeps no member history. Every figure is counted from the loaded member list.
 *
 *   <TeamCard members={members} />
 */
export function TeamCard({ members }: { members: readonly Member[] }) {
  const n = teamNumbers(members);
  const parts = [
    { key: "active", label: "active", count: n.active, swatch: MEMBER_SWATCH.active },
    { key: "invited", label: "invited, not joined yet", count: n.invited, swatch: MEMBER_SWATCH.invited },
  ];
  return (
    <BentoCard title="Your team" bodyClassName="gap-4">
      <div className="flex items-end gap-2.5">
        <KpiValue value={n.total} size="md" className="md:text-kpi" />
        <span className="mb-1.5 text-[15px] text-ink-muted">{n.total === 1 ? "member" : "members"}</span>
      </div>
      <StackedBar parts={parts} label="Members by status" />
      <div role="group" aria-label="Members by role" className="flex flex-col gap-3">
        {n.roles.map((r) => (
          <ProgressBar key={r.role} label={r.label} valueText={`${r.count} of ${n.total}`} value={r.count} max={Math.max(n.total, 1)} ariaLabel={`${r.label}: ${r.count} of ${n.total} members.`} />
        ))}
      </div>
      <p className="m-0 text-[12.5px] leading-snug text-ink-muted">{rolesNote(n.total)}</p>
      <ChartTable
        caption="Your team by status and role"
        columns={[
          { key: "group", header: "Group" },
          { key: "members", header: "Members", numeric: true },
        ]}
        rows={[
          { group: "Active", members: n.active },
          { group: "Invited, not joined yet", members: n.invited },
          ...n.roles.map((r) => ({ group: r.label, members: r.count })),
        ]}
      />
    </BentoCard>
  );
}
