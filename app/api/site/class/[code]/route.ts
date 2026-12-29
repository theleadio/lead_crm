import type { NextRequest } from "next/server";
import { seatsLeftFor } from "@/lib/public/schedule";
import { crmScheduleCached } from "@/lib/sales/sites/crm-api";
import { paxRule } from "@/lib/sales/sites/pax-rules";
import { isSiteApiHost, requestHost } from "@/lib/sales/sites/host";

export const dynamic = "force-dynamic";

// Public class facts for a funnel's order form: price, dates, availability.
// The CRM feed lists only public, open/few-seats/full classes; anything else is 404.
export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ code: string }> },
) {
  if (!isSiteApiHost(requestHost(req.headers, process.env), process.env))
    return new Response("Not found", { status: 404 });
  const { code } = await params;
  const r = await crmScheduleCached();
  if (r.kind === "error")
    return Response.json({ error: "unavailable" }, { status: 502 });
  const c = r.classes.find((x) => x.code === code);
  if (!c) return Response.json({ error: "not_found" }, { status: 404 });
  const rule = paxRule({ track: c.track, nameEn: c.courseNameEn });
  return Response.json(
    {
      code: c.code,
      name: c.courseName,
      startDate: c.startDate,
      endDate: c.endDate,
      priceMyr: c.priceMyr,
      seatsLeft: await seatsLeftFor(c.code).catch(() => null),
      status: c.seatsLabel,
      // Pax limit and group discount on a many-people checkout, or null.
      paxRule: rule,
      // For the line under the date picker.
      language: c.language,
      venue: c.mode === "online" ? "Online" : (c.venueName ?? c.city),
    },
    {
      headers: {
        "Cache-Control": "public, max-age=60, s-maxage=60",
        "Netlify-CDN-Cache-Control": "public, s-maxage=60",
      },
    },
  );
}
