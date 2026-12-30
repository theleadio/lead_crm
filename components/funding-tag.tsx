import { cn } from "cn";

// Who pays, said on the card itself (Shawn, 30 Dec 2026): someone paying for
// themselves has no label.
export function FundingTag({ kind }: { kind: "company" | "hrdc" }) {
  return (
    <span
      className={cn(
        "inline-block rounded-full px-2 py-0.5 text-[11px] font-bold",
        kind === "hrdc"
          ? "bg-chart-2 text-white"
          : "bg-primary text-primary-foreground",
      )}
    >
      {kind === "hrdc" ? "HRDC" : "Company pays"}
    </span>
  );
}
