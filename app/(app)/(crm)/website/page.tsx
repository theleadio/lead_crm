import { notFound } from "next/navigation";
import { ExternalLink } from "lucide-react";
import { getCurrentUser } from "@/lib/auth/current-user";
import { mayHandOff } from "@/lib/auth/handoff";

const BUTTON =
  "bg-primary focus-visible:outline-focus-ring text-on-blue inline-flex items-center gap-2 rounded-full px-4.5 py-2.5 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-offset-2";

// The way into the two page editors. thelead.io/admin signs in through the
// CRM by itself (it sends the browser to /auth/handoff), so these are plain
// links: no code is made here. Landing pages live in Sites (lead_sales) until
// it joins the CRM.
export default async function WebsitePage() {
  const user = await getCurrentUser();
  if (!user || !mayHandOff("website", user.role)) notFound();
  const sites = process.env.SALES_APP_URL?.trim().replace(/\/+$/, "");

  return (
    <div className="flex max-w-2xl flex-col gap-6">
      <header className="flex flex-col gap-1.5">
        <h1 className="text-[28px] leading-tight font-bold">Website</h1>
        <p className="text-ink-muted text-sm">
          Edit thelead.io and the course landing pages. Each opens in a new tab.
        </p>
      </header>

      <section className="border-line bg-surface-raised flex flex-col items-start gap-3 rounded-md border p-6">
        <h2 className="text-base font-semibold">thelead.io</h2>
        <p className="text-ink-muted text-sm">
          Pages, blog posts, events, coaches and menus. You&apos;re signed in
          with your CRM account, so no password is asked.
        </p>
        <a
          href="https://thelead.io/admin/?from=crm"
          target="_blank"
          rel="noopener"
          className={BUTTON}
        >
          Edit website
          <ExternalLink aria-hidden="true" className="size-4" />
        </a>
      </section>

      <section className="border-line bg-surface-raised flex flex-col items-start gap-3 rounded-md border p-6">
        <h2 className="text-base font-semibold">Landing pages</h2>
        <p className="text-ink-muted text-sm">
          Course pages with sign-up forms and checkout.
        </p>
        {sites ? (
          <a
            href={`${sites}/sites`}
            target="_blank"
            rel="noopener"
            className={BUTTON}
          >
            Edit landing pages
            <ExternalLink aria-hidden="true" className="size-4" />
          </a>
        ) : (
          <p className="text-sm">Not set up yet. Ask a super admin.</p>
        )}
      </section>
    </div>
  );
}
