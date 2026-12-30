import Link from "next/link";
import {
  Attendees,
  CompanyIds,
} from "@/app/(public)/(en)/quotation/view/[token]/forms";
import { buttonVariants } from "@/components/ui/button";
import { getCurrentUser } from "@/lib/auth/current-user";
import { bukkuFromEnv, listProducts } from "@/lib/bukku/client";
import { formatDate, formatDateTime } from "@/lib/format/date";
import { canRecordPayment } from "@/lib/payments/service";
import {
  canSeeQuotations,
  canSendQuotation,
  canStartQuotation,
  listQuotations,
  openClasses,
  recipients,
} from "@/lib/quotations/service";
import { clashes, companyOffers } from "@/lib/quotations/clash";
import { OtherSide } from "./other-side";
import { namesAction } from "./actions";
import { CheckAndSend, CopyLink, EditCompany, MarkPaid } from "./row-actions";

// Company quotations, inside Deals (Shawn, 29 Dec 2026). Each one has a deal.
export const dynamic = "force-dynamic";

const STATUS = {
  requested: "Waiting for check",
  sending: "Sending…",
  sent: "Waiting for payment",
  slip_received: "Slip received",
  paid: "Paid",
  void: "Void",
};

export default async function QuotationsPage() {
  const user = await getCurrentUser();
  if (!user || !canSeeQuotations(user))
    return (
      <p role="alert" className="text-sm">
        You don&apos;t have access to deals. Ask a super admin if you need it.
      </p>
    );
  const send = await canSendQuotation(user);
  const pay = canRecordPayment(user);
  const bukku = bukkuFromEnv();
  const [offers, list, classes, products] = await Promise.all([
    companyOffers(),
    listQuotations(user),
    openClasses(),
    send && bukku
      ? listProducts(bukku)
          .then((p) => p.map((x) => x.name))
          .catch(() => null)
      : null,
  ]);
  const money = (v: string) =>
    Number(v).toLocaleString("en-MY", { minimumFractionDigits: 2 });
  const today = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kuala_Lumpur",
  }).format(new Date());

  return (
    <div className="space-y-4">
      <div className="space-y-1">
        <Link href="/deals" className="text-sm underline">
          Deals
        </Link>
        <h1 className="text-xl font-semibold">Company quotations</h1>
        <p className="text-ink-muted text-sm">
          Nothing reaches the company until you press send.
        </p>
      </div>
      {canStartQuotation(user) && (
        <Link href="/deals/quotations/new" className={buttonVariants()}>
          New quotation
        </Link>
      )}
      <CopyLink classes={classes} />
      {!send && (
        <p className="text-sm">
          Only finance and the named sender can set a price and send.
        </p>
      )}
      {send && !products && (
        <p role="alert" className="text-danger text-sm">
          {bukku
            ? "Bukku did not answer, so quotations can't be sent right now."
            : "Bukku isn't connected on this site."}
        </p>
      )}
      {!list.length && <p className="text-sm">No quotation requests yet.</p>}
      <ul className="space-y-3">
        {list.map((q) => (
          <li
            key={q.id}
            className="border-line bg-surface-raised space-y-2 rounded-md border p-4"
          >
            <div className="flex flex-wrap justify-between gap-2">
              <p className="font-medium">
                {q.billing.companyName}{" "}
                <span className="text-ink-muted font-normal">
                  {q.number ?? "not sent yet"}
                </span>
              </p>
              <span className="text-sm font-medium">{STATUS[q.status]}</span>
            </div>
            <p className="text-sm">
              {q.course}, {formatDate(q.startDate)} · {q.pax} pax x RM
              {money(q.unit)} = RM{money(q.total)}
            </p>
            <OtherSide
              others={
                q.status === "paid" || q.status === "void"
                  ? []
                  : clashes(offers, {
                      company: q.billing.companyName,
                      registrationNo: q.billing.registrationNo,
                      classId: q.classId,
                      courseId: q.courseId,
                      dealId: q.dealId,
                    })
              }
            />
            <p className="text-ink-muted text-sm">
              {q.contactName} · {q.contactEmail} · asked{" "}
              {formatDateTime(q.createdAt)} ·{" "}
              {q.attendees ? "names in" : "names missing"} ·{" "}
              <Link href={`/deals/${q.dealId}`} className="underline">
                Open deal
              </Link>{" "}
              ·{" "}
              <Link href={`/quotation/view/${q.token}`} className="underline">
                Company&apos;s page
              </Link>
              {q.link && (
                <>
                  {" "}
                  ·{" "}
                  <a
                    href={q.link}
                    target="_blank"
                    rel="noreferrer"
                    className="underline"
                  >
                    View quotation
                  </a>
                </>
              )}
              {q.hasSlip && pay && (
                <>
                  {" "}
                  ·{" "}
                  <a
                    href={`/api/quotations/${q.id}/slip`}
                    className="underline"
                  >
                    Download slip
                  </a>
                </>
              )}
            </p>
            <p className="text-sm">
              Quotation email goes to: {recipients(q).join(", ")}
            </p>
            {canStartQuotation(user) &&
              q.idsMissing &&
              q.status !== "sending" && (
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
            {send && ["requested", "sent"].includes(q.status) && (
              <details>
                <summary className="cursor-pointer text-sm underline">
                  Edit company details
                </summary>
                <div className="mt-2">
                  <EditCompany
                    id={q.id}
                    version={q.version}
                    billing={q.billing}
                  />
                </div>
              </details>
            )}
            {send &&
              products &&
              ["requested", "sending"].includes(q.status) && (
                <CheckAndSend
                  id={q.id}
                  version={q.version}
                  unit={q.unit}
                  product={q.product}
                  copyTo={q.copyTo}
                  products={products}
                  emails={recipients({ ...q, copyTo: "" })}
                  preview={q.preview}
                />
              )}
            {send && products && q.status === "sent" && (
              <details>
                <summary className="cursor-pointer text-sm underline">
                  Change price or send again
                </summary>
                <p className="text-ink-muted my-2 text-sm">
                  A new quotation is made and sent. Void {q.number} in Bukku
                  yourself.
                </p>
                <CheckAndSend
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
            {canStartQuotation(user) &&
              ["requested", "sent", "slip_received"].includes(q.status) && (
                <details>
                  <summary className="cursor-pointer text-sm underline">
                    {q.attendees ? "Edit names" : "Add names"}
                  </summary>
                  <div className="mt-2 max-w-md">
                    <Attendees
                      token={q.token}
                      pax={q.pax}
                      saved={q.attendees}
                      staffAction={namesAction}
                    />
                  </div>
                </details>
              )}
            {pay && ["sent", "slip_received"].includes(q.status) && (
              <MarkPaid
                key={`pay-${q.version}`}
                id={q.id}
                version={q.version}
                today={today}
              />
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
