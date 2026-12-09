"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { FileUp, PenLine } from "lucide-react";
import type { ImportDetail, ImportSummary } from "@/lib/contracts/company";
import { api } from "@/lib/ui/api";
import { can } from "@/lib/ui/permissions";
import { BentoCell, BentoGrid } from "@/components/ui/bento/BentoGrid";
import { FadeIn, PageHeader } from "@/components/ui/Card";
import { ErrorBox } from "@/components/ui/ErrorBox";
import { PillButton } from "@/components/ui/Pill";
import { useSession } from "@/components/shell/SessionProvider";
import { EarlierImports } from "./EarlierImports";
import { HowChecksCard } from "./HowChecksCard";
import { ImportSummaryView } from "./ImportSummaryView";
import { UploadCard } from "./UploadCard";
import { Banner, EmptyBox, SkeletonBlock } from "./parts";

const newestFirst = (list: readonly ImportSummary[]) => [...list].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));

/**
 * Import page (FR-IMP-1, 4, 5, 6; CR-012 Import board): the upload card (8 of 12 columns) beside "How the checks work" (4), the
 * result of the import just run as its own full-width cards under that row, then Earlier imports. Researchers and admins import;
 * a reviewer sees a notice, Earlier imports in the upload card's place and the checks card beside it (choice O1).
 */
export function ImportView() {
  const { me } = useSession();
  const canImport = can(me?.roles, "import");
  const [imports, setImports] = useState<ImportSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [latest, setLatest] = useState<ImportDetail | null>(null);
  const summaryRef = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      setImports(newestFirst((await api.listImports()).imports));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong.");
    }
  }, []);

  useEffect(() => {
    // Fetch on mount; state is set after the await.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  useEffect(() => {
    if (latest) summaryRef.current?.focus();
  }, [latest]);

  const earlier = (imports ?? []).filter((i) => i.id !== latest?.id);

  const list = error ? (
    <div className="flex justify-center">
      <ErrorBox message={error} onRetry={() => void load()} />
    </div>
  ) : imports === null ? (
    <div role="status" aria-label="Loading earlier imports">
      <SkeletonBlock className="h-40" />
    </div>
  ) : earlier.length > 0 ? (
    <EarlierImports imports={earlier} />
  ) : latest ? null : (
    <EmptyBox icon={FileUp} title="No imports yet">
      {canImport ? "When you import a list, the result for every row appears here and stays available later." : "When a researcher or admin imports a list, the result for every row appears here."}
    </EmptyBox>
  );

  return (
    <FadeIn>
      <PageHeader
        title="Import companies"
        description="Bring in companies from a list you confirm you may use. Every row goes through the same checks, explained in How the checks work."
        action={
          canImport ? (
            <PillButton href="/import/manual" variant="sunken" icon={PenLine}>
              Add one company by hand
            </PillButton>
          ) : undefined
        }
      />
      <BentoGrid>
        {canImport ? (
          <>
            <BentoCell span={{ xl: 8 }}>
              <UploadCard
                onImported={(d) => {
                  setLatest(d);
                  void load();
                }}
              />
            </BentoCell>
            <BentoCell span={{ xl: 4 }}>
              <HowChecksCard />
            </BentoCell>
            {latest ? (
              <BentoCell>
                <div ref={summaryRef} tabIndex={-1} role="region" aria-label="Result of the import you just ran" className="outline-none">
                  <ImportSummaryView detail={latest} />
                </div>
              </BentoCell>
            ) : null}
            {list ? <BentoCell>{list}</BentoCell> : null}
          </>
        ) : (
          <>
            <BentoCell>
              <Banner tone="info" title="Researchers and admins import companies">
                Your role can look at earlier imports below. Ask an admin if you need to import a list.
              </Banner>
            </BentoCell>
            <BentoCell span={{ xl: 8 }}>{list}</BentoCell>
            <BentoCell span={{ xl: 4 }}>
              <HowChecksCard />
            </BentoCell>
          </>
        )}
      </BentoGrid>
    </FadeIn>
  );
}
