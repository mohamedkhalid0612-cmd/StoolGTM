import Link from "next/link";
import { Check, Clock, Layers, PenLine, Plus, Search, ShieldCheck, Target, type LucideIcon } from "lucide-react";
import { cx } from "@/lib/ui/cx";
import { LogoMark } from "@/components/shell/Wordmark";
import { LandingNav } from "./LandingNav";
import { HeroSample } from "./HeroSample";
import { FeatureCards, ModuleSamples } from "./Samples";
import { SectionCard, TickList } from "./parts";
import { BTN, BTN_ACCENT, BTN_ON_BRAND, BTN_PRIMARY, BTN_SECONDARY, EYEBROW, H1, H2, H3, P, P_LG, P_SM } from "./styles";

/**
 * The public landing page (CR-012 landing board; every word is the approved copy of design-direction.md P-15, the FAQ is
 * unchanged). Server-rendered and static: the only client code is the bar's Menu (LandingNav). The page is the same for
 * everyone, signed in or not (choice G1), calls no API and shows no logos, statistics or testimonials (choice X1).
 * Sections are bento cards on the canvas: 16 px between cards, 40 px between sections (28 px on phones).
 */

/* ---------- content ---------- */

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

/* ---------- small building blocks ---------- */

function IconTile({ icon: Icon }: { icon: LucideIcon }) {
  return (
    <span aria-hidden className="flex size-12 shrink-0 items-center justify-center rounded-[14px] bg-accent-soft text-brand">
      <Icon className="size-[22px]" strokeWidth={1.8} />
    </span>
  );
}

/** A section's intro card: label, heading and optional text; centred when it spans the row. */
function IntroCard({ eyebrow, title, text, center = false, children }: { eyebrow: string; title: string; text?: string; center?: boolean; children?: React.ReactNode }) {
  return (
    <SectionCard className={cx("justify-center gap-4", center && "items-center py-8 text-center sm:py-10")}>
      <p className={EYEBROW}>{eyebrow}</p>
      <h2 className={cx(H2, center && "max-w-[760px]")}>{title}</h2>
      {text ? <p className={cx(P_LG, center && "max-w-[640px]")}>{text}</p> : null}
      {children}
    </SectionCard>
  );
}

/** A 12-column row of the bento (one column on phones, six from 768 px, twelve from 1,280 px), like BentoGrid. */
const ROW = "grid grid-cols-1 gap-4 md:grid-cols-6 xl:grid-cols-12";

function GetStartedLinks({ secondary }: { secondary: { href: string; label: string } }) {
  return (
    <div className="flex flex-col gap-2.5 sm:flex-row sm:flex-wrap">
      <Link href="/sign-up" className={cx(BTN, BTN_PRIMARY)}>
        Get started
      </Link>
      <a href={secondary.href} className={cx(BTN, BTN_SECONDARY)}>
        {secondary.label}
      </a>
    </div>
  );
}

function FooterCol({ title, links }: { title: string; links: [string, string][] }) {
  return (
    <div className="flex flex-col">
      <b className="mb-1 text-sm font-semibold">{title}</b>
      {links.map(([label, href]) => {
        const cls = "flex min-h-11 items-center text-sm text-on-brand/80 no-underline hover:text-on-brand";
        return href.startsWith("/") ? (
          <Link key={label} href={href} className={cls}>
            {label}
          </Link>
        ) : (
          <a key={label} href={href} className={cls}>
            {label}
          </a>
        );
      })}
    </div>
  );
}

/* ---------- page ---------- */

