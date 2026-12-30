import Link from "next/link";
import { FundingTag } from "@/components/funding-tag";
import { buttonVariants } from "@/components/ui/button";
import { getCurrentUser } from "@/lib/auth/current-user";
import { formatDate } from "@/lib/format/date";
import {
  canSeeQuotations,
  canStartQuotation,
  listQuotations,
  openClasses,
} from "@/lib/quotations/service";
import { CopyLink } from "./row-actions";
import { Status } from "./status";

// Company quotations, inside Deals (Shawn, 29 Dec 2026). Each one has a deal
// and a page of its own.
export const dynamic = "force-dynamic";

export default async function QuotationsPage({
  searchParams,
}: {
  searchParams: Promise<{ show?: string }>;
}) {
  const cancelled = (await searchParams).show === "cancelled";
  const user = await getCurrentUser();
  if (!user || !canSeeQuotations(user))
    return (
      <p role="alert" className="text-sm">
        You don&apos;t have access to deals. Ask a super admin if you need it.
      </p>
    );
  const [list, classes] = await Promise.all([
    listQuotations(user),
    openClasses(),
  ]);
  const gone = list.filter((q) => q.status === "void");
  const shown = cancelled ? gone : list.filter((q) => q.status !== "void");
  const money = (v: string) =>
    Number(v).toLocaleString("en-MY", { minimumFractionDigits: 2 });

  return (
    <div className="max-w-3xl space-y-4">
      <div className="space-y-1">
        <Link href="/deals" className="text-sm underline">
          Deals
        </Link>
        <h1 className="text-xl font-semibold">Company quotations</h1>
        <p className="text-ink-muted text-sm">
          Nothing reaches the company until you press send. HRDC quotations are
          on their HRDC deal, not here.
        </p>
      </div>
      {canStartQuotation(user) && (
        <Link href="/deals/quotations/new" className={buttonVariants()}>
          New quotation
        </Link>
      )}
      <details>
        <summary className="cursor-pointer text-sm underline">
          Send a form to the company
        </summary>
        <div className="mt-2 space-y-2">
          <p className="text-ink-muted text-sm">
            The company fills in its own details. You still check before
            anything is sent.
          </p>
          <CopyLink classes={classes} />
        </div>
      </details>
      {(cancelled || gone.length > 0) && (
        <nav aria-label="Which quotations" className="flex gap-4 text-sm">
          {[
            { label: "Current", href: "/deals/quotations", on: !cancelled },
            {
              label: `Cancelled (${gone.length})`,
              href: "/deals/quotations?show=cancelled",
              on: cancelled,
            },
          ].map((tab) => (
            <Link
              key={tab.href}
              href={tab.href}
              aria-current={tab.on ? "page" : undefined}
              className={tab.on ? "font-semibold" : "underline"}
            >
              {tab.label}
            </Link>
          ))}
        </nav>
      )}
      {!shown.length && (
        <p className="text-sm">
          {cancelled ? "No cancelled quotations." : "No current quotations."}
        </p>
      )}
      <ul className="space-y-2">
        {shown.map((q) => (
          <li key={q.id}>
            <Link
              href={`/deals/quotations/${q.id}`}
              className="border-line bg-surface-raised hover:border-line-strong block space-y-1 rounded-md border p-4"
            >
              <span className="flex flex-wrap items-center justify-between gap-2">
                <FundingTag kind="company" />
                <Status status={q.status} />
              </span>
              <span className="block font-medium">
                {q.billing.companyName}{" "}
                <span className="text-ink-muted font-normal">
                  {q.number ?? "not sent yet"}
                </span>
              </span>
              <span className="text-ink-muted block text-sm">
                {q.course}, {formatDate(q.startDate)} · {q.pax} pax · RM
                {money(q.total)}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
