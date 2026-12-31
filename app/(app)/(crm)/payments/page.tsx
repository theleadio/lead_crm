import { SortTh } from "../sort-th";
import { NoAccess } from "../ui";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ExternalLink } from "lucide-react";
import {
  bukkuConfig,
  bukkuStates,
  type BukkuState,
} from "@/lib/payments/bukku";
import { secretKey } from "@/lib/payments/checkout";
import { getCurrentUser } from "@/lib/sales/auth/current-user";
import {
  auditViews,
  canSeePayments,
  isPaymentSort,
  isPaymentView,
  listPayments,
  PAGE_SIZE,
  paymentSummary,
  type PaymentRow,
  type PaymentView,
} from "@/lib/sales/payments/list";
import { FIRST_VISIT_DAYS, lastSeen } from "@/lib/sales/payments/seen";
import {
  canSeeStripeGap,
  fetchRecentCharges,
  GAP_DAYS,
  gapFromCharges,
  type GapResult,
  type GapRow,
} from "@/lib/sales/payments/stripe-missing";
import {
  Badge,
  EmptyState,
  myt,
  page as pageWidth,
  PageHeader,
  searchField,
  Segmented,
  StatTile,
  table as t,
  tiles,
  Toolbar,
  type Tone,
} from "../ui";
import { MakeInvoice } from "./make-invoice";
import { MarkSeen } from "./mark-seen";

// Payments: the latest payments the CRM holds, read-only (22 Dec 2026, for Dr
// Lau: "check the last payments since I last visited"). Three parts:
//   1. New since your last visit: recorded by the CRM after this person last
//      opened the page (lib/sales/payments/seen.ts), late arrivals included.
//   2. In Stripe, not in the CRM: Stripe's successful charges of the last
//      7 days that no CRM payment holds (lib/sales/payments/stripe-missing.ts).
//   3. All payments, with views, search and paging.
// Recording a manual payment stays on the enrolment screen, and an unmatched
// Stripe payment is matched from /payments/[id]/match. Who sees what:
// lib/sales/payments/list.ts. The page is a handful of queries, one at a
// time, and no database connection is held while Stripe answers.

const VIEW_LABEL: Record<PaymentView, string> = {
  all: "All",
  unmatched: "Unmatched",
  refunds: "Refunds",
};

const METHOD_LABEL: Record<string, string> = {
  stripe_card: "Card (Stripe)",
  stripe_fpx: "FPX (Stripe)",
  bank_transfer: "Bank transfer",
  hrdc: "HRDC",
  invoice: "Invoice",
  not_stated: "Not stated",
};

const STATUS_LABEL: Record<string, string> = {
  pending: "Pending",
  succeeded: "Paid",
  failed: "Failed",
  refunded: "Refunded",
  partially_refunded: "Part refunded",
};

const STATUS_TONE: Record<string, Tone> = {
  pending: "amber",
  succeeded: "green",
  failed: "red",
  refunded: "grey",
  partially_refunded: "amber",
};

