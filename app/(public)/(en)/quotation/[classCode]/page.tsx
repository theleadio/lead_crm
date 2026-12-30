import type { Metadata } from "next";
import Link from "next/link";
import { formatDateRange } from "@/lib/format/date";
import { quotationClass } from "@/lib/quotations/service";
import { RequestForm } from "./request-form";

// The link staff give a company: ask for a quotation for one class.
export const metadata: Metadata = {
  title: "Company quotation",
  robots: { index: false, follow: false },
};
export const dynamic = "force-dynamic";

export default async function Page({
  params,
}: PageProps<"/quotation/[classCode]">) {
  const { classCode } = await params;
  const cls = await quotationClass(decodeURIComponent(classCode));
  return (
    <main className="mx-auto flex w-full max-w-xl flex-col gap-6 px-4 py-8">
      {cls ? (
        <>
          <div className="space-y-1">
            <h1 className="text-2xl font-semibold">{cls.course}</h1>
            <p className="text-ink-muted">
              {formatDateRange(cls.startDate, cls.endDate)}
            </p>
            <p className="text-sm">
              Company quotation. Claiming HRDC?{" "}
              <Link href="https://thelead.io/hrdc/" className="underline">
                Apply with HRDC
              </Link>{" "}
              instead.
            </p>
          </div>
          <RequestForm classCode={cls.code} unitSen={cls.unitSen} />
        </>
      ) : (
        <p>
          This class isn&apos;t open for quotations. Email hi@thelead.io and
          we&apos;ll help.
        </p>
      )}
    </main>
  );
}
