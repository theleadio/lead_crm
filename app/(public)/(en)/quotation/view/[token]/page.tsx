import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { bukkuFromEnv } from "@/lib/bukku/client";
import { formatDateRange } from "@/lib/format/date";
import { quotationByToken } from "@/lib/quotations/service";
import { Attendees, CompanyIds, PayOnline, Slip } from "./forms";

// The company's private link: the quotation, attendee names and payment.
export const metadata: Metadata = {
  title: "Your quotation",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};
export const dynamic = "force-dynamic";

const rm = (v: string) =>
  `RM${Number(v).toLocaleString("en-MY", { minimumFractionDigits: 2 })}`;

export default async function Page({
  params,
  searchParams,
}: PageProps<"/quotation/view/[token]">) {
  const { token } = await params;
  const q = await quotationByToken(token);
  if (!q) notFound();
  // Cancelled, or not to be paid any more: say so, and show nothing about it.
  if (
    q.status === "void" ||
    (q.status !== "paid" && (q.classCancelled || q.dealLost))
  )
    return (
      <main className="mx-auto flex w-full max-w-xl flex-col gap-4 px-4 py-8">
        <h1 className="text-2xl font-semibold">
          This quotation is no longer active
        </h1>
        {q.status !== "void" && q.classCancelled && (
          <p>The class was cancelled, so please don&apos;t pay it.</p>
        )}
        <p>
          Please email{" "}
          <a href="mailto:hi@thelead.io" className="underline">
            hi@thelead.io
          </a>{" "}
          if you have a question or need a new one.
        </p>
      </main>
    );
  const justPaid = (await searchParams).paid === "1";
  const sent = q.number !== null;
  // The bank details printed under every quotation.
  const bank = bukkuFromEnv()?.remarks;

  const row = (a: string, b: string) => (
    <div className="flex justify-between gap-4">
      <dt className="text-ink-muted">{a}</dt>
      <dd className="text-right font-medium">{b}</dd>
    </div>
  );
  return (
    <main className="mx-auto flex w-full max-w-xl flex-col gap-6 px-4 py-8">
      <h1 className="text-2xl font-semibold">
        {sent ? `Quotation ${q.number}` : "We've got your request"}
      </h1>
      {!sent && (
        <p>
          We&apos;ll check it and email your quotation to {q.contactEmail}.
          Nothing to pay yet.
        </p>
      )}
      <dl className="bg-surface-muted space-y-2 rounded-lg p-4 text-sm">
        {row("Company", q.billing.companyName)}
        {row("Course", q.course)}
        {row("Date", formatDateRange(q.startDate, q.endDate))}
        {row("Pax", sent ? `${q.pax} x ${rm(q.unit)}` : String(q.pax))}
        {sent && row("Total", rm(q.total))}
      </dl>
      {sent && q.link && (
        <Link href={q.link} className="text-sm underline">
          View or download the quotation
        </Link>
      )}

      {q.status === "paid" ? (
        <p role="status" className="font-medium">
          Paid. Your seats are confirmed.
        </p>
      ) : justPaid ? (
        <p role="status" className="font-medium">
          Thank you. We&apos;re confirming your payment; this page shows Paid in
          a minute or two.
        </p>
      ) : (
        <>
          <section className="flex flex-col gap-3">
            <h2 className="text-lg font-semibold">Who is attending?</h2>
            <Attendees
              token={q.token}
              pax={q.pax}
              saved={q.savedNames.length ? q.savedNames : null}
            />
          </section>
          {q.idsMissing && (
            <section className="flex flex-col gap-3">
              <h2 className="text-lg font-semibold">For your e-invoice</h2>
              <p className="text-ink-muted text-sm">
                Add these so we can issue your e-invoice.
              </p>
              <CompanyIds
                token={q.token}
                registrationNo={q.billing.registrationNo}
                tin={q.billing.tin}
              />
            </section>
          )}
          {sent &&
            (q.attendees ? (
              <section className="flex flex-col gap-4">
                <h2 className="text-lg font-semibold">Pay when ready</h2>
                {q.status === "slip_received" ? (
                  <p role="status">
                    Slip received. We&apos;ll check the bank and email you.
                  </p>
                ) : (
                  <PayOnline token={q.token} total={rm(q.total)} />
                )}
                <h3 className="font-semibold">Or pay by bank transfer</h3>
                {bank && (
                  <p className="bg-surface-muted rounded-lg p-4 text-sm whitespace-pre-line">
                    {bank}
                    {"\n"}Reference: {q.number}
                    {"\n"}Amount: {rm(q.total)}
                  </p>
                )}
                <Slip token={q.token} />
              </section>
            ) : (
              <p className="text-ink-muted text-sm">
                Save the attendees to see the ways to pay.
              </p>
            ))}
        </>
      )}
      <p className="text-ink-muted text-sm">
        Keep this page&apos;s link private. Questions: hi@thelead.io
      </p>
    </main>
  );
}
