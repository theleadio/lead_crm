import Link from "next/link";
import { RequestForm } from "@/app/(public)/(en)/quotation/[classCode]/request-form";
import { getCurrentUser } from "@/lib/auth/current-user";
import {
  canAddPersonStandalone,
  canConfirmHrdcMoney,
} from "@/lib/auth/permissions";
import { quotationStart } from "@/lib/quotations/clash";
import {
  canPreviewQuotation,
  canStartQuotation,
  openClasses,
  quotationClass,
} from "@/lib/quotations/service";
import { NewDeal } from "../../new-deal";
import { startAction } from "../actions";
import { ClassPick } from "./class-pick";
import { PasteFill } from "./paste-fill";

export const dynamic = "force-dynamic";

export default async function NewQuotationPage({
  searchParams,
}: {
  searchParams: Promise<{
    class?: string | string[];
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
  const from = dealId ? await quotationStart(dealId, user) : null;
  const code = typeof query.class === "string" ? query.class : from?.classCode;
  const [classes, cls, previewer] = await Promise.all([
    openClasses(),
    code ? quotationClass(code) : null,
    canPreviewQuotation(user),
  ]);

  return (
    <div className="max-w-xl space-y-4">
      <div className="space-y-1">
        <Link href="/deals/quotations" className="text-sm underline">
          Company quotations
        </Link>
        <h1 className="text-xl font-semibold">New quotation</h1>
        <p className="text-ink-muted text-sm">
          For a company paying by itself.
        </p>
        <div className="flex flex-wrap items-center gap-1 text-sm">
          <span className="text-ink-muted">HRDC claim?</span>
          <NewDeal
            pipeline="corporate"
            label="Use the HRDC quotation instead"
            variant="link"
            canPaste={canConfirmHrdcMoney(user)}
            canAddPerson={canAddPersonStandalone(user)}
          />
        </div>
      </div>
      {from && (
        <p role="status" className="text-sm">
          Filled from the deal you moved. Pick the class if needed, check every
          box, then save.
        </p>
      )}
      <ClassPick
        classes={classes}
        value={cls?.code ?? ""}
        fromDeal={from ? dealId! : null}
      />
      {cls && (
        <PasteFill key={cls.code} filled={Boolean(from)}>
          <RequestForm
            classCode={cls.code}
            unitSen={cls.unitSen}
            staffAction={startAction}
            start={from?.values}
            fromDeal={from ? dealId! : undefined}
            preview={previewer}
          />
        </PasteFill>
      )}
    </div>
  );
}