const rm = (v: string) =>
  `RM ${Number(v).toLocaleString("en-MY", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const money = (amount: string, currency: string) =>
  currency === "MYR" ? rm(amount) : `${currency} ${amount}`;

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

const plural = (n: number, word: string) =>
  `${n.toLocaleString("en-MY")} ${word}${n === 1 ? "" : "s"}`;

function Who({ row }: { row: PaymentRow }) {
  if (!row.matched)
    return (
      <span>
        <b className="text-danger">Unmatched</b>
        <span className="text-ink-muted block text-xs">
          {row.openMatchTaskId ? (
            <Link
              href={`/payments/${row.id}/match`}
              className="font-medium hover:underline"
            >
              Match payment
            </Link>
          ) : (
            "No match task"
          )}
        </span>
      </span>
    );
  if (!row.personId) return <span className="text-ink-muted">No person</span>;
  return (
    <span>
      <Link
        href={`/people/${row.personId}`}
        prefetch={false}
        className="font-medium hover:underline"
      >
        {row.personName ?? "No name"}
      </Link>
      {row.personEmail && (
        <span className="text-ink-muted block text-xs">{row.personEmail}</span>
      )}
    </span>
  );
}

const HELD: Record<string, string> = {
  no_company_tin: "Company TIN missing: add it under Deals, Quotations",
  no_name: "No name on the person",
  no_person: "No person on the payment",
};

// A payment's Bukku invoice (lib/payments/bukku.ts), else why there is none.
function Invoice({ state }: { state: BukkuState | undefined }) {
  if (!state) return <span className="text-ink-muted">—</span>;
  if (state.status === "sent") {
    const label = state.number ?? "Made";
    return state.link ? (
      <a
        href={state.link}
        target="_blank"
        rel="noreferrer"
        className="text-lead-blue inline-flex items-center gap-1 text-[13px] font-medium hover:underline"
      >
        {label}
        <ExternalLink aria-hidden="true" className="size-3.5" />
      </a>
    ) : (
      <span>{label}</span>
    );
  }
  return (
    <span className="text-ink-muted text-xs">
      {state.status === "held"
        ? `Held: ${HELD[state.reason ?? ""] ?? "check the customer in Bukku"}`
        : state.status === "failed"
          ? "Bukku refused it"
          : "Sent, no answer yet"}
    </span>
  );
}

function PaymentTable({
  rows,
  newSince,
  recordedFirst,
  sort,
  sortHref,
  bukku,
  canInvoice,
}: {
  // Finance or super admin while the sender is on.
  canInvoice?: boolean;
  // Set once the Bukku tables exist and a listed payment is in them.
  bukku?: Map<string, BukkuState>;
  sort?: string;
  sortHref?: (sort: string) => string;
  rows: PaymentRow[];
  // Rows recorded after this get a "New" badge.
  newSince: Date | null;
  // The "new" box: show when the CRM recorded it beside when it was paid.
  recordedFirst?: boolean;
}) {
  return (
    <div className={t.wrap}>
      <table
        className={t.table}
        // The extra column would otherwise squeeze Who and For on a phone.
        style={bukku ? { minWidth: 880 } : undefined}
      >
        <thead>
          <tr>
            <SortTh
              label="Paid"
              column="paid"
              sort={sort}
              hrefFor={sortHref}
              className={`${t.th} w-[172px]`}
            />
            <SortTh
              label="Who"
              column="who"
              sort={sort}
              hrefFor={sortHref}
              className={t.th}
            />
            <SortTh
              label="For"
              column="for"
              sort={sort}
              hrefFor={sortHref}
              className={t.th}
            />
            <SortTh
              label="Method"
              column="method"
              sort={sort}
              hrefFor={sortHref}
              className={`${t.th} w-[120px]`}
            />
            <SortTh
              label="Status"
              column="status"
              sort={sort}
              hrefFor={sortHref}
              className={`${t.th} w-[96px]`}
            />
            <SortTh
              label="Amount"
              column="amount"
              sort={sort}
              hrefFor={sortHref}
              className={`${t.th} w-[110px] text-right`}
            />
            {bukku && <th className={`${t.th} w-[140px]`}>Bukku invoice</th>}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const isNew = newSince !== null && r.createdAt > newSince;
            return (
              <tr
                key={r.id}
                className={`${t.row} ${isNew && !recordedFirst ? "bg-blue-soft/40" : ""}`}
              >
                <td className={t.td}>
                  <span className="whitespace-nowrap">
                    {myt(r.paidAt ?? r.createdAt)}
                  </span>
                  {r.addedLate && (
                    <span className={t.sub}>
                      Added to the CRM {myt(r.createdAt)}
                    </span>
                  )}
                  {isNew && !recordedFirst && (
                    <span className="mt-1 block">
                      <Badge tone="blue">New</Badge>
                    </span>
                  )}
                </td>
                <td className={`${t.td} [overflow-wrap:anywhere]`}>
                  <Who row={r} />
                </td>
                <td className={t.td}>
                  {r.enrolmentId && r.classCode ? (
                    <>
                      {/* The class's own name and dates, not its code
                          (Dr Lau, 22 Dec); the code is kept for hover. */}
                      <Link
                        href={`/enrolments/${r.enrolmentId}`}
                        prefetch={false}
                        title={r.classCode}
                        className="font-medium hover:underline"
                      >
                        {r.className ?? r.classCode}
                      </Link>
                      {r.classDetail && (
                        <span className={t.sub}>{r.classDetail}</span>
                      )}
                    </>
                  ) : (
                    <span className="text-ink-muted">—</span>
                  )}
                  {r.isTest && (
                    <span className="mt-1 block">
                      <Badge tone="grey">Test, not revenue</Badge>
                    </span>
                  )}
                </td>
                <td className={t.td}>
                  {METHOD_LABEL[r.method] ?? r.method}
                  {(r.reference ?? (r.matched ? null : r.notes)) && (
                    <span className={`${t.sub} break-words`}>
                      {r.reference ?? r.notes}
                    </span>
                  )}
                </td>
                <td className={t.td}>
                  <Badge tone={STATUS_TONE[r.status] ?? "grey"}>
                    {STATUS_LABEL[r.status] ?? r.status}
                  </Badge>
                </td>
                <td className={`${t.td} ${t.num}`}>
                  {rm(r.amountMyr)}
                  {Number(r.refundedMyr) > 0 && (
                    <span className={t.sub}>{rm(r.refundedMyr)} refunded</span>
                  )}
                </td>
                {bukku && (
                  <td className={t.td}>
                    {canInvoice &&
                    !bukku.has(r.id) &&
                    r.matched &&
                    !r.isTest &&
                    r.status === "succeeded" &&
                    r.method.startsWith("stripe_") ? (
                      <MakeInvoice paymentId={r.id} />
                    ) : (
                      <Invoice state={bukku.get(r.id)} />
                    )}
                  </td>
                )}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function SectionHead({
  title,
  note,
}: {
  title: string;
  note?: React.ReactNode;
}) {
  return (
    <div className="mt-8 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
      <h2 className="text-[15px] font-semibold">{title}</h2>
      {note && <p className="text-ink-muted text-xs">{note}</p>}
    </div>
  );
}

function Calm({ children }: { children: React.ReactNode }) {
  return (
    <p className="border-line bg-surface-raised text-ink-muted mt-3 rounded-md border px-4 py-3 text-sm">
      {children}
    </p>
  );
}

function StripeGapTable({ rows }: { rows: GapRow[] }) {
  return (
    <div className={t.wrap}>
      <table className={t.table}>
        <thead>
          <tr>
            <th className={t.th}>Paid</th>
            <th className={t.th}>Payer</th>
            <th className={t.th}>What Stripe says</th>
            <th className={t.th}>Why it isn&apos;t in the CRM</th>
            <th className={`${t.th} text-right`}>Amount</th>
            <th className={t.th}>
              <span className="sr-only">Open in Stripe</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.chargeId} className={t.row}>
              <td className={`${t.td} whitespace-nowrap`}>{myt(r.paidAt)}</td>
              <td className={t.td}>
                {r.payer ?? <span className="text-ink-muted">No name</span>}
                {r.email && <span className={t.sub}>{r.email}</span>}
              </td>
              <td className={`${t.td} max-w-64 break-words`}>
                {r.description ?? (
                  <span className="text-ink-muted">No description</span>
                )}
              </td>
              <td className={`${t.td} max-w-60 text-xs`}>
                {r.salesProcess ? (
                  <>
                    <Badge tone="amber">SalesProcess</Badge>
                    <span className="text-ink-muted mt-1 block">
                      Checked again at 2:30 AM. Linked if it matches one sign-up
                      exactly. If not, it moves to Unmatched after a day.
                    </span>
                  </>
                ) : (
                  <>
                    <Badge tone="red">Not linked</Badge>
                    <span className="text-ink-muted mt-1 block">
                      Not from a CRM payment page or SalesProcess, so nothing
                      links it. Open it in Stripe to see who paid.
                    </span>
                  </>
                )}
              </td>
              <td className={`${t.td} ${t.num}`}>
                {money(r.amount, r.currency)}
                {r.refunded && (
                  <span className={t.sub}>Refunded in Stripe</span>
                )}
              </td>
              <td className={`${t.td} whitespace-nowrap`}>
                <a
                  href={r.stripeUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="text-lead-blue inline-flex items-center gap-1 text-[13px] font-medium hover:underline"
                >
                  Stripe
                  <ExternalLink aria-hidden="true" className="size-3.5" />
                </a>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default async function PaymentsPage({
  searchParams,
}: PageProps<"/payments">) {
  const user = await getCurrentUser();
  if (!user) redirect("/sign-in");
  if (!canSeePayments(user.role)) return <NoAccess />;

  const q = await searchParams;
  const rawView = one(q.view);
  const view: PaymentView = isPaymentView(rawView) ? rawView : "all";
  const search = (one(q.q) ?? "").slice(0, 200);
  const rawSort = one(q.sort);
  const sort = isPaymentSort(rawSort) ? rawSort : undefined;
  const page = Math.max(1, Number.parseInt(one(q.page) ?? "1", 10) || 1);
  // The top boxes show on the first page of the plain list only.
  const front = view === "all" && !search && page === 1;
  const renderedAt = new Date();

  // Stripe is asked first and answers while the database is read; the
  // database query that compares its charges runs after (stripeGap).
  const key = secretKey(process.env);
  const charges =
    front && canSeeStripeGap(user.role) && key
      ? fetchRecentCharges({ secretKey: key, now: renderedAt }).catch(
          () => null,
        )
      : null;

  // One at a time: a serverless function holds one database connection.
  const seen = await lastSeen(user);
  const since =
    seen ?? new Date(renderedAt.getTime() - FIRST_VISIT_DAYS * 86_400_000);
  const summary = await paymentSummary(user);
  const fresh = front
    ? await listPayments(user, {
        view: "all",
        recordedAfter: since,
        audit: false,
      })
    : null;
  const { rows, hasMore } = await listPayments(user, {
    view,
    q: search,
    page,
    sort,
    audit: false,
  });
  await auditViews(user, [
    ...(fresh?.rows ?? []).map((r) => r.id),
    ...rows.map((r) => r.id),
  ]);

  const invoices = await bukkuStates(
    [...(fresh?.rows ?? []), ...rows].map((r) => r.id),
  );
  const canInvoice =
    (user.role === "super_admin" || user.role === "finance") &&
    bukkuConfig(process.env) !== null;
  // No column while the sender has nothing to show or do.
  const bukku =
    invoices?.size || canInvoice ? (invoices ?? undefined) : undefined;

  let gap: GapResult | null = null;
  if (front && canSeeStripeGap(user.role)) {
    const got = charges ? await charges : null;
    gap = !key
      ? { ok: false, reason: "no_key" }
      : !got
        ? { ok: false, reason: "stripe_error" }
        : await gapFromCharges(got);
  }

  const hrefFor = (over: {
    view?: PaymentView;
    page?: number;
    sort?: string;
  }) => {
    const p = new URLSearchParams();
    const v = over.view ?? view;
    if (v !== "all") p.set("view", v);
    if (search) p.set("q", search);
    const so = over.sort ?? sort;
    if (so) p.set("sort", so);
    const pg = over.page ?? 1;
    if (pg > 1) p.set("page", String(pg));
    const s = p.toString();
    return s ? `/payments?${s}` : "/payments";
  };

  const sinceLabel = seen
    ? `since your last visit, ${myt(seen)}`
    : `in the last ${FIRST_VISIT_DAYS} days (your first visit)`;
  const newCount = fresh?.rows.length ?? 0;

  return (
    <section className={pageWidth}>
      <MarkSeen at={renderedAt.toISOString()} />
      <PageHeader
        title="Payments"
        lede={
          <>
            The latest payments, newest first. Payments the CRM recorded{" "}
            {sinceLabel} are at the top.
            {user.role === "sales" && " You see payments on your own deals."}
            {(user.role === "super_admin" || user.role === "finance") && (
              <>
                {" "}
                <Link href="/payments/bukku-settings" className="underline">
                  Bukku invoice settings
                </Link>
              </>
            )}
          </>
        }
      />

      <div className={tiles}>
        {fresh && (
          <StatTile
            label={seen ? "New since your last visit" : "New this week"}
            value={
              fresh.hasMore ? `${PAGE_SIZE}+` : newCount.toLocaleString("en-MY")
            }
            note={
              newCount
                ? `${rm(
                    fresh.rows
                      .filter((r) => r.status !== "failed" && !r.isTest)
                      .reduce((s, r) => s + Number(r.amountMyr), 0)
                      .toFixed(2),
                  )} received`
                : "Nothing new"
            }
          />
        )}
        <StatTile
          label="Paid this month"
          value={rm(summary.receivedThisMonthMyr)}
          note={`${plural(summary.receivedThisMonthCount, "payment")} · CRM payments only; Reports also counts SalesProcess`}
        />
        <StatTile
          label="Unmatched"
          value={String(summary.unmatchedCount)}
          alert={summary.unmatchedCount > 0}
          href={
            view === "unmatched" ? undefined : hrefFor({ view: "unmatched" })
          }
          note={
            summary.unmatchedCount
              ? `${rm(summary.unmatchedMyr)} waiting for a person`
              : "Nothing to match"
          }
        />
        {gap?.ok ? (
          <StatTile
            label="In Stripe, not in the CRM"
            value={String(gap.rows.length)}
            href={gap.rows.length ? "#stripe-gap" : undefined}
            note={`Last ${gap.days} days`}
            ok={gap.rows.length === 0}
          />
        ) : (
          !gap && (
            <StatTile
              label="Refunded this month"
              value={rm(summary.refundedThisMonthMyr)}
              note={plural(summary.refundedThisMonthCount, "refund")}
            />
          )
        )}
      </div>

      {fresh && (
        <>
          <SectionHead
            title={seen ? "New since your last visit" : "New this week"}
            note={
              seen
                ? `Recorded after ${myt(seen)}. Seen once you open this page.`
                : `Recorded in the last ${FIRST_VISIT_DAYS} days.`
            }
          />
          {newCount === 0 ? (
            <Calm>
              Nothing new {seen ? `since ${myt(seen)}` : "this week"}.
            </Calm>
          ) : (
            <>
              <PaymentTable
                rows={fresh.rows}
                newSince={since}
                recordedFirst
                bukku={bukku}
                canInvoice={canInvoice}
              />
              {fresh.hasMore && (
                <p className="text-ink-muted mt-2 text-xs">
                  Showing the latest {PAGE_SIZE}. The rest are in the list
                  below.
                </p>
              )}
            </>
          )}
        </>
      )}

      {gap && (
        <div id="stripe-gap" className="scroll-mt-4">
          <SectionHead
            title="In Stripe, not in the CRM"
            note={`Successful Stripe payments of the last ${GAP_DAYS} days that no CRM payment holds.`}
          />
          {!gap.ok ? (
            <Calm>
              {gap.reason === "no_key"
                ? "Stripe isn't set up on this site, so this check can't run."
                : "Couldn't reach Stripe just now. Reload the page to try again."}
            </Calm>
          ) : gap.rows.length === 0 ? (
            <Calm>
              All {plural(gap.checked, "Stripe payment")} of the last {gap.days}{" "}
              days are in the CRM.
            </Calm>
          ) : (
            <>
              <StripeGapTable rows={gap.rows} />
              {gap.more && (
                <p className="text-ink-muted mt-2 text-xs">
                  Stripe had more than {gap.checked} payments in these days;
                  only the latest {gap.checked} were checked.
                </p>
              )}
            </>
          )}
        </div>
      )}

      {front && <SectionHead title="All payments" />}
      <Toolbar>
        <Segmented
          label="View"
          options={(Object.keys(VIEW_LABEL) as PaymentView[]).map((v) => ({
            label: VIEW_LABEL[v],
            href: hrefFor({ view: v }),
            current: v === view,
          }))}
        />
        <form action="/payments" className="contents">
          {view !== "all" && <input type="hidden" name="view" value={view} />}
          {sort && <input type="hidden" name="sort" value={sort} />}
          <input
            type="search"
            name="q"
            defaultValue={search}
            placeholder="Search name, email or reference"
            aria-label="Search payments"
            className={searchField}
          />
        </form>
      </Toolbar>

      {rows.length === 0 ? (
        <EmptyState
          title={
            search
              ? "No payments match that search"
              : view === "unmatched"
                ? "Nothing to match"
                : view === "refunds"
                  ? "No refunds yet"
                  : "No payments yet"
          }
        />
      ) : (
        <PaymentTable
          rows={rows}
          newSince={since}
          sort={sort}
          sortHref={(next) => hrefFor({ sort: next })}
          bukku={bukku}
          canInvoice={canInvoice}
        />
      )}

      {(page > 1 || hasMore) && (
        <div className="mt-4 flex justify-between text-sm">
          {page > 1 ? (
            <Link href={hrefFor({ page: page - 1 })} className="underline">
              Newer
            </Link>
          ) : (
            <span />
          )}
          {hasMore && (
            <Link href={hrefFor({ page: page + 1 })} className="underline">
              Older
            </Link>
          )}
        </div>
      )}
    </section>
  );
}
