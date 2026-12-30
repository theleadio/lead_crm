import Link from "next/link";
import { offerText, type Offer } from "@/lib/quotations/offer";

// The same company already has something for the same class.
export function OtherSide({ others }: { others: Offer[] }) {
  if (!others.length) return null;
  return (
    <p className="text-warning text-sm font-medium">
      This company also has, for the same class:{" "}
      {others.map((o, i) => (
        <span key={`${o.dealId}-${i}`}>
          {i > 0 && "; "}
          <Link href={`/deals/${o.dealId}`} className="underline">
            {offerText(o)}
          </Link>
        </span>
      ))}
      . Check before sending another.
    </p>
  );
}
