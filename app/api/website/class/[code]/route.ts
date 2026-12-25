import type { NextRequest } from "next/server";
import { seatsLeftFor } from "@/lib/public/schedule";
import { crmScheduleCached } from "@/lib/sales/sites/crm-api";
import { readSigned } from "@/lib/website/auth";

export const dynamic = "force-dynamic";

// Public class facts for an order form: price, dates, availability. Same data
// as /api/site/class/<code>, but for the Astro site's server (signed).
export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ code: string }> },
) {
  const auth = await readSigned(req, 0);
  if (!auth.ok) return auth.res;
  const { code } = await params;
  const r = await crmScheduleCached();
  if (r.kind === "error")
    return Response.json({ error: "unavailable" }, { status: 502 });
  const c = r.classes.find((x) => x.code === code);
  if (!c) return Response.json({ error: "not_found" }, { status: 404 });
  return Response.json(
    {
      code: c.code,
      name: c.courseName,
      startDate: c.startDate,
      endDate: c.endDate,
      priceMyr: c.priceMyr,
      seatsLeft: await seatsLeftFor(c.code).catch(() => null),
      status: c.seatsLabel,
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
