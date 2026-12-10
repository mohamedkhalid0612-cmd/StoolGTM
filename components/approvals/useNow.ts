"use client";

import { useEffect, useState } from "react";

/** The current time in milliseconds, refreshed every `intervalMs` (waiting times such as "2 h" stay true while the page is open). */
export function useNow(intervalMs = 60_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(t);
  }, [intervalMs]);
  return now;
}
