"use client";

import { usePathname } from "next/navigation";
import { useState } from "react";

// Menu numbers that clear once the person opens the screen: Payments counts
// payments new since the last visit (lib/sales/payments/seen.ts), so opening
// /payments makes them seen. The layout is not rendered again on a click
// between screens, so its number would otherwise stay until a reload. A new
// number from the server (after a reload) shows again.
const CLEAR_ON_VISIT = ["/payments"];

export function useNavCounts<T extends { href: string; count?: number }>(
  items: T[],
): T[] {
  const pathname = usePathname();
  const [cleared, setCleared] = useState<Record<string, number>>({});
  const here = CLEAR_ON_VISIT.find((h) => pathname === h);
  const n = here ? (items.find((i) => i.href === here)?.count ?? 0) : 0;
  if (here && n && cleared[here] !== n) setCleared({ ...cleared, [here]: n });
  return items.map((i) =>
    i.count && cleared[i.href] === i.count ? { ...i, count: 0 } : i,
  );
}
