import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { ImportDetail, ImportSummary, ListEntry } from "@/lib/contracts/company";
import type { Member } from "@/lib/contracts/org";
import { ListCard } from "@/components/lists/ListCard";
import type { ListState } from "@/components/lists/useList";
import { TeamCard } from "@/components/members/TeamCard";
import { MemberCard } from "@/components/members/MemberCard";
import { EarlierImports } from "./EarlierImports";
import { HowChecksCard } from "./HowChecksCard";
import { ImportSummaryView } from "./ImportSummaryView";

const html = (n: React.ReactElement) => renderToStaticMarkup(n);

const counts = { total: 18, accepted: 14, rejected_invalid: 1, duplicate: 1, suppressed: 0, blocked_existing_client: 0, on_hold: 2 };
const zero = { total: 0, accepted: 0, rejected_invalid: 0, duplicate: 0, suppressed: 0, blocked_existing_client: 0, on_hold: 0 };
const at = "2026-11-24T10:00:00.000Z";
const imports: ImportSummary[] = [
  { id: "imp_1", file_name: "trade-show-leads.csv", status: "completed", counts, attested_at: at, created_at: at },
  { id: "imp_2", file_name: "partner-list.csv", status: "failed", counts: zero, attested_at: at, created_at: at },
  { id: "imp_3", file_name: "expo.csv", status: "processing", counts: zero, attested_at: at, created_at: at },
];

describe("How the checks work (Import choices C1, PH1)", () => {
  it("lists the seven checks in the code's order, each with its result badge, closed on phones until opened", () => {
    const out = html(<HowChecksCard />);
    expect(out.match(/<li /g)).toHaveLength(7);
    for (const title of ["Required values", "Already in your list", "Do-not-contact list", "Existing clients", "Possible personal data", "Country rules", "Everything else"]) expect(out).toContain(title);
    expect(out).toContain("Not GB, US, DE, IN, AE or MY: a reviewer or admin decides.");
    expect(out).toContain("Run in code, never AI, for imports, Add one company by hand and Discover.");
    expect(out).toContain('aria-expanded="false"');
    expect(out).toContain("md:hidden");
  });
});

describe("Earlier imports (Import choices L1, S1)", () => {
  const out = html(<EarlierImports imports={imports} />);

  it("sums the counts into one hatched bar with a spoken summary and a table", () => {
    expect(out).toContain("18 rows from 3 imports");
    expect(out).toContain("Rows by result: 14 Accepted, 1 Rejected, 1 Duplicate, 2 On hold.");
    expect(out).toContain("Show as table");
    expect(out).toContain("Companies added by hand or from Discover are not counted.");
  });

  it("gives each import its own status in words, a link to its rows and a card on phones", () => {
    expect(out).toContain("Completed");
    expect(out).toContain("Failed");
    expect(out).toContain("Not finished");
    expect(out).toContain("The import stopped before it finished.");
    expect(out).toContain("This import has not finished, so its rows are not counted yet.");
    expect(out).toContain('href="/import/imp_1"');
    expect(out).toContain('<th scope="col"');
    expect(out).toContain("md:hidden"); // the card list for phones
    expect(out).toContain("14 accepted, 1 rejected, 1 duplicate, 2 on hold");
  });
});

describe("Import summary (Import choice K1)", () => {
  const detail: ImportDetail = { ...imports[0], rows: [{ row_number: 3, result: "DUPLICATE", reason: "duplicate of harborsupply.example", company_id: "co_1", flags: [] }] };

  it("draws a tile per result and the bar, and a card per row for phones headed Row 3", () => {
    const out = html(<ImportSummaryView detail={detail} />);
    expect(out).toContain("Rows in the file");
    expect(out).toContain("Existing client");
    expect(out).toContain("Rows by result: 14 Accepted, 1 Rejected, 1 Duplicate, 2 On hold.");
    expect(out).toContain("Row 3");
    expect(out).toContain("Open the original");
  });

  it("says a failed or unfinished import has no counts yet instead of drawing zeros", () => {
    const out = html(<ImportSummaryView detail={{ ...imports[2], rows: [] }} />);
    expect(out).toContain("This import has not finished, so its rows are not counted yet.");
    expect(out).not.toContain("Rows in the file");
  });
});

