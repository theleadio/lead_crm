"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { LogOut, Menu, X } from "lucide-react";
import { Dialog } from "radix-ui";
import { useNavCounts } from "./nav-counts";

// `count` is the red needs-attention number; it is optional so this works
// whether or not nav items carry one.
type Item = { href: string; label: string; count?: number };
type Section = { name: string; items: Item[] };

// Phone-width menu. Below md the sidebar is hidden and the top-bar dropdowns
// are replaced by this button, which opens a left drawer (Radix Dialog: focus
// trap, Escape and overlay click to close, focus returns to the button). It
// closes on navigation: a link tap, or any pathname change.
export function MobileMenu({ sections: sectionsIn }: { sections: Section[] }) {
  const pathname = usePathname();
  const counted = useNavCounts(sectionsIn.flatMap((s) => s.items));
  const sections = sectionsIn.map((s) => ({
    ...s,
    items: s.items.map((i) => counted.find((c) => c.href === i.href) ?? i),
  }));
  const [open, setOpen] = useState(false);
  const [seenPath, setSeenPath] = useState(pathname);
  if (seenPath !== pathname) {
    setSeenPath(pathname);
    setOpen(false);
  }

  const isActive = (href: string) =>
    pathname === href || pathname.startsWith(`${href}/`);

  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Trigger
        aria-label="Open menu"
        className="text-ink hover:bg-surface-sunken focus-visible:outline-focus-ring flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-full transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 md:hidden"
      >
        <Menu aria-hidden="true" className="size-5" />
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 fixed inset-0 z-50 bg-black/40 duration-200 motion-reduce:animate-none md:hidden" />
        <Dialog.Content
          aria-describedby={undefined}
          className="bg-surface-raised text-ink border-line data-[state=open]:animate-in data-[state=open]:slide-in-from-left data-[state=closed]:animate-out data-[state=closed]:slide-out-to-left fixed inset-y-0 left-0 z-50 flex w-72 max-w-[85vw] flex-col border-r duration-200 motion-reduce:animate-none md:hidden"
        >
          <div className="border-line flex items-center justify-between border-b py-3 pr-3 pl-4">
            <Dialog.Title className="text-sm font-semibold">Menu</Dialog.Title>
            <Dialog.Close
              aria-label="Close menu"
              className="text-ink hover:bg-surface-sunken focus-visible:outline-focus-ring flex size-9 cursor-pointer items-center justify-center rounded-full focus-visible:outline-2 focus-visible:outline-offset-2"
            >
              <X aria-hidden="true" className="size-5" />
            </Dialog.Close>
          </div>
          <div className="flex-1 space-y-5 overflow-y-auto p-3">
            {sections.map((s) => (
              <nav key={s.name} aria-label={s.name} className="space-y-0.5">
                <p className="text-ink-subtle px-3 pb-1 text-xs font-semibold tracking-wide uppercase">
                  {s.name}
                </p>
                {s.items.map((i) => {
                  const active = isActive(i.href);
                  return (
                    <Link
                      key={i.href}
                      href={i.href}
                      prefetch={false}
                      onClick={() => setOpen(false)}
                      aria-current={active ? "page" : undefined}
                      className={`focus-visible:outline-lead-blue flex items-center justify-between gap-2 rounded-full px-3 py-2.5 text-sm focus-visible:outline-2 focus-visible:-outline-offset-2 ${
                        active
                          ? "bg-blue-soft text-lead-blue font-semibold"
                          : "text-ink hover:bg-surface-sunken"
                      }`}
                    >
                      <span>{i.label}</span>
                      {i.count ? (
                        <span
                          className="bg-danger rounded-full px-1.5 text-xs font-semibold text-white"
                          aria-label={`${i.count} need attention`}
                        >
                          {i.count}
                        </span>
                      ) : null}
                    </Link>
                  );
                })}
              </nav>
            ))}
          </div>
          <form
            action="/auth/sign-out"
            method="post"
            className="border-line border-t p-3"
          >
            <button
              type="submit"
              className="text-ink hover:bg-surface-sunken focus-visible:outline-lead-blue flex w-full cursor-pointer items-center gap-2 rounded-full px-3 py-2.5 text-left text-sm focus-visible:outline-2 focus-visible:-outline-offset-2"
            >
              <LogOut aria-hidden="true" className="size-4" />
              Sign out
            </button>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
