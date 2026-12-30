import Link from "next/link";
import { RequestForm } from "@/app/(public)/(en)/quotation/[classCode]/request-form";
import { Button } from "@/components/ui/button";
import { getCurrentUser } from "@/lib/auth/current-user";
import {
  canStartQuotation,
  openClasses,
  quotationClass,
} from "@/lib/quotations/service";
import { startAction } from "../actions";
import { PasteFill } from "./paste-fill";

export const dynamic = "force-dynamic";

export default async function NewQuotationPage({
  searchParams,
}: {
  searchParams: Promise<{ class?: string | string[] }>;
}) {
  const user = await getCurrentUser();
  if (!user || !canStartQuotation(user))
    return (
      <p role="alert" className="text-sm">
        Your role can&apos;t start quotations. Ask a super admin if you need it.
      </p>
    );
  const code = (await searchParams).class;
  const [classes, cls] = await Promise.all([
    openClasses(),
    typeof code === "string" ? quotationClass(code) : null,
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
      <form className="flex flex-wrap items-end gap-2">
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
          />
        </PasteFill>
      )}
    </div>
  );
}
