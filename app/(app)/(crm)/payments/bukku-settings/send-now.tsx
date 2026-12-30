"use client";

import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { sendWaitingInvoices } from "./actions";

export function SendNow() {
  const [result, setResult] = useState<string | null>(null);
  const [busy, start] = useTransition();
  return (
    <p className="mt-2 flex items-center gap-3 text-sm">
      <Button
        variant="outline"
        size="sm"
        disabled={busy}
        onClick={() =>
          start(async () => setResult(await sendWaitingInvoices()))
        }
      >
        {busy ? "Working in Bukku…" : "Send waiting invoices now"}
      </Button>
      {result}
    </p>
  );
}
