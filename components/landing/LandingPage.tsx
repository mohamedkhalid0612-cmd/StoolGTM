import Link from "next/link";
import {
  Check,
  Clock,
  Layers,
  Link2,
  PenLine,
  Plus,
  Search,
  ShieldCheck,
  Target,
  TriangleAlert,
  type LucideIcon,
} from "lucide-react";
import { LogoMark } from "@/components/shell/Wordmark";
import { LandingNav } from "./LandingNav";
import { EYEBROW, H2, PILL, PILL_ACCENT, PILL_PRIMARY, PILL_SECONDARY } from "./styles";

/* ---------- content (StoolGTM-true copy, design-direction.md P-15) ---------- */

const RULES = ["Source on every claim", "Own-domain research", "Respects robots.txt", "No email guessing", "Human approval"];

const PROBLEMS: { icon: LucideIcon; title: string; text: string }[] = [
  { icon: Clock, title: "Research eats the week", text: "Reading websites, taking notes and checking fit company by company leaves little time for real conversations." },
  { icon: Search, title: "Claims nobody can check", text: "Bought lists say a company fits, but not why. Without a source, you can't trust it or quote it." },
  { icon: PenLine, title: "Messages that sound automated", text: "Generic templates get ignored. Good outreach mentions something true and specific about the company." },
];

const STEPS: { icon: LucideIcon; title: string; text: string }[] = [
  { icon: Target, title: "Define your ICP", text: "Answer a few questions about your business and offers. Review and edit the profile it drafts." },
  { icon: Layers, title: "Add & research companies", text: "Import a CSV, enter companies by hand or discover new ones. Research and scoring run in the background." },
  { icon: Check, title: "Review & approve", text: "Check the evidence, edit the draft and approve it. You decide what gets sent, and when." },
];

const GUARDRAILS: { icon: LucideIcon; title: string; text: string }[] = [
  { icon: ShieldCheck, title: "Company sites only", text: "No automated LinkedIn, ever." },
  { icon: Clock, title: "Polite crawling", text: "robots.txt first, one request a second." },
  { icon: Check, title: "One at a time", text: "No bulk approve. Each draft is read." },
];

const FAQ = [
  { q: "Does StoolGTM send emails for me?", a: "No. It prepares and validates drafts. A person on your team approves each one, and nothing is ever sent automatically." },
  { q: "Where does the research come from?", a: "From the company's own website: up to ten pages, after checking robots.txt, at one request per second. Every finding keeps its link." },
  { q: "How is the fit score calculated?", a: "Each ICP criterion is scored on its own from the evidence found. Missing evidence is shown as unknown, never guessed." },
  { q: "Can I use my own company lists?", a: "Yes. Import a CSV from your CRM or prospecting tool, or add companies by hand, then research them the same way as discovered ones." },
  { q: "Can my team work together?", a: "Yes. Invite members to your workspace as researchers or reviewers: researchers prepare, reviewers approve." },
];

const SAMPLE_ROWS = [
  { initial: "N", name: "Northwind Freight", score: 88, links: 7, status: "Draft ready", tone: "ready", swatch: "bg-lime-soft" },
  { initial: "H", name: "Harbor Route Systems", score: 74, links: 5, status: "Needs review", tone: "review", swatch: "bg-[#e8e4f6]" },
  { initial: "C", name: "Cargoline Labs", score: 61, links: 4, status: "Researching", tone: "neutral", swatch: "bg-[#d9ecf5]" },
  { initial: "P", name: "Portwise Analytics", score: 43, links: 3, status: "On hold", tone: "neutral", swatch: "bg-[#f6e3d7]" },
] as const;

const STATUS_TONE = {
  ready: "bg-lime-soft text-primary",
  review: "bg-warning-soft text-warning",
  neutral: "bg-line text-ink",
} as const;

/* ---------- small building blocks ---------- */

