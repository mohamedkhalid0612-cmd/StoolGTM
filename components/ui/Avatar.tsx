import { cx } from "@/lib/ui/cx";

/**
 * Letter circle: the first two letters of an email, as on the account button (shell board row 9, App frame choice 4 A) and
 * on member cards (Members choice I1). Decoration only (`aria-hidden`): the button or the card around it carries the name.
 *
 *   <Avatar email="asha@acme.example" />                  44 px, jade ring (the top bar account button)
 *   <Avatar email={m.email} size="lg" ring={false} />     48 px (the account menu), 40 px with size="sm"
 */
const SIZES = { sm: "size-10 text-[13px]", md: "size-11 text-sm", lg: "size-12 text-[15px]" } as const;

export function avatarLetters(email: string): string {
  return email.slice(0, 2).toUpperCase();
}

export function Avatar({ email, size = "md", ring = size === "md", className }: { email: string; size?: keyof typeof SIZES; ring?: boolean; className?: string }) {
  return (
    <span
      aria-hidden
      className={cx(
        "inline-flex shrink-0 items-center justify-center rounded-full bg-accent-soft font-bold text-brand select-none",
        SIZES[size],
        ring && "shadow-[0_0_0_2px_var(--p-surface),0_0_0_4px_var(--p-accent)]",
        className,
      )}
    >
      {avatarLetters(email)}
    </span>
  );
}