export function LandingPage() {
  return (
    <div className="min-h-screen overflow-x-clip bg-canvas text-ink">
      <LandingNav />

      <main id="main" tabIndex={-1} className="mx-auto flex w-full max-w-[90rem] flex-col gap-7 px-4 pt-2 pb-8 sm:gap-10 sm:px-6 sm:pt-4 sm:pb-12">
        {/* HERO: the text card, the "Sample data" mini bento and the rules card (5 + 7 of 12 columns from 1,024 px) */}
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12 lg:grid-rows-[1fr_auto]">
          <SectionCard className="justify-center gap-[22px] sm:gap-7 lg:col-span-5 lg:col-start-1 lg:row-start-1">
            <p className="m-0 inline-flex min-h-8 items-center gap-2 self-start rounded-full bg-accent-soft px-3 text-[13px] font-[650] text-brand">
              <span aria-hidden className="size-[7px] rounded-full bg-accent-strong" />
              Research-first prospecting
            </p>
            <h1 className={H1}>Know every prospect before you reach out</h1>
            <p className="m-0 max-w-[480px] text-base leading-[1.55] text-ink-muted text-pretty sm:text-lg">
              StoolGTM turns your ideal customer profile and your own company lists into source-linked research, fit scores for each criterion and message drafts your
              team approves.
            </p>
            <div className="flex flex-col gap-2.5 sm:flex-row sm:flex-wrap">
              <Link href="/sign-up" className={cx(BTN, BTN_PRIMARY, "max-sm:w-full")}>
                Get started
              </Link>
              <a href="#how" className={cx(BTN, BTN_SECONDARY, "max-sm:w-full")}>
                See how it works
              </a>
            </div>
            <TickList items={["Nothing sends automatically", "Every finding has a source"]} className="flex-wrap gap-x-[22px] gap-y-2 text-sm text-ink-muted" itemClassName="items-center" />
          </SectionCard>

          <HeroSample className="lg:col-span-7 lg:col-start-6 lg:row-span-2 lg:row-start-1" />

          <SectionCard
            aria-label="Research rules"
            className="gap-3.5 md:flex-row md:flex-wrap md:items-center md:gap-x-8 md:gap-y-4 lg:col-span-5 lg:col-start-1 lg:row-start-2 lg:flex-col lg:flex-nowrap lg:items-stretch"
          >
            <p className="m-0 text-[13px] font-medium text-ink-muted">Built on rules you can trust</p>
            <ul className="m-0 flex list-none flex-col gap-2.5 p-0 text-base font-semibold tracking-[-0.01em] text-ink md:flex-1 md:flex-row md:flex-wrap md:justify-between md:gap-x-7 md:gap-y-3 md:text-[17px] lg:grid lg:flex-none lg:grid-cols-2 lg:gap-x-4">
              {RULES.map((r) => (
                <li key={r} className="flex items-center gap-2">
                  <Check aria-hidden className="size-4 shrink-0 text-success" strokeWidth={2.6} />
                  {r}
                </li>
              ))}
            </ul>
          </SectionCard>
        </div>

        {/* PROBLEM */}
        <div className={cx(ROW, "md:grid-cols-6")}>
          <SectionCard className="justify-center md:col-span-6 xl:col-span-12">
            <div className="grid items-end gap-4 py-1 md:grid-cols-2 md:gap-12">
              <div className="flex flex-col gap-4">
                <p className={EYEBROW}>The problem</p>
                <h2 className={H2}>Why most prospect lists go cold</h2>
              </div>
              <p className={P_LG}>
                Teams either spend hours researching each company by hand, or they buy data nobody can check and send messages that read like everyone else&apos;s.
              </p>
            </div>
          </SectionCard>
          <ul className="m-0 grid list-none grid-cols-1 gap-4 p-0 md:col-span-6 md:grid-cols-3 xl:col-span-12">
            {PROBLEMS.map((p) => (
              <SectionCard as="li" key={p.title} className="gap-3.5">
                <IconTile icon={p.icon} />
                <h3 className={H3}>{p.title}</h3>
                <p className={P}>{p.text}</p>
              </SectionCard>
            ))}
          </ul>
          <SectionCard className="flex-row flex-wrap justify-center gap-2.5 max-sm:flex-col md:col-span-6 xl:col-span-12">
            <Link href="/sign-up" className={cx(BTN, BTN_PRIMARY)}>
              Start with your ICP
            </Link>
            <a href="#how" className={cx(BTN, BTN_SECONDARY)}>
              See how it works
            </a>
          </SectionCard>
        </div>

        {/* FEATURES */}
        <section id="features" className="flex flex-col gap-4">
          <IntroCard
            center
            eyebrow="One workspace"
            title="One research assistant for your whole prospecting flow"
            text="From defining who you sell to, to a message ready for your review, every step lives in one place."
          />
          <FeatureCards />
        </section>

        {/* MODULES 01 to 03 */}
        <ModuleSamples />

        {/* HOW IT WORKS */}
        <section id="how" className="flex flex-col gap-4">
          <IntroCard center eyebrow="How it works" title="From profile to approved message in three steps" />
          <ol className="m-0 grid list-none grid-cols-1 gap-4 p-0 md:grid-cols-3">
            {STEPS.map((s, i) => (
              <SectionCard as="li" key={s.title} className="gap-[18px]">
                <span aria-hidden className="flex h-32 items-center justify-center rounded-2xl bg-surface-sunken text-brand sm:h-[168px]">
                  <s.icon className="size-14" strokeWidth={1.5} />
                </span>
                <div className="flex flex-col gap-2">
                  <p className="m-0 text-[13px] font-[650] tracking-[0.04em] text-ink-muted">{String(i + 1).padStart(2, "0")}</p>
                  <h3 className={H3}>{s.title}</h3>
                  <p className={P}>{s.text}</p>
                </div>
              </SectionCard>
            ))}
          </ol>
        </section>

        {/* GUARDRAILS */}
        <section id="guardrails" className={ROW}>
          <SectionCard className="justify-center gap-4 md:col-span-6 xl:col-span-5">
            <p className={EYEBROW}>Guardrails</p>
            <h2 className={H2}>Built for teams that care how outreach is done</h2>
            <p className={P_LG}>Speed should never cost you your reputation. StoolGTM follows strict research rules and keeps a person in charge of every message.</p>
            <GetStartedLinks secondary={{ href: "#faq", label: "Read the FAQ" }} />
          </SectionCard>
          <div className="flex min-w-0 flex-col gap-4 md:col-span-6 xl:col-span-7">
            <SectionCard className="justify-center">
              <p className="m-0 flex flex-wrap items-end gap-x-7 gap-y-2">
                {/* The big 0 is a rule of the product, not a measured figure (choice Z1): no label, no source. */}
                <b className="text-[6.5rem] leading-[0.8] font-medium tracking-[-0.06em] text-brand tabular-nums sm:text-[10.5rem]">0</b>
                <span className="max-w-[260px] pb-1.5 text-[17px] leading-[1.3] font-medium text-ink sm:text-xl">messages sent without a person approving them</span>
              </p>
            </SectionCard>
            <ul className="m-0 grid list-none grid-cols-1 gap-4 p-0 md:grid-cols-3">
              {GUARDRAILS.map((g) => (
                <SectionCard as="li" key={g.title} className="gap-2">
                  <g.icon aria-hidden className="size-5 text-brand" strokeWidth={1.8} />
                  <p className="m-0 text-[15px] font-semibold text-ink">{g.title}</p>
                  <p className={P_SM}>{g.text}</p>
                </SectionCard>
              ))}
            </ul>
          </div>
        </section>

        {/* FAQ */}
        <section id="faq" className={ROW}>
          <SectionCard className="justify-center gap-4 md:col-span-6 xl:col-span-5">
            <p className={EYEBROW}>FAQ</p>
            <h2 className={H2}>Questions, answered</h2>
            <p className={P_LG}>Can&apos;t find what you need? Create a free workspace and look around; nothing is ever sent without you.</p>
            <div className="flex flex-col sm:flex-row">
              <Link href="/sign-up" className={cx(BTN, BTN_ACCENT)}>
                Get started
              </Link>
            </div>
          </SectionCard>
          <SectionCard className="gap-0 py-1.5 sm:py-3 md:col-span-6 xl:col-span-7">
            {FAQ.map((f, i) => (
              <details key={f.q} name="faq" open={i === 0} className="group border-t border-line first:border-t-0">
                <summary className="flex min-h-[60px] cursor-pointer list-none items-center justify-between gap-4 text-base leading-[1.35] font-semibold text-brand sm:min-h-16 sm:text-[17px] [&::-webkit-details-marker]:hidden">
                  <span>{f.q}</span>
                  <span aria-hidden className="-mr-2.5 inline-flex size-11 shrink-0 items-center justify-center">
                    <Plus className="size-5 transition-transform group-open:rotate-45" />
                  </span>
                </summary>
                <p className="m-0 -mt-1.5 mb-5 max-w-[620px] text-[15px] leading-[1.6] text-ink-muted">{f.a}</p>
              </details>
            ))}
          </SectionCard>
        </section>

        {/* FINAL CALL TO ACTION: the brand colour with its faint ring (choice C1); "evidence" white with a jade underline (E1) */}
        <section className="on-dark relative isolate overflow-hidden rounded-card bg-brand p-5 text-on-brand shadow-[0_16px_40px_-20px_color-mix(in_srgb,var(--p-brand)_60%,transparent)] sm:p-6">
          <span
            aria-hidden
            className="pointer-events-none absolute -z-10 -top-[80px] -right-[120px] size-[260px] rounded-full border-[44px] border-on-brand/6 sm:-top-[100px] sm:-right-[100px] sm:size-[380px] sm:border-[62px]"
          />
          <div className="relative flex flex-col gap-[18px] pt-3 pb-1 sm:gap-6 sm:px-6 sm:py-8">
            <h2 className="m-0 max-w-[740px] text-[2.125rem] leading-[1.08] font-medium tracking-[-0.035em] text-on-brand text-balance sm:text-[3.5rem] sm:leading-[1.04]">
              Start prospecting with <span className="underline decoration-accent decoration-[0.09em] underline-offset-[0.12em]">evidence</span>, not guesswork
            </h2>
            <p className="m-0 max-w-[540px] text-base leading-[1.55] text-on-brand/84 text-pretty sm:text-[17px]">
              Set up your first ICP in minutes and see researched, scored companies the same day.
            </p>
            <div className="flex flex-col gap-2.5 sm:flex-row">
              <Link href="/sign-up" className={cx(BTN, BTN_ACCENT)}>
                Get started
              </Link>
              <Link href="/sign-in" className={cx(BTN, BTN_ON_BRAND)}>
                Sign in
              </Link>
            </div>
          </div>
        </section>
      </main>

      {/* FOOTER: the brand colour, the faint StoolGTM watermark, "Privacy (coming soon)" and "Terms (coming soon)" as plain text (choice FT1) */}
      <footer className="on-dark flex flex-col gap-6 overflow-hidden bg-brand px-4 pt-9 text-on-brand sm:gap-8 sm:px-6 sm:pt-14">
        <div className="mx-auto flex w-full max-w-[90rem] flex-col gap-6 sm:gap-8">
          <div className="grid grid-cols-2 gap-x-4 gap-y-6 md:grid-cols-[minmax(0,1.6fr)_repeat(3,minmax(0,1fr))] md:gap-8">
            <div className="col-span-2 flex flex-col gap-3 md:col-span-1">
              <p className="m-0 flex items-center gap-2.5 text-xl font-semibold tracking-[-0.02em]">
                <LogoMark tone="light" />
                StoolGTM
              </p>
              <p className="m-0 max-w-[320px] text-sm leading-[1.55] text-on-brand/80">Research-first B2B prospecting. Evidence on every claim, a person on every message.</p>
            </div>
            <FooterCol
              title="Product"
              links={[
                ["Features", "#features"],
                ["How it works", "#how"],
                ["Guardrails", "#guardrails"],
              ]}
            />
            <FooterCol
              title="Account"
              links={[
                ["Get started", "/sign-up"],
                ["Sign in", "/sign-in"],
                ["FAQ", "#faq"],
              ]}
            />
            <div className="flex flex-col">
              <b className="mb-1 text-sm font-semibold">Legal</b>
              <span className="flex min-h-11 items-center text-sm leading-[1.4] text-on-brand/80">Privacy (coming soon)</span>
              <span className="flex min-h-11 items-center text-sm leading-[1.4] text-on-brand/80">Terms (coming soon)</span>
            </div>
          </div>
          <div className="flex flex-wrap justify-between gap-x-4 gap-y-2 border-t border-on-brand/18 py-[18px] text-[13px] text-on-brand/80">
            <p className="m-0">© StoolGTM</p>
            <p className="m-0">Made for agencies and B2B sales teams</p>
          </div>
        </div>
        {/*
          The faint watermark is decoration only. Its letters are drawn as generated content (not a text node), so there is
          no giant low-contrast text for an accessibility checker to measure; screen readers skip it (aria-hidden).
        */}
        <p
          aria-hidden
          className="m-0 -mt-1.5 -mb-2 text-center text-[min(15.625rem,17.6vw)] leading-[0.78] font-bold tracking-[-0.06em] whitespace-nowrap text-on-brand/6 select-none after:content-['StoolGTM'] sm:-mt-2 sm:-mb-[26px]"
        />
      </footer>
    </div>
  );
}