describe("list card (Lists choices 10, 11, 13, 14)", () => {
  const entries: ListEntry[] = Array.from({ length: 30 }, (_, i) => ({
    id: `e${i}`,
    type: i % 2 ? "email" : "domain",
    value: i % 2 ? `a${i}@harbor.example` : `harbor${i}.example`,
    reason: i === 0 ? "Asked not to be contacted" : null,
    added_at: new Date(Date.UTC(2026, 10, 1 + i)).toISOString(),
  }));
  const state = (kind: ListState["kind"], list: ListEntry[] | null): ListState => ({
    kind,
    entries: list,
    error: null,
    result: null,
    setResult: () => {},
    pending: null,
    removing: false,
    removeError: null,
    setPending: () => {},
    load: async () => {},
    confirmRemove: async () => {},
  });

  it("shows 25 entries to a page, newest first, with the page count", () => {
    const out = html(<ListCard list={state("suppression", entries)} isAdmin />);
    expect(out).toContain("Do-not-contact list");
    expect(out).toContain("(30)");
    expect(out).toContain("Page 1 of 2");
    expect(out.match(/<tr /g)).toHaveLength(26); // header row and 25 entries
    expect(out.indexOf("a29@harbor.example")).toBeGreaterThan(-1);
    expect(out).not.toContain("harbor0.example"); // the oldest entry is on page 2
    expect(out).toContain('Remove<span class="sr-only"> ');
  });

  it("gives existing clients no Type, Reason or email tile, and says it takes domains only", () => {
    const out = html(<ListCard list={state("clients", entries.filter((e) => e.type === "domain"))} isAdmin />);
    expect(out).toContain("This list takes domains only.");
    expect(out).not.toContain("email addresses");
    expect(out).not.toContain(">Reason<");
    expect(out).not.toContain(">Type<");
  });

  it("hides Remove and the paging when it cannot be used, and tells a non-admin why", () => {
    const out = html(<ListCard list={state("clients", entries.slice(0, 2))} isAdmin={false} />);
    expect(out).not.toContain('Remove<span class="sr-only">'); // the row buttons
    expect(out).not.toContain("Pages of");
    expect(out).toContain("Only an admin can add or remove values.");
  });

  it("shows an empty message and a loading state of its own", () => {
    expect(html(<ListCard list={state("suppression", [])} isAdmin />)).toContain("Nothing on this list yet.");
    expect(html(<ListCard list={state("suppression", null)} isAdmin />)).toContain("Loading Do-not-contact list");
  });
});

describe("Members cards (Members choices K1, A1, I1, P1)", () => {
  const members: Member[] = [
    { user_id: "u_1", email: "asha@acme.example", roles: ["admin", "researcher", "reviewer"], status: "active" },
    { user_id: "u_4", email: "meera@acme.example", roles: ["reviewer"], status: "invited" },
  ];

  it("Your team shows the number of members, a bar per role and the table", () => {
    const out = html(<TeamCard members={members} />);
    expect(out).toContain("Your team");
    expect(out).toContain("1 invited, not joined yet");
    expect(out.match(/role="progressbar"/g)).toHaveLength(3);
    expect(out).toContain("Reviewers: 2 of 2 members.");
    expect(out).toContain("Show as table");
  });

  it("a member card has a letter circle, the status chip, the three roles and the actions", () => {
    const out = html(<MemberCard member={members[1]} isSelf={false} onChanged={() => {}} onRemove={() => {}} />);
    expect(out).toContain("ME");
    expect(out).toContain("Invited");
    expect(out).toContain("Roles for meera@acme.example");
    expect(out).toContain("Save roles");
    expect(out).toContain("Remove");
    expect(out).toContain("disabled"); // Save roles waits for a change
    expect(html(<MemberCard member={members[0]} isSelf onChanged={() => {}} onRemove={() => {}} />)).toContain("(you)");
  });
});

describe("no raw colours in the CR-012 import, list and member pages (decision 11)", () => {
  const root = join(__dirname, "..", "..");
  const files = ["components/imports", "components/lists", "components/members"].flatMap((dir) =>
    readdirSync(join(root, dir))
      .filter((f) => /\.(tsx|ts)$/.test(f) && !/\.test\./.test(f))
      .map((f) => join(root, dir, f)),
  );

  it("uses tokens and swatches only", () => {
    expect(files.length).toBeGreaterThan(15);
    for (const f of files) {
      const src = readFileSync(f, "utf8");
      expect(src, f).not.toMatch(/#[0-9a-fA-F]{3,8}\b(?![\w-])/);
      expect(src, f).not.toMatch(/\brgba?\(/);
    }
  });
});