function IconTile({ icon: Icon, size = "md" }: { icon: LucideIcon; size?: "md" | "lg" }) {
  return (
    <span className={`flex shrink-0 items-center justify-center rounded-xl bg-lime-soft text-primary ${size === "lg" ? "size-12" : "size-10"}`}>
      <Icon aria-hidden className="size-5" />
    </span>
  );
}

function Tick({ children }: { children: React.ReactNode }) {
  return (
    <li className="flex items-start gap-2">
      <Check aria-hidden className="mt-0.5 size-4 shrink-0 text-secondary" strokeWidth={2.6} />
      <span>{children}</span>
    </li>
  );
}

function SectionIntro({ eyebrow, title, text, center = false }: { eyebrow: string; title: string; text?: string; center?: boolean }) {
  return (
    <div className={`flex flex-col gap-4 ${center ? "items-center text-center" : ""}`}>
      <p className={EYEBROW}>{eyebrow}</p>
      <h2 className={`${H2} ${center ? "max-w-3xl" : ""}`}>{title}</h2>
      {text ? <p className={`text-[17px] leading-relaxed text-muted-aa ${center ? "max-w-2xl" : "max-w-xl"}`}>{text}</p> : null}
    </div>
  );
}

/** Deep-dive row: module list on the left (wide screens), copy and a product visual on the right. */
function Module({ id, index, title, text, children }: { id: string; index: number; title: string; text: string; children: React.ReactNode }) {
  const modules = ["Define your ICP", "Research with evidence", "Drafts a person approves"];
  return (
    <div id={id} className="grid scroll-mt-24 gap-8 lg:grid-cols-[13rem_minmax(0,1fr)] lg:gap-12">
      <ol aria-label="Modules" className="hidden flex-col gap-3.5 pt-2 text-sm lg:flex">
        {modules.map((m, i) => (
          <li key={m} className={i === index ? "flex items-center gap-2 font-semibold text-primary" : "pl-3.5 text-muted-aa"}>
            {i === index ? <span aria-hidden className="size-1.5 rounded-full bg-secondary" /> : null}
            {String(i + 1).padStart(2, "0")} · {m}
          </li>
        ))}
      </ol>
      <div className="flex min-w-0 flex-col gap-8">
        <div className="flex max-w-3xl flex-col gap-3.5">
          <p className={`${EYEBROW} lg:hidden`}>Module {String(index + 1).padStart(2, "0")}</p>
          <h2 className={H2}>{title}</h2>
          <p className="text-[17px] leading-relaxed text-muted-aa">{text}</p>
        </div>
        <div className="rounded-[1.25rem] bg-tint p-4 sm:p-7">{children}</div>
      </div>
    </div>
  );
}

const PANEL = "rounded-2xl bg-card p-5 sm:p-6";

/* ---------- page ---------- */

