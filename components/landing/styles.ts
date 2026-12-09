/**
 * Shared class strings of the landing page (CR-012 landing board). Tokens only: no raw colour anywhere in this folder.
 * Buttons have 14 px corners and are at least 44 px tall, as on the app's boards.
 */
export const BTN =
  "inline-flex min-h-11 items-center justify-center gap-2 rounded-[14px] px-[18px] text-sm font-semibold whitespace-nowrap no-underline transition-colors";
/** Dark brand button ("Get started" in the hero). */
export const BTN_PRIMARY = "bg-brand text-on-brand hover:bg-brand-strong hover:text-on-brand";
/** Jade button (one per card on a white or dark card: FAQ and final call to action). Ink on jade is 6.87:1. */
export const BTN_ACCENT = "bg-accent text-on-accent hover:bg-accent-strong hover:text-on-accent";
/** Grey button ("See how it works"). */
export const BTN_SECONDARY = "bg-surface-sunken text-ink hover:bg-[color-mix(in_srgb,var(--p-surface-sunken)_70%,var(--p-line-strong))] hover:text-ink";
/** White button for dark cards (the final call to action's "Sign in"). */
export const BTN_ON_BRAND = "bg-on-brand text-brand hover:bg-surface-sunken hover:text-brand";

/** Heading scale: the hero heading keeps today's size (40, 52 and 64 px); section headings are 30 px on phones and 40 px from 768 px. */
export const H1 = "m-0 text-[2.5rem] leading-[1.05] font-medium tracking-[-0.035em] text-brand text-balance sm:text-[3.25rem] xl:text-[4rem] xl:leading-[1.03]";
export const H2 = "m-0 text-[1.875rem] leading-[1.1] font-medium tracking-[-0.03em] text-brand text-balance md:text-[2.5rem]";
export const H3 = "m-0 text-xl leading-tight font-medium tracking-[-0.01em] text-brand";
export const H3_SM = "m-0 text-lg leading-tight font-medium tracking-[-0.01em] text-brand";
/** Section label in small capitals (approved label style). */
export const EYEBROW = "m-0 text-xs font-semibold tracking-[0.06em] text-ink-muted uppercase";
export const P = "m-0 text-[15px] leading-[1.55] text-ink-muted text-pretty";
export const P_LG = "m-0 text-base leading-[1.55] text-ink-muted text-pretty md:text-[17px]";
export const P_SM = "m-0 text-sm leading-[1.55] text-ink-muted text-pretty";

/** A white bento card (same corners, edge and shadow as BentoCard). */
export const CARD = "relative flex min-w-0 flex-col gap-3.5 rounded-card bg-surface p-5 text-ink shadow-card sm:p-6";
/** A grey, flat card (the sample card of a module). */
export const CARD_SUNKEN = "relative flex min-w-0 flex-col gap-3.5 rounded-card bg-surface-sunken p-5 text-ink sm:p-6";
