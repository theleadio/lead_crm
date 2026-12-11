import { seatBarColor } from "@/lib/classes/types";

// The seat bar (Dr Lau and Daphne, 11 Dec 2026): three parts on one bar.
//   solid    sold (confirmed and beyond) — the colour of the class status
//   blue     HRDC reserved (unpaid, HRDC submitted) — holds a seat, not sold
//   striped  pending payment — holds a seat, not sold
// The numbers are written out beside the bar, so colour is never the only
// signal (§13). Seats left = capacity - sold - HRDC reserved - pending.
export function SeatBar({
  capacity,
  sold,
  hrdc,
  pending,
  status,
  className = "h-1.5",
}: {
  capacity: number;
  sold: number;
  hrdc: number;
  pending: number;
  status: string;
  className?: string;
}) {
  const pct = (n: number) =>
    capacity > 0 ? Math.min(100, (n / capacity) * 100) : 0;
  return (
    <span
      className={`bg-surface-sunken flex w-full overflow-hidden rounded-full ${className}`}
      role="img"
      aria-label={`${sold} sold, ${hrdc} HRDC reserved, ${pending} pending, of ${capacity} seats`}
    >
      <span
        className={`block h-full ${seatBarColor(status)}`}
        style={{ width: `${pct(sold)}%` }}
      />
      <span
        className="bg-info block h-full"
        style={{ width: `${pct(hrdc)}%` }}
      />
      <span
        className="block h-full bg-[repeating-linear-gradient(45deg,var(--color-warning)_0_3px,transparent_3px_6px)]"
        style={{ width: `${pct(pending)}%` }}
      />
    </span>
  );
}

// "24 sold · 3 HRDC reserved · 6 pending", leaving out the zero parts.
export function seatSummary(sold: number, hrdc: number, pending: number) {
  return [
    `${sold} sold`,
    hrdc > 0 ? `${hrdc} HRDC reserved` : null,
    pending > 0 ? `${pending} pending` : null,
  ]
    .filter(Boolean)
    .join(" · ");
}