export function LandingPage() {
  return (
    <div className="min-h-screen overflow-x-clip bg-background text-ink">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:rounded-control focus:bg-primary focus:px-4 focus:py-2 focus:text-white"
      >
        Skip to main content
      </a>
      <LandingNav />

      <main id="main" tabIndex={-1}>
        {/* HERO */}
        <section className="py-16 sm:py-24">
          <div className="mx-auto grid w-full max-w-6xl items-center gap-14 px-4 sm:px-8 lg:grid-cols-[minmax(0,0.95fr)_minmax(0,1.25fr)]">
            <div className="flex flex-col gap-7">
              <p className="inline-flex items-center gap-2 self-start rounded-full bg-lime-soft px-3 py-1.5 text-[13px] font-semibold text-primary">
                <span aria-hidden className="size-1.5 rounded-full bg-secondary" />
                Research-first prospecting
              </p>
              <h1 className="text-[2.5rem] leading-[1.03] font-semibold tracking-[-0.035em] text-primary sm:text-[3.25rem] xl:text-[4rem]">
                Know every prospect before you reach out
              </h1>
              <p className="max-w-[30rem] text-lg leading-relaxed text-muted-aa">
                StoolGTM turns your ideal customer profile and your own company lists into source-linked research, fit scores for each criterion and message
                drafts your team approves.
              </p>
              <div className="flex flex-col gap-3 sm:flex-row">
                <Link href="/sign-up" className={`${PILL} ${PILL_PRIMARY}`}>
                  Get started
                </Link>
                <a href="#how" className={`${PILL} ${PILL_SECONDARY}`}>
                  See how it works
                </a>
              </div>
              <ul className="flex flex-wrap gap-x-5 gap-y-2 text-sm text-muted-aa">
                <Tick>Nothing sends automatically</Tick>
                <Tick>Every finding has a source</Tick>
              </ul>
            </div>

            <HeroVisual />
          </div>
        </section>

        {/* RULES STRIP */}
        <section aria-label="Research rules" className="border-y border-line bg-card">
          <div className="mx-auto flex w-full max-w-6xl flex-wrap items-center justify-between gap-x-8 gap-y-3 px-4 py-6 sm:px-8">
            <p className="text-[13px] font-medium text-muted-aa">Built on rules you can trust</p>
            {RULES.map((r) => (
              <p key={r} className="text-[17px] font-semibold tracking-tight text-ink">
                {r}
              </p>
            ))}
          </div>
        </section>

        {/* PROBLEM */}
        <section className="py-20 sm:py-28">
          <div className="mx-auto flex w-full max-w-6xl flex-col gap-14 px-4 sm:px-8">
            <div className="grid items-end gap-6 lg:grid-cols-2 lg:gap-10">
              <SectionIntro eyebrow="The problem" title="Why most prospect lists go cold" />
              <p className="text-[17px] leading-relaxed text-muted-aa">
                Teams either spend hours researching each company by hand, or they buy data nobody can check and send messages that read like everyone else&apos;s.
              </p>
            </div>
            <ul className="grid gap-5 md:grid-cols-3">
              {PROBLEMS.map((p) => (
                <li key={p.title} className="flex flex-col gap-4 rounded-[1.125rem] border border-line bg-card p-7 transition-shadow hover:shadow-lift">
                  <IconTile icon={p.icon} size="lg" />
                  <h3 className="text-xl font-semibold text-primary">{p.title}</h3>
                  <p className="text-[15px] leading-relaxed text-muted-aa">{p.text}</p>
                </li>
              ))}
            </ul>
            <div className="flex flex-col justify-center gap-3 sm:flex-row">
              <Link href="/sign-up" className={`${PILL} ${PILL_PRIMARY}`}>
                Start with your ICP
              </Link>
              <a href="#how" className={`${PILL} ${PILL_SECONDARY}`}>
                See how it works
              </a>
            </div>
          </div>
        </section>

        {/* WORKFLOW CARDS */}
        <section id="features" className="scroll-mt-20 border-y border-line bg-card py-20 sm:py-28">
          <div className="mx-auto flex w-full max-w-6xl flex-col gap-14 px-4 sm:px-8">
            <SectionIntro
              center
              eyebrow="One workspace"
              title="One research assistant for your whole prospecting flow"
              text="From defining who you sell to, to a message ready for your review, every step lives in one place."
            />
            <ul className="grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
              <WorkflowCard title="ICP builder" text="Describe your business and get a structured profile you can edit section by section.">
                <p className="text-[11px] font-semibold text-ink">Ideal customer</p>
                {["Industry · Logistics SaaS", "Size · 50–500 staff", "Region · Europe"].map((t) => (
                  <p key={t} className="rounded-lg bg-card px-2.5 py-2 text-xs">
                    {t}
                  </p>
                ))}
              </WorkflowCard>
              <WorkflowCard title="Discover companies" text="Search by niche and country for real company websites, or import the lists you already have.">
                <p className="flex items-center gap-1.5 rounded-full bg-card px-3 py-2 text-xs text-muted-aa">
                  <Search aria-hidden className="size-3.5" />
                  Freight software, Germany
                </p>
                {["route-iq.de", "lastmile.io"].map((d) => (
                  <p key={d} className="flex justify-between rounded-lg bg-card px-2.5 py-2 text-xs">
                    <span>{d}</span>
                    <span className="font-semibold text-secondary">Add</span>
                  </p>
                ))}
              </WorkflowCard>
              <WorkflowCard title="Evidence & fit scores" text="Each ICP criterion gets its own score, backed by a quote and a link to the page it came from.">
                {[
                  ["Industry match", "Met", 92],
                  ["Team size", "Met", 66],
                  ["Region", "Unknown", 20],
                ].map(([label, value, width]) => (
                  <div key={label} className="flex flex-col gap-1.5">
                    <p className="flex justify-between text-xs">
                      <span>{label}</span>
                      <b className="font-semibold">{value}</b>
                    </p>
                    <span aria-hidden className="h-1.5 rounded-full bg-card">
                      <span className={`block h-1.5 rounded-full ${value === "Unknown" ? "bg-muted/50" : "bg-secondary"}`} style={{ width: `${width}%` }} />
                    </span>
                  </div>
                ))}
              </WorkflowCard>
              <WorkflowCard title="Drafts you approve" text="Messages are checked against the evidence, then wait for a person to approve them one at a time.">
                <p className="rounded-lg bg-card p-2.5 text-xs leading-relaxed text-ink">Hi Lena, I saw Northwind now runs three regional hubs…</p>
                <p aria-hidden className="flex gap-1.5">
                  <span className="flex-1 rounded-full bg-primary py-1.5 text-center text-[11px] font-semibold text-white">Approve</span>
                  <span className="flex-1 rounded-full bg-card py-1.5 text-center text-[11px] font-semibold">Edit</span>
                </p>
              </WorkflowCard>
            </ul>
          </div>
        </section>

        {/* DEEP DIVES */}
        <section aria-label="Product modules" className="py-20 sm:py-28">
          <div className="mx-auto flex w-full max-w-6xl flex-col gap-24 px-4 sm:px-8">
            <Module
              id="m1"
              index={0}
              title="Define who you sell to, precisely"
              text="Tell StoolGTM about your business and offers. It drafts an ideal customer profile with a clear niche, buyer roles and criteria, and you edit any section before it is used."
            >
              <div className="grid gap-4 md:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
                <div className={`${PANEL} flex flex-col gap-3.5`}>
                  <ol aria-label="ICP steps" className="flex flex-wrap gap-2 text-xs font-semibold">
                    {["Business", "Niche", "Criteria", "Review"].map((s, i) => (
                      <li key={s} className={`rounded-full px-3 py-1.5 ${i < 2 ? "bg-primary text-white" : "bg-line text-ink"}`}>
                        {i + 1} {s}
                      </li>
                    ))}
                  </ol>
                  <p className="text-[13px] text-muted-aa">Niche</p>
                  <p className="text-lg font-semibold text-primary">Route-planning software for mid-size freight carriers</p>
                  <p className="rounded-xl bg-warning-soft p-3 text-[13px] leading-normal text-warning">
                    Be specific: a narrow niche gives better searches and stronger fit scores.
                  </p>
                </div>
                <div className={`${PANEL} flex flex-col text-sm`}>
                  <p className="mb-2 font-semibold">Criteria</p>
                  {[
                    ["Operates own fleet", "Must have"],
                    ["50–500 employees", "Must have"],
                    ["Hiring dispatchers", "Signal"],
                    ["EU operations", "Nice to have"],
                  ].map(([c, w]) => (
                    <p key={c} className="flex justify-between gap-3 border-b border-line py-2.5 last:border-0">
                      <span>{c}</span>
                      <span className={`font-semibold ${w === "Must have" ? "text-primary" : "text-muted-aa"}`}>{w}</span>
                    </p>
                  ))}
                </div>
              </div>
            </Module>

            <Module
              id="m2"
              index={1}
              title="Research you can check, line by line"
              text="StoolGTM reads up to ten pages of each company's own website. Every finding keeps the quote and the link, and conflicting facts are flagged for you to resolve."
            >
              <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)]">
                <div className={`${PANEL} flex flex-col items-start gap-3.5`}>
                  <p className="text-[13px] text-muted-aa">Overall fit</p>
                  <p className="text-6xl leading-none font-semibold tracking-[-0.03em] text-primary">
                    88<span className="text-xl text-muted-aa">/100</span>
                  </p>
                  <p className="rounded-full bg-lime-soft px-2.5 py-1 text-xs font-semibold text-primary">Strong fit · 4 of 4 must-haves met</p>
                  <p className="text-[13px] text-muted-aa">Based on 7 pages from northwind-freight.com</p>
                </div>
                <div className={`${PANEL} flex flex-col gap-3`}>
                  <p className="text-sm font-semibold">Findings</p>
                  <Finding quote="“Our dispatch team plans 1,800 deliveries a day.”" source="/operations · Fleet size" />
                  <Finding quote="“Offices in Hamburg, Rotterdam and Lyon.”" source="/contact · EU operations" />
                  <div className="flex flex-col gap-1 rounded-xl bg-warning-soft p-3 text-warning">
                    <p className="flex items-center gap-1.5 text-[13px]">
                      <TriangleAlert aria-hidden className="size-4 shrink-0" />
                      Two pages give different team sizes (120 vs 200).
                    </p>
                    <p className="text-xs font-semibold">Conflict · resolve before scoring</p>
                  </div>
                </div>
              </div>
            </Module>

            <Module
              id="m3"
              index={2}
              title="Messages grounded in what you found"
              text="Drafts reference real findings and your offer. Each one is validated, then waits in a queue until someone on your team reads it and approves it."
            >
              <div className="grid gap-4 md:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
                <div className={`${PANEL} flex flex-col gap-3.5`}>
                  <p className="flex flex-wrap justify-between gap-2 text-[13px] text-muted-aa">
                    <span>To: Lena Fischer, Head of Operations</span>
                    <span className="font-semibold text-primary">Validated</span>
                  </p>
                  <p className="font-semibold text-primary">Planning 1,800 daily deliveries across three hubs</p>
                  <p className="text-sm leading-relaxed">
                    Hi Lena, your operations page mentions the dispatch team now plans 1,800 deliveries a day from Hamburg, Rotterdam and Lyon. We help carriers your
                    size cut re-planning time when routes change…
                  </p>
                  <p aria-hidden className="flex flex-wrap gap-2">
                    <span className={`${PILL} ${PILL_PRIMARY}`}>Approve draft</span>
                    <span className={`${PILL} ${PILL_SECONDARY}`}>Edit</span>
                  </p>
                </div>
                <div className={`${PANEL} flex flex-col gap-3 text-sm`}>
                  <p className="font-semibold">Checks passed</p>
                  <ul className="flex flex-col gap-3">
                    <Tick>Every fact links to a finding</Tick>
                    <Tick>Matches the selected offer</Tick>
                    <Tick>No guessed email address</Tick>
                    <Tick>Within length and tone rules</Tick>
                  </ul>
                </div>
              </div>
            </Module>
          </div>
        </section>

        {/* HOW IT WORKS */}
        <section id="how" className="scroll-mt-20 border-y border-line bg-card py-20 sm:py-28">
          <div className="mx-auto flex w-full max-w-6xl flex-col gap-14 px-4 sm:px-8">
            <SectionIntro center eyebrow="How it works" title="From profile to approved message in three steps" />
            <ol className="grid gap-5 md:grid-cols-3">
              {STEPS.map((s, i) => (
                <li key={s.title} className="flex flex-col gap-5 rounded-[1.125rem] border border-line bg-background p-4">
                  <span aria-hidden className="flex h-44 items-center justify-center rounded-xl bg-tint text-primary">
                    <s.icon className="size-14" strokeWidth={1.5} />
                  </span>
                  <div className="flex flex-col gap-2 px-2 pb-2">
                    <p className="text-[13px] font-semibold text-secondary">{String(i + 1).padStart(2, "0")}</p>
                    <h3 className="text-xl font-semibold text-primary">{s.title}</h3>
                    <p className="text-[15px] leading-relaxed text-muted-aa">{s.text}</p>
                  </div>
                </li>
              ))}
            </ol>
          </div>
        </section>

        {/* GUARDRAILS */}
        <section id="guardrails" className="scroll-mt-20 py-20 sm:py-28">
          <div className="mx-auto grid w-full max-w-6xl items-center gap-14 px-4 sm:px-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
            <div className="flex flex-col gap-5">
              <SectionIntro
                eyebrow="Guardrails"
                title="Built for teams that care how outreach is done"
                text="Speed should never cost you your reputation. StoolGTM follows strict research rules and keeps a person in charge of every message."
              />
              <div className="flex flex-col gap-3 sm:flex-row">
                <Link href="/sign-up" className={`${PILL} ${PILL_PRIMARY}`}>
                  Get started
                </Link>
                <a href="#faq" className={`${PILL} ${PILL_SECONDARY}`}>
                  Read the FAQ
                </a>
              </div>
            </div>
            <div className="flex flex-col gap-5">
              <p className="flex flex-wrap items-baseline gap-x-5 gap-y-2">
                <span className="text-[6rem] leading-[0.85] font-semibold tracking-[-0.06em] text-primary sm:text-[9rem] lg:text-[12.5rem]">0</span>
                <span className="max-w-60 text-lg leading-snug font-medium">messages sent without a person approving them</span>
              </p>
              <ul className="grid gap-3 sm:grid-cols-3">
                {GUARDRAILS.map((g) => (
                  <li key={g.title} className="flex flex-col gap-2.5 rounded-2xl border border-line bg-card p-5">
                    <g.icon aria-hidden className="size-5 text-primary" />
                    <p className="text-sm font-semibold">{g.title}</p>
                    <p className="text-[13px] leading-normal text-muted-aa">{g.text}</p>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </section>

        {/* FAQ */}
        <section id="faq" className="scroll-mt-20 border-t border-line bg-card py-20 sm:py-28">
          <div className="mx-auto grid w-full max-w-6xl gap-12 px-4 sm:px-8 lg:grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)]">
            <div className="flex flex-col items-start gap-5">
              <SectionIntro eyebrow="FAQ" title="Questions, answered" text="Can't find what you need? Create a free workspace and look around; nothing is ever sent without you." />
              <Link href="/sign-up" className={`${PILL} ${PILL_ACCENT}`}>
                Get started
              </Link>
            </div>
            <div>
              {FAQ.map((f, i) => (
                <details key={f.q} name="faq" open={i === 0} className="group border-b border-line py-4">
                  <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-4 text-[17px] font-semibold text-primary [&::-webkit-details-marker]:hidden">
                    {f.q}
                    <Plus aria-hidden className="size-5 shrink-0 transition-transform group-open:rotate-45" />
                  </summary>
                  <p className="mt-2 max-w-xl text-[15px] leading-relaxed text-muted-aa">{f.a}</p>
                </details>
              ))}
            </div>
          </div>
        </section>

        {/* CTA */}
        <section className="bg-card pb-20 sm:pb-28">
          <div className="mx-auto w-full max-w-6xl px-4 sm:px-8">
            <div className="relative flex flex-col gap-7 overflow-hidden rounded-[1.75rem] bg-primary px-6 py-14 text-white sm:px-14 sm:py-18">
              <span aria-hidden className="absolute -top-20 -right-20 size-90 rounded-full border-[3.75rem] border-white/5" />
              <h2 className="relative max-w-2xl text-[2.25rem] leading-[1.03] font-semibold tracking-[-0.035em] text-white sm:text-[3.5rem]">
                Start prospecting with <span className="text-accent">evidence</span>, not guesswork
              </h2>
              <p className="relative max-w-lg text-[17px] leading-relaxed text-white/80">
                Set up your first ICP in minutes and see researched, scored companies the same day.
              </p>
              <div className="relative flex flex-col gap-3 sm:flex-row">
                <Link href="/sign-up" className={`${PILL} ${PILL_ACCENT}`}>
                  Get started
                </Link>
                <Link href="/sign-in" className={`${PILL} border-white/30 text-white hover:border-white hover:text-white`}>
                  Sign in
                </Link>
              </div>
            </div>
          </div>
        </section>
      </main>

      {/* FOOTER */}
      <footer className="overflow-hidden bg-primary pt-16 text-white">
        <div className="mx-auto flex w-full max-w-6xl flex-col gap-12 px-4 sm:px-8">
          <div className="grid grid-cols-2 gap-8 md:grid-cols-[minmax(0,1.6fr)_repeat(3,minmax(0,1fr))]">
            <div className="col-span-2 flex flex-col gap-3 md:col-span-1">
              <p className="flex items-center gap-2.5 text-xl font-semibold tracking-tight">
                <LogoMark tone="light" />
                StoolGTM
              </p>
              <p className="max-w-xs text-sm leading-relaxed text-white/75">Research-first B2B prospecting. Evidence on every claim, a person on every message.</p>
            </div>
            <FooterCol title="Product" links={[["Features", "#features"], ["How it works", "#how"], ["Guardrails", "#guardrails"]]} />
            <FooterCol title="Account" links={[["Get started", "/sign-up"], ["Sign in", "/sign-in"], ["FAQ", "#faq"]]} />
            <div className="flex flex-col gap-3">
              <p className="text-sm font-semibold">Legal</p>
              <p className="text-sm text-white/75">Privacy (coming soon)</p>
              <p className="text-sm text-white/75">Terms (coming soon)</p>
            </div>
          </div>
          <div className="flex flex-col justify-between gap-3 border-t border-white/15 py-6 text-[13px] text-white/75 sm:flex-row">
            <p>© StoolGTM</p>
            <p>Made for agencies and B2B sales teams</p>
          </div>
        </div>
        <p aria-hidden className="-mb-3 text-center text-[4.5rem] leading-[0.78] font-bold tracking-[-0.06em] whitespace-nowrap text-white/5 sm:text-[9rem] lg:text-[16rem]">
          StoolGTM
        </p>
      </footer>
    </div>
  );
}

function WorkflowCard({ title, text, children }: { title: string; text: string; children: React.ReactNode }) {
  return (
    <li className="flex flex-col gap-5 rounded-[1.125rem] border border-line bg-background p-4 transition-shadow hover:shadow-lift">
      <div aria-hidden className="flex h-44 flex-col justify-center gap-2 rounded-xl bg-tint p-4">
        {children}
      </div>
      <div className="flex flex-col gap-2 px-2 pb-2">
        <h3 className="text-lg font-semibold text-primary">{title}</h3>
        <p className="text-sm leading-relaxed text-muted-aa">{text}</p>
      </div>
    </li>
  );
}

function Finding({ quote, source }: { quote: string; source: string }) {
  return (
    <div className="flex flex-col gap-1 rounded-xl bg-background p-3">
      <p className="text-[13px] leading-normal">{quote}</p>
      <p className="flex items-center gap-1 text-xs font-semibold text-secondary">
        <Link2 aria-hidden className="size-3.5" />
        {source}
      </p>
    </div>
  );
}

function FooterCol({ title, links }: { title: string; links: [string, string][] }) {
  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm font-semibold">{title}</p>
      {links.map(([label, href]) =>
        href.startsWith("/") ? (
          <Link key={label} href={href} className="text-sm text-white/75 no-underline hover:text-white">
            {label}
          </Link>
        ) : (
          <a key={label} href={href} className="text-sm text-white/75 no-underline hover:text-white">
            {label}
          </a>
        ),
      )}
    </div>
  );
}

