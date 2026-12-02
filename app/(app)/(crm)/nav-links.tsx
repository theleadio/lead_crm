"use client";

import Link from "next/link";
import { useState } from "react";
import { useSelectedLayoutSegment } from "next/navigation";
import {
  BarChart3,
  Building2,
  ChevronRight,
  ClipboardList,
  CreditCard,
  Globe,
  House,
  GraduationCap,
  Inbox,
  Kanban,
  LayoutDashboard,
  LibraryBig,
  Mail,
  MessagesSquare,
  Settings,
  Share2,
  SquareCheck,
  Users,
  Workflow,
  type LucideIcon,
} from "lucide-react";

// design.pen "Navigation": pill rows, 16px lucide icon + 13px label, the
// active row filled with the primary blue.
const ICONS: Record<string, LucideIcon> = {
  "/dashboard": LayoutDashboard,
  "/people": Users,
  "/companies": Building2,
  "/deals": Kanban,
  "/classes": GraduationCap,
  "/courses": LibraryBig,
  "/enrolments": ClipboardList,
  "/inbox": MessagesSquare,
  "/enquiries": Inbox,
  "/tasks": SquareCheck,
  "/reports/ads": BarChart3,
  "/website": Globe,
  "/home": House,
  "/email": Mail,
  "/social": Share2,
  "/sites": Globe,
  "/automations": Workflow,
  "/payments": CreditCard,
  "/settings": Settings,
};

type Item = { href: string; label: string; group?: string };

const GROUP_ORDER = [
  "Customers",
  "Programmes",
  "Support",
  "Marketing",
  "Sales",
  "Admin",
];

// The menu is grouped so it fits without scrolling: Dashboard on its own,
// then one collapsible section per area. The section holding the current
// page is always open; the others start closed and open on a click.
export function NavLinks({
  items,
  collapsed,
}: {
  items: Item[];
  collapsed: boolean;
}) {
  const segment = useSelectedLayoutSegment();
  const isActive = (href: string) => href.split("/")[1] === segment;
  const activeGroup = items.find((i) => isActive(i.href))?.group;
  const [open, setOpen] = useState<string[]>(activeGroup ? [activeGroup] : []);

  const link = (item: Item) => {
    const Icon = ICONS[item.href] ?? LayoutDashboard;
    // The segment is only the URL's first part and Reports links to
    // /reports/ads, so compare the href's first part.
    const active = isActive(item.href);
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
        className={`focus-visible:outline-lead-blue flex items-center gap-2.5 overflow-hidden rounded-full px-3 py-2 text-[13px] whitespace-nowrap focus-visible:outline-2 focus-visible:-outline-offset-2 ${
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
  };

  const top = items.filter((i) => !i.group);
  const groups = GROUP_ORDER.map((g) => ({
    name: g,
    items: items.filter((i) => i.group === g),
  })).filter((g) => g.items.length > 0);

  return (
    <nav className="space-y-0.5">
      {top.map(link)}
      {groups.map((g) => {
        const isOpen = g.name === activeGroup || open.includes(g.name);
        return (
          <div key={g.name} className="pt-1.5">
            <button
              type="button"
              aria-expanded={isOpen}
              onClick={() =>
                setOpen((o) =>
                  o.includes(g.name)
                    ? o.filter((x) => x !== g.name)
                    : [...o, g.name],
                )
              }
              title={g.name}
              className="text-on-charcoal/70 hover:text-on-charcoal focus-visible:outline-lead-blue flex w-full items-center gap-1 overflow-hidden rounded-full px-3 py-1 text-[11px] font-semibold tracking-wide whitespace-nowrap uppercase focus-visible:outline-2 focus-visible:-outline-offset-2"
            >
              <ChevronRight
                aria-hidden="true"
                className={`size-3 shrink-0 transition-transform ${isOpen ? "rotate-90" : ""}`}
              />
              <span
                className={collapsed ? "opacity-0" : "opacity-0 md:opacity-100"}
              >
                {g.name}
              </span>
            </button>
            {isOpen && <div className="space-y-0.5">{g.items.map(link)}</div>}
          </div>
        );
      })}
    </nav>
  );
}
