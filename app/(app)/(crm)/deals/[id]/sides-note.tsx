"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import type { DealSides } from "@/lib/quotations/clash";
import { moveAction, type RowState } from "../quotations/actions";
import { OtherSide } from "../quotations/other-side";

// On an HRDC or company-paid deal: what else the company has for this class,
// and the way out for a deal opened on the wrong side.
export function SidesNote({
  dealId,
  sides,
}: {
  dealId: string;
  sides: DealSides;
}) {
  const [state, action, pending] = useActionState<RowState, FormData>(
    moveAction,
    {},
  );
  const other = sides.side === "HRDC" ? "non-HRDC" : "HRDC";
  return (
    <div className="mb-4 space-y-2">
      <OtherSide others={sides.clashes} />
      {sides.canMove && (
        <details>
          <summary className="cursor-pointer text-sm underline">
            Opened on the wrong side? This is{" "}
            {sides.side === "HRDC" ? "an HRDC" : "a non-HRDC"} deal
          </summary>
          {sides.blocked ? (
            <p className="text-ink-muted mt-2 text-sm">
              It can&apos;t be moved with one button. {sides.blocked} Ask Shawn
              if it needs to change.
            </p>
          ) : (
            <form action={action} className="mt-2 space-y-2 text-sm">
              <input type="hidden" name="id" value={dealId} />
              <p className="text-ink-muted">
                {sides.side === "HRDC"
                  ? "It moves off the HRDC board and opens New quotation with its details filled in. The HRDC price is not carried over."
                  : "It moves to the HRDC board at the HRDC fee. The quotation request not yet in Bukku is dropped."}
              </p>
              <Button type="submit" variant="outline" disabled={pending}>
                {pending ? "Moving…" : `Move to ${other}`}
              </Button>
              {state.error && (
                <p role="alert" className="text-danger">
                  {state.error}
                </p>
              )}
            </form>
          )}
        </details>
      )}
    </div>
  );
}