function HeroVisual() {
  return (
    <figure className="relative m-0 rounded-[1.25rem] bg-tint p-3 sm:p-4.5">
      <div className="overflow-hidden rounded-2xl border border-line bg-card shadow-[0_24px_60px_-28px_rgb(6_78_59/0.35)]">
        <div className="flex h-10 items-center gap-1.5 border-b border-line px-3.5">
          <span aria-hidden className="size-2.5 rounded-full bg-line" />
          <span aria-hidden className="size-2.5 rounded-full bg-line" />
          <span aria-hidden className="size-2.5 rounded-full bg-line" />
          <span className="ml-3 truncate text-xs text-muted-aa">Companies · Logistics SaaS ICP</span>
        </div>
        <div className="grid sm:grid-cols-[9.5rem_minmax(0,1fr)]">
          <ul aria-hidden className="hidden flex-col gap-1 border-r border-line p-2.5 text-xs text-muted-aa sm:flex">
            {["Home", "ICP", "Discover", "Companies", "Offers", "Lists"].map((n) => (
              <li key={n} className={`rounded-lg px-2.5 py-1.5 ${n === "Companies" ? "bg-lime-soft font-semibold text-primary" : ""}`}>
                {n}
              </li>
            ))}
          </ul>
          <div className="flex min-w-0 flex-col gap-3 p-4">
            <p className="flex items-center justify-between gap-2">
              <span className="text-[15px] font-semibold text-primary">Researched companies</span>
              <span className="rounded-full bg-primary px-2.5 py-1 text-[11px] text-white">Sort by fit</span>
            </p>
            <table className="w-full table-fixed border-collapse text-[12.5px]">
              <caption className="sr-only">Sample researched companies</caption>
              <thead>
                <tr className="text-left text-[11px] text-muted-aa">
                  <th scope="col" className="w-[42%] pb-1 font-medium">Company</th>
                  <th scope="col" className="pb-1 font-medium">Fit score</th>
                  <th scope="col" className="hidden pb-1 font-medium xl:table-cell">Sources</th>
                  <th scope="col" className="hidden w-[26%] pb-1 font-medium sm:table-cell">Status</th>
                </tr>
              </thead>
              <tbody>
                {SAMPLE_ROWS.map((r) => (
                  <tr key={r.name} className="border-t border-line">
                    <td className="py-2.5 pr-2">
                      <span className="flex min-w-0 items-center gap-2">
                        <span aria-hidden className={`flex size-6 shrink-0 items-center justify-center rounded-md text-[11px] font-bold ${r.swatch}`}>
                          {r.initial}
                        </span>
                        <span className="truncate">{r.name}</span>
                      </span>
                    </td>
                    <td className="py-2.5 pr-2">
                      <span className="flex items-center gap-1.5">
                        <span aria-hidden className="h-1.5 flex-1 rounded-full bg-line">
                          <span className={`block h-1.5 rounded-full ${r.score >= 70 ? "bg-secondary" : "bg-muted/60"}`} style={{ width: `${r.score}%` }} />
                        </span>
                        <b className="font-semibold">{r.score}</b>
                      </span>
                    </td>
                    <td className="hidden py-2.5 xl:table-cell">{r.links} links</td>
                    <td className="hidden py-2.5 sm:table-cell">
                      <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap ${STATUS_TONE[r.tone]}`}>{r.status}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
      <div className="absolute -bottom-8 -left-9 hidden w-64 flex-col gap-2 rounded-2xl border border-line bg-card p-3.5 shadow-lift xl:flex">
        <p className="text-[11px] font-semibold tracking-wider text-muted-aa uppercase">Criterion · Fleet size</p>
        <p className="text-[13px] leading-snug">“We manage 240+ trucks across three regions.”</p>
        <p className="flex items-center gap-1.5 text-xs font-semibold text-secondary">
          <Link2 aria-hidden className="size-3.5" />
          northwind-freight.com/about
        </p>
      </div>
      <figcaption className="sr-only">Product preview with sample data</figcaption>
    </figure>
  );
}
