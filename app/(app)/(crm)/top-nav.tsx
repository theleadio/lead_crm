"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { ChevronDown } from "lucide-react";
import { DropdownMenu } from "radix-ui";
import { useNavCounts } from "./nav-counts";

type Item = { href: string; label: string; count?: number };

// A red number: something here is waiting for a person.
function Badge({ n }: { n?: number }) {
  if (!n) return null;
  return (
    <span className="bg-danger ml-1.5 inline-flex min-w-5 items-center justify-center rounded-full px-1.5 text-[11px] leading-5 font-semibold text-white">
      <span aria-hidden="true">{n > 99 ? "99+" : n}</span>
      <span className="sr-only">{n} need attention</span>
    </span>
  );
}

// The less-used areas, as dropdowns in the top bar. A group with a single
// visible item is shown as a plain link: a dropdown of one is a wasted click.
export function TopNav({
  groups: groupsIn,
}: {
  groups: { name: string; items: Item[] }[];
}) {
  const pathname = usePathname();
  const counted = useNavCounts(groupsIn.flatMap((g) => g.items));
  const groups = groupsIn.map((g) => ({
    ...g,
    items: g.items.map((i) => counted.find((c) => c.href === i.href) ?? i),
  }));
  const inGroup = (items: Item[]) =>
    items.some((i) => pathname === i.href || pathname.startsWith(`${i.href}/`));
  const trigger = (active: boolean) =>
    `flex h-9 shrink-0 cursor-pointer items-center gap-1 rounded-full px-3 text-[13px] font-medium whitespace-nowrap transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring ${
      active
        ? "bg-blue-soft text-lead-blue"
        : "text-ink-muted hover:bg-surface-sunken hover:text-ink"
    }`;

  return (
    <nav aria-label="More" className="flex items-center gap-1">
      {groups.map((g) =>
        g.items.length === 1 ? (
          <Link
            key={g.name}
            href={g.items[0].href}
            prefetch={false}
            aria-current={inGroup(g.items) ? "page" : undefined}
            className={trigger(inGroup(g.items))}
          >
            {g.items[0].label}
            <Badge n={g.items[0].count} />
          </Link>
        ) : (
          <DropdownMenu.Root key={g.name}>
            <DropdownMenu.Trigger
              className={trigger(inGroup(g.items))}
              aria-current={inGroup(g.items) ? "true" : undefined}
            >
              {g.name}
              <Badge n={g.items.reduce((t, i) => t + (i.count ?? 0), 0)} />
              <ChevronDown aria-hidden="true" className="size-4" />
            </DropdownMenu.Trigger>
            <DropdownMenu.Portal>
              <DropdownMenu.Content
                align="start"
                sideOffset={8}
                className="border-line-strong bg-surface-raised text-ink data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95 z-50 min-w-52 rounded-md border p-1.5 duration-150 motion-reduce:animate-none"
              >
                {g.items.map((i) => {
                  const active =
                    pathname === i.href || pathname.startsWith(`${i.href}/`);
                  return (
                    <DropdownMenu.Item key={i.href} asChild>
                      <Link
                        href={i.href}
                        prefetch={false}
                        aria-current={active ? "page" : undefined}
                        className={`data-[highlighted]:bg-surface-muted flex items-center justify-between rounded-sm px-2.5 py-2 text-sm outline-none ${
                          active ? "text-lead-blue font-semibold" : ""
                        }`}
                      >
                        {i.label}
                        <Badge n={i.count} />
                      </Link>
                    </DropdownMenu.Item>
                  );
                })}
              </DropdownMenu.Content>
            </DropdownMenu.Portal>
          </DropdownMenu.Root>
        ),
      )}
    </nav>
  );
}
