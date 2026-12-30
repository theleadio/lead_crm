import { cn } from "cn";
import type { Quotation } from "@/lib/quotations/service";

const STATUS: Record<Quotation["status"], [string, string]> = {
  requested: ["Waiting for check", "bg-warning-soft text-warning"],
  sending: ["Sending…", "bg-warning-soft text-warning"],
  sent: ["Waiting for payment", "bg-warning-soft text-warning"],
  slip_received: ["Slip received", "bg-warning-soft text-warning"],
  paid: ["Paid", "bg-success-soft text-success"],
  void: ["Cancelled", "bg-danger-soft text-danger"],
};

export function Status({ status }: { status: Quotation["status"] }) {
  const [label, tone] = STATUS[status];
  return (
    <span className={cn("rounded-full px-3 py-1 text-xs font-bold", tone)}>
      {label}
    </span>
  );
}
