"use client";

import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { makeInvoice } from "./actions-bukku";

export function MakeInvoice({ paymentId }: { paymentId: string }) {
  const [result, setResult] = useState<string | null>(null);
  const [busy, start] = useTransition();
  if (result) return <span className="text-xs">{result}</span>;
  return (
    <Button
      variant="outline"
      size="sm"
      disabled={busy}
      onClick={() => {
        if (
          !window.confirm(
            "This makes a real invoice in Bukku. Have you checked there is none for this payment already?",
          )
        )
          return;
        start(async () => setResult(await makeInvoice(paymentId)));
      }}
    >
      {busy ? "Working…" : "Make invoice"}
    </Button>
  );
}
