"use client";

import Link from "next/link";
import { ChevronDown, LogOut } from "lucide-react";
import { DropdownMenu } from "radix-ui";

// The signed-in person, top right: name and role on the button, email and
// Sign out in the menu. Sign out stays a plain form post (top-level
// navigation, not fetch): the route clears the session and sends the browser
// on to AI365 to sign out there too. The form sits outside the menu, so the
// menu item points at it with the `form` attribute.
export function UserMenu({
  fullName,
  email,
  roleLabel,
  links = [],
}: {
  fullName: string;
  email: string | null;
  roleLabel: string;
  links?: { href: string; label: string }[];
}) {
  const initials = fullName
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase())
    .join("");
  return (
    <>
      <form id="sign-out-form" action="/auth/sign-out" method="post" />
      <DropdownMenu.Root>
        <DropdownMenu.Trigger
          aria-label="Account menu"
          className="hover:bg-surface-sunken focus-visible:outline-focus-ring flex cursor-pointer items-center gap-2 rounded-full py-1 pr-2 pl-1 text-sm transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2"
        >
          <span
            aria-hidden="true"
            className="bg-lead-blue text-on-blue flex size-8 items-center justify-center rounded-full text-[13px] font-bold"
          >
            {initials || "?"}
          </span>
          <span className="hidden max-w-32 truncate font-medium sm:inline">
            {fullName.split(/\s+/)[0]}
          </span>
          <ChevronDown aria-hidden="true" className="text-ink-subtle size-4" />
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownMenu.Content
            align="end"
            sideOffset={8}
            className="border-line-strong bg-surface-raised text-ink data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95 z-50 min-w-56 rounded-md border p-1.5 duration-150 motion-reduce:animate-none"
          >
            <div className="px-2.5 py-2">
              <p className="text-sm font-semibold">{fullName}</p>
              {email && (
                <p className="text-ink-subtle truncate text-xs">{email}</p>
              )}
              <p className="text-ink-muted mt-1 text-xs">{roleLabel}</p>
            </div>
            <DropdownMenu.Separator className="bg-line my-1 h-px" />
            {links.map((l) => (
              <DropdownMenu.Item key={l.href} asChild>
                <Link
                  href={l.href}
                  prefetch={false}
                  className="data-[highlighted]:bg-surface-muted block rounded-sm px-2.5 py-2 text-sm outline-none"
                >
                  {l.label}
                </Link>
              </DropdownMenu.Item>
            ))}
            {links.length > 0 && (
              <DropdownMenu.Separator className="bg-line my-1 h-px" />
            )}
            <DropdownMenu.Item asChild>
              <button
                type="submit"
                form="sign-out-form"
                className="data-[highlighted]:bg-surface-muted flex w-full cursor-pointer items-center gap-2 rounded-sm px-2.5 py-2 text-left text-sm outline-none"
              >
                <LogOut aria-hidden="true" className="size-4" />
                Sign out
              </button>
            </DropdownMenu.Item>
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
    </>
  );
}
