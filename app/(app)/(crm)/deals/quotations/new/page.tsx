import Link from "next/link";
import { RequestForm } from "@/app/(public)/(en)/quotation/[classCode]/request-form";
import { Button, buttonVariants } from "@/components/ui/button";
import { getCurrentUser } from "@/lib/auth/current-user";
import {
  canAddPersonStandalone,
  canConfirmHrdcMoney,
} from "@/lib/auth/permissions";
import { quotationStart } from "@/lib/quotations/clash";
import {
  canStartQuotation,
  openClasses,
  quotationClass,
} from "@/lib/quotations/service";
import { NewDeal } from "../../new-deal";
import { startAction } from "../actions";
import { PasteFill } from "./paste-fill";

export const dynamic = "force-dynamic";

export default async function NewQuotationPage({
  searchParams,
}: {
  searchParams: Promise<{
    class?: string | string[];
    hrdc?: string | string[];
    deal?: string | string[];
  }>;
}) {
  const user = await getCurrentUser();
  if (!user || !canStartQuotation(user))
    return (
      <p role="alert" className="text-sm">
        Your role can&apos;t start quotations. Ask a super admin if you need it.
      </p>
    );
  const query = await searchParams;
  const dealId = typeof query.deal === "string" ? query.deal : null;
  // The first question: it decides which of the two forms.
  if (!dealId && !query.class && query.hrdc !== "no")
    return (
      <div className="max-w-xl space-y-4">
        <div className="space-y-1">
          <Link href="/deals/quotations" className="text-sm underline">
            Company quotations
          </Link>
          <h1 className="text-xl font-semibold">New quotation</h1>
          <p className="text-sm font-medium">
            Is the company claiming this from HRDC?
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <NewDeal
            pipeline="corporate"
            label="Yes, HRDC claim"
            canPaste={canConfirmHrdcMoney(user)}
            canAddPerson={canAddPersonStandalone(user)}
          />
          <Link
            href="/deals/quotations/new?hrdc=no"
            className={buttonVariants({ variant: "outline" })}
          >
            No, the company pays
          </Link>
        </div>
      </div>
    );

  const from = dealId ? await quotationStart(dealId, user) : null;
  const code = typeof query.class === "string" ? query.class : from?.classCode;
  const [classes, cls] = await Promise.all([
    openClasses(),
    code ? quotationClass(code) : null,
  ]);

  return (
    <div className="max-w-xl space-y-4">
      <div className="space-y-1">
        <Link href="/deals/quotations" className="text-sm underline">
          Company quotations
        </Link>
        <h1 className="text-xl font-semibold">New quotation</h1>
        <p className="text-ink-muted text-sm">
          For a company paying by itself, without HRDC.
        </p>
      </div>
      {from && (
        <p role="status" className="text-sm">
          Filled from the deal you moved. Pick the class if needed, check every
          box, then save.
        </p>
      )}
      <form className="flex flex-wrap items-end gap-2">
        <input type="hidden" name="hrdc" value="no" />
        {from && <input type="hidden" name="deal" value={dealId!} />}
        <label className="text-sm font-medium">
          Class
          <select
            name="class"
            required
            defaultValue={cls?.code ?? ""}
            key={cls?.code ?? ""}
            className="border-line-strong bg-surface block h-9 max-w-full rounded-md border px-2 text-sm"
          >
            <option value="">Pick a class</option>
            {classes.map((c) => (
              <option key={c.code} value={c.code}>
                {c.label}
              </option>
            ))}
          </select>
        </label>
        <Button type="submit" variant="outline">
          Use this class
        </Button>
      </form>
      {cls && (
        <PasteFill key={cls.code}>
          <RequestForm
            classCode={cls.code}
            unitSen={cls.unitSen}
            staffAction={startAction}
            start={from?.values}
            fromDeal={from ? dealId! : undefined}
          />
        </PasteFill>
      )}
    </div>
  );
}
