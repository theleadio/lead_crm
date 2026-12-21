"use client";

import { useState, type ReactNode } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";

// Home panels show two rows of three cards; the arrows step through the rest
// (Zixuan, 21 Dec 2026).
export const CARDS_PER_PAGE = 6;

export function CardPager({
  heading,
  link,
  cards,
  what,
}: {
  heading: ReactNode;
  link: ReactNode;
  cards: ReactNode[];
  // Plural noun for the arrow labels, e.g. "classes".
  what: string;
}) {
  const [page, setPage] = useState(0);
  const pages = Math.max(1, Math.ceil(cards.length / CARDS_PER_PAGE));
  // A shorter list after a refresh must not leave us past the end.
  const at = Math.min(page, pages - 1);
  const first = at * CARDS_PER_PAGE;
  const shown = cards.slice(first, first + CARDS_PER_PAGE);

  return (
    <>
      <header className="flex flex-wrap items-center justify-between gap-3">
        {heading}
        <div className="flex items-center gap-3">
          {pages > 1 && (
            <div className="flex items-center gap-1.5">
              <span className="text-ink-muted text-[13px] tabular-nums">
                {first + 1}–{first + shown.length} of {cards.length}
              </span>
              <Button
                variant="outline"
                size="icon-sm"
                aria-label={`Earlier ${what}`}
                disabled={at === 0}
                onClick={() => setPage(at - 1)}
              >
                <ChevronLeft aria-hidden="true" />
              </Button>
              <Button
                variant="outline"
                size="icon-sm"
                aria-label={`Later ${what}`}
                disabled={at === pages - 1}
                onClick={() => setPage(at + 1)}
              >
                <ChevronRight aria-hidden="true" />
              </Button>
            </div>
          )}
          {link}
        </div>
      </header>
      <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {shown.map((card, i) => (
          <li key={first + i}>{card}</li>
        ))}
      </ul>
    </>
  );
}
