"use client";

import { useCallback, useMemo, useSyncExternalStore } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { localToday, parseRangeParams, viewerTimeZone, writeRangeParams, type DateRangeState } from "@/lib/ui/date-range";

/** True while the media query matches. False on the server and until the browser answers. */
export function useMediaQuery(query: string): boolean {
  const subscribe = useCallback(
    (onChange: () => void) => {
      const mq = window.matchMedia(query);
      mq.addEventListener("change", onChange);
      return () => mq.removeEventListener("change", onChange);
    },
    [query],
  );
  return useSyncExternalStore(subscribe, () => window.matchMedia(query).matches, () => false);
}

/** True below 768 px (the phone layout of the Home board). */
export const useIsPhone = (): boolean => useMediaQuery("(max-width: 767.98px)");

const never = () => () => undefined;
/** Checks the date once a minute, so a page left open past midnight moves on. */
const everyMinute = (onChange: () => void) => {
  const id = window.setInterval(onChange, 60_000);
  return () => window.clearInterval(id);
};

export interface HomeRange {
  /** The viewer's time zone and today's date there. Both are null on the server and in the first paint (a date is a browser fact). */
  tz: string | null;
  today: string | null;
  /** The range from the page address, or the default (last 30 days against the 30 days before, by day). Null until `today` is known. */
  state: DateRangeState | null;
  /** Writes the range into the page address; the page's other parameters stay. */
  update: (patch: Partial<DateRangeState>) => void;
}

/**
 * The Home date range lives in the page address (kickoff decision 5): `?from=&to=&compare=&group=`. Reading it needs the Suspense
 * boundary of the page (`useSearchParams`). "Today" is the viewer's own calendar day, so it is only known in the browser.
 */
export function useHomeRange(): HomeRange {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const tz = useSyncExternalStore(never, viewerTimeZone, () => null);
  const today = useSyncExternalStore(everyMinute, () => localToday(viewerTimeZone()), () => null);
  const query = params.toString();
  const state = useMemo(() => (today ? parseRangeParams(new URLSearchParams(query), today) : null), [query, today]);

  const update = useCallback(
    (patch: Partial<DateRangeState>) => {
      if (!state) return;
      const next = writeRangeParams(query, { ...state, ...patch });
      router.replace(`${pathname}?${next.toString()}`, { scroll: false });
    },
    [state, query, pathname, router],
  );

  return { tz, today, state, update };
}
