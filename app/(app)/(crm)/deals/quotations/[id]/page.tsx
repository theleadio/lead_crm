import Link from "next/link";
import { notFound } from "next/navigation";
import {
  Attendees,
  CompanyIds,
} from "@/app/(public)/(en)/quotation/view/[token]/forms";
import { FundingTag } from "@/components/funding-tag";
import { getCurrentUser } from "@/lib/auth/current-user";
import { bukkuFromEnv, listProducts } from "@/lib/bukku/client";
import { formatDate, formatDateTime } from "@/lib/format/date";
import { canRecordPayment } from "@/lib/payments/service";
import { clashes, companyOffers } from "@/lib/quotations/clash";
import {
  canSeeQuotations,
  canCancelQuotation,
  canPreviewQuotation,
  canSendQuotation,
  canStartQuotation,
  quotationById,
  recipients,
} from "@/lib/quotations/service";
import { namesAction } from "../actions";
import { OtherSide } from "../other-side";
import {
  ChangeOrCancel,
  CheckAndSend,
  CopyPayLink,
  EditCompany,
  MarkPaid,
} from "../row-actions";
import { Status } from "../status";

// One company quotation and everything staff can do with it.
export const dynamic = "force-dynamic";

export default async function QuotationPage({
  params,
  searchParams,
}: PageProps<"/deals/quotations/[id]">) {
  const user = await getCurrentUser();
  if (!user || !canSeeQuotations(user))
    return (
      <p role="alert" className="text-sm">
        You don&apos;t have access to deals. Ask a super admin if you need it.
      </p>
    );
  const q = await quotationById((await params).id, user);
  if (!q) notFound();
  const noPdf = q.preview ? undefined : (await searchParams).preview;
  const send = await canSendQuotation(user);
  const cancel = await canCancelQuotation(user);
  const see = await canPreviewQuotation(user);
  const start = canStartQuotation(user);
  const pay = canRecordPayment(user);
  const bukku = bukkuFromEnv();
  const live = q.status !== "void" && q.status !== "paid";
  // Nothing to send or take money for; the box below says why.
  const stopped = q.classCancelled || q.dealLost;
  const [offers, products] = await Promise.all([
    live ? companyOffers() : [],
    see && bukku && live
      ? listProducts(bukku)
          .then((p) => p.map((x) => x.name))
          .catch(() => null)
      : null,
  ]);
  const money = (v: string) =>
    `RM${Number(v).toLocaleString("en-MY", { minimumFractionDigits: 2 })}`;
  const today = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kuala_Lumpur",
  }).format(new Date());
  const waiting = q.status === "sent" || q.status === "slip_received";
  // Documents in Bukku that no longer stand for anything.
  const toVoid = [
    ...new Set(
      [
        ...q.replaced,
        ...(q.status === "void" ? [q.number, q.bukkuNumber] : []),
      ].filter(Boolean),
    ),
  ];
  const pdf = see && q.bukkuNumber ? `/api/quotations/${q.id}/pdf` : null;

  return (
    <div className="max-w-2xl space-y-4">
      <Link href="/deals/quotations" className="text-sm underline">
        Company quotations
      </Link>
      <div className="flex flex-wrap items-center gap-2">
        <FundingTag kind="company" />
        <Status status={q.status} />
      </div>
      <div>
        <h1 className="text-xl font-semibold">{q.billing.companyName}</h1>
        <p className="text-ink-muted text-sm">
          {q.contactName} · {q.contactEmail}
          {q.contactPhone && ` · ${q.contactPhone}`}
        </p>
      </div>
      <div>
        <p className="text-3xl font-extrabold">{money(q.total)}</p>
        <p className="text-ink-muted text-sm">
          {q.pax} pax x {money(q.unit)} · {q.course}, {formatDate(q.startDate)}
        </p>
      </div>
      <p className="text-sm">
        {q.number ?? "Not sent yet"} · asked {formatDateTime(q.createdAt)} ·{" "}
        {q.attendees ? "names in" : "names missing"} ·{" "}
        <Link href={`/deals/${q.dealId}`} className="underline">
          Open deal
        </Link>
        {q.status !== "void" && (
          <>
            {" "}
            ·{" "}
            <Link href={`/quotation/view/${q.token}`} className="underline">
              Company&apos;s page
            </Link>
          </>
        )}
        {(pdf || q.link) && (
          <>
            {" "}
            ·{" "}
            <a
              href={pdf ?? q.link!}
              target="_blank"
              rel="noreferrer"
              className="underline"
            >
              View PDF
            </a>
          </>
        )}
        {q.hasSlip && pay && (
          <>
            {" "}
            ·{" "}
            <a href={`/api/quotations/${q.id}/slip`} className="underline">
              Download slip
            </a>
          </>
        )}
      </p>

      {live && (
        <OtherSide
          others={clashes(offers, {
            company: q.billing.companyName,
            registrationNo: q.billing.registrationNo,
            classId: q.classId,
            courseId: q.courseId,
            dealId: q.dealId,
          })}
        />
      )}

      {q.status === "void" && (
        <div className="border-line rounded-md border p-4 text-sm">
          <p>The company&apos;s link no longer works.</p>
        </div>
      )}

      {q.status !== "void" && (q.classCancelled || q.dealLost) && (
        <p
          role="alert"
          className="border-warning rounded-md border p-4 text-sm font-medium"
        >
          {q.classCancelled
            ? "This class was cancelled."
            : "Its deal is marked Lost."}{" "}
          {q.status === "paid"
            ? "But it has been paid: refund it or move them to another class."
            : q.status === "slip_received"
              ? "A slip has arrived: check the bank, then refund or move them."
              : "It can't be sent or paid. Cancel it."}
        </p>
      )}
      {q.movedFrom && q.status === "sent" && !q.classCancelled && (
        <p
          role="alert"
          className="border-warning rounded-md border p-4 text-sm font-medium"
        >
          The class moved after {q.number} was sent. The company&apos;s copy
          still says {formatDate(q.movedFrom)}. Open &quot;Change price or send
          again&quot; to send the new date.
        </p>
      )}

      {toVoid.length > 0 && (
        <p className="text-sm font-semibold">
          To do by hand: void {toVoid.join(" and ")} in Bukku.
        </p>
      )}

      {q.status === "requested" && q.replaced.length > 0 && (
        <p className="border-warning rounded-md border p-4 text-sm font-medium">
          Changed to {q.pax} pax. The company already has {q.replaced.at(-1)}.
          They can&apos;t pay until you send the new one.
        </p>
      )}

      {q.status === "requested" && noPdf === "failed" && (
        <p role="alert" className="text-danger text-sm font-medium">
          The PDF could not be made when this was saved. Press Preview to try
          again and see why.
        </p>
      )}
      {q.status === "requested" && noPdf === "product" && (
        <p role="status" className="text-sm font-medium">
          Pick the Bukku product and press Preview to see the PDF.
        </p>
      )}

      {["requested", "sending"].includes(q.status) &&
        !stopped &&
        (!see ? (
          <p className="text-sm">
            Saved. Finance or the named sender checks it and sends it.
          </p>
        ) : products ? (
          <CheckAndSend
            canSend={send}
            // Not the version: a failed send bumps it, and a remount would
            // wipe the message saying what failed.
            key={`send-${q.pax}-${q.unit}`}
            id={q.id}
            version={q.version}
            unit={q.unit}
            product={q.product}
            copyTo={q.copyTo}
            products={products}
            emails={recipients({ ...q, copyTo: "" })}
            preview={q.preview}
          />
        ) : (
          <p role="alert" className="text-danger text-sm">
            {bukku
              ? "Bukku did not answer, so quotations can't be sent right now."
              : "Bukku isn't connected on this site."}
          </p>
        ))}

      {waiting && (
        <>
          <p className="text-sm">Sent to: {recipients(q).join(", ")}</p>
          {!stopped && <CopyPayLink token={q.token} />}
        </>
      )}

      {start && ["requested", "sent", "slip_received"].includes(q.status) && (
        <details>
          <summary className="cursor-pointer text-sm underline">
            {q.attendees ? "Edit names" : "Add names"}
          </summary>
          <div className="mt-2 max-w-md">
            <Attendees
              key={q.pax}
              token={q.token}
              pax={q.pax}
              saved={q.savedNames.length ? q.savedNames : null}
              staffAction={namesAction}
            />
          </div>
        </details>
      )}
      {pay && waiting && !stopped && (
        <MarkPaid
          key={`pay-${q.version}`}
          id={q.id}
          version={q.version}
          today={today}
        />
      )}
      {cancel && ["requested", "sent"].includes(q.status) && (
        <ChangeOrCancel
          key={`change-${q.version}`}
          id={q.id}
          version={q.version}
          pax={q.pax}
          number={q.number ?? q.replaced.at(-1) ?? null}
          bukkuNumber={q.bukkuNumber}
          canChange={send && !stopped}
        />
      )}

      {send && products && q.status === "sent" && !stopped && (
        <details>
          <summary className="cursor-pointer text-sm underline">
            Change price or send again
          </summary>
          <p className="text-ink-muted my-2 text-sm">
            A new quotation is made and sent. Void {q.number} in Bukku yourself.
          </p>
          <CheckAndSend
            canSend
            id={q.id}
            version={q.version}
            unit={q.unit}
            product={q.product}
            copyTo={q.copyTo}
            products={products}
            emails={recipients({ ...q, copyTo: "" })}
            preview={q.preview}
          />
        </details>
      )}
      {send && ["requested", "sent"].includes(q.status) && (
        <details>
          <summary className="cursor-pointer text-sm underline">
            Edit company details
          </summary>
          <div className="mt-2">
            <EditCompany id={q.id} version={q.version} billing={q.billing} />
          </div>
        </details>
      )}
      {start && q.idsMissing && live && q.status !== "sending" && (
        <details>
          <summary className="cursor-pointer text-sm underline">
            Add SSM and TIN (for the e-invoice)
          </summary>
          <div className="mt-2 max-w-md">
            <CompanyIds
              token={q.token}
              registrationNo={q.billing.registrationNo}
              tin={q.billing.tin}
            />
          </div>
        </details>
      )}
    </div>
  );
}
