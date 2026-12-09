import { BentoSkeleton } from "@/components/ui/BentoSkeleton";

/**
 * Shown inside the app frame while the next page opens (shell board row 14): the top bar stays, a "Loading…" status line
 * with a spinner, then pale cards in the bento layout.
 */
export default function AppLoading() {
  return <BentoSkeleton />;
}
