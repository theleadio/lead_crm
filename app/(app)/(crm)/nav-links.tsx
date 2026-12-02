"use client";

import Link from "next/link";
import { useSelectedLayoutSegment } from "next/navigation";
import {
  Building2,
  CircleHelp,
  Inbox,
  Kanban,
  LayoutDashboard,
  MessagesSquare,
  SquareCheck,
  Users,
  type LucideIcon,
} from "lucide-react";

// design.pen "Navigation": pill rows, 16px lucide icon + 13px label, the
// active row filled with the primary blue. Only the daily pages live here;
// Programmes and Marketing are dropdowns in the top bar (top-nav.tsx) and
// Reports and Settings sit in the account menu.
const ICONS: Record<string, LucideIcon> = {
  "/dashboard": LayoutDashboard,
  "/people": Users,
  "/companies": Building2,
  "/deals": Kanban,
  "/inbox": MessagesSquare,
  "/enquiries": Inbox,
  "/tasks": SquareCheck,
};

export function NavLinks({
  items,
  collapsed,
}: {
  items: { href: string; label: string }[];
  collapsed: boolean;
}) {
  const segment = useSelectedLayoutSegment();

  return (
    <nav aria-label="Main" className="space-y-0.5">
      {items.map((item) => {
        const Icon = ICONS[item.href] ?? CircleHelp;
        const active = item.href.split("/")[1] === segment;
        return (
          <Link
            key={item.href}
            href={item.href}
            // Every CRM page is dynamic and reads the database. Prefetching all
            // sidebar links on each load started a serverless function for each,
            // which exhausted Supabase's connection pool and made pages 500.
            prefetch={false}
            aria-current={active ? "page" : undefined}
            title={item.label}
            // Fixed left padding keeps each icon centred in the 40px rail and still
            // while the sidebar opens or closes; the label is clipped, not moved.
            className={`focus-visible:outline-lead-blue flex items-center gap-2.5 overflow-hidden rounded-full px-3 py-2 text-[13px] whitespace-nowrap transition-colors duration-150 focus-visible:outline-2 focus-visible:-outline-offset-2 ${
              active
                ? "bg-lead-blue text-on-blue font-semibold"
                : "text-on-charcoal hover:bg-charcoal-raised hover:text-white"
            }`}
          >
            <Icon aria-hidden="true" className="size-4 shrink-0" />
            <span
              className={`transition-opacity duration-150 motion-reduce:transition-none ${
                collapsed ? "opacity-0" : "opacity-0 md:opacity-100"
              }`}
            >
              {item.label}
            </span>
          </Link>
        );
      })}
    </nav>
  );
}
