"use client";

import { can } from "@/lib/ui/permissions";
import { BentoCell, BentoGrid } from "@/components/ui/bento/BentoGrid";
import { FadeIn, PageHeader } from "@/components/ui/Card";
import { useSession } from "@/components/shell/SessionProvider";
import { AddValuesCard } from "./AddValuesCard";
import { ListCard } from "./ListCard";
import { useList } from "./useList";

/**
 * Suppression list and existing-client list. Everyone can read them; only admins change them (CR-012 Holds and Lists board).
 * Each list is a card (the numbers and the table) with its own "Add values" card under it (choice 10). From 1,280 px the two lists
 * sit side by side, their tables on one row and their forms on the next; below that, and on phones, they stack. The reading and
 * keyboard order is the same at every width: do-not-contact list, its form, existing clients, its form.
 */
export function ListsView() {
  const { me } = useSession();
  const isAdmin = can(me?.roles, "admin");
  const dnc = useList("suppression");
  const clients = useList("clients");
  return (
    <FadeIn>
      <PageHeader title="Lists" description="Two lists keep the wrong companies out of research. Every import is checked against both." />
      <BentoGrid>
        <BentoCell span={{ xl: 6 }} className="xl:col-start-1 xl:row-start-1">
          <ListCard list={dnc} isAdmin={isAdmin} />
        </BentoCell>
        {isAdmin ? (
          <BentoCell span={{ xl: 6 }} className="xl:col-start-1 xl:row-start-2">
            <AddValuesCard kind="suppression" onUploaded={() => void dnc.load()} />
          </BentoCell>
        ) : null}
        <BentoCell span={{ xl: 6 }} className="xl:col-start-7 xl:row-start-1">
          <ListCard list={clients} isAdmin={isAdmin} />
        </BentoCell>
        {isAdmin ? (
          <BentoCell span={{ xl: 6 }} className="xl:col-start-7 xl:row-start-2">
            <AddValuesCard kind="clients" onUploaded={() => void clients.load()} />
          </BentoCell>
        ) : null}
      </BentoGrid>
    </FadeIn>
  );
}
