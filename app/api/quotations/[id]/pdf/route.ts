import { getCurrentUser } from "@/lib/auth/current-user";
import { apiError } from "@/lib/api/errors";
import { bukkuFromEnv } from "@/lib/bukku/client";
import { quotationPdf } from "@/lib/quotations/service";

// The quotation as Bukku made it, for those who may preview it.
export async function GET(
  _request: Request,
  { params }: RouteContext<"/api/quotations/[id]/pdf">,
) {
  const user = await getCurrentUser();
  if (!user) return apiError(401, "unauthorized", "Sign in first.");
  const found = await quotationPdf((await params).id, user, bukkuFromEnv());
  if (found?.pdf)
    return new Response(Buffer.from(found.pdf), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": "inline",
        "Cache-Control": "private, no-store",
      },
    });
  // Said in words, inside the frame: a redirect to Bukku may show a blank box.
  return page(found?.link ?? null);
}

function page(link: string | null) {
  const safe = link?.startsWith("https://")
    ? link.replace(/&/g, "&amp;").replace(/"/g, "&quot;")
    : null;
  return new Response(
    `<!doctype html><meta charset="utf-8"><body style="font:16px sans-serif;background:#fff;color:#111;padding:16px">
<p><strong>The PDF could not be shown here.</strong> Don't send before you have seen it.</p>
<p>${safe ? `<a href="${safe}" target="_blank" rel="noreferrer">Open this quotation in Bukku</a>` : "Open it in Bukku."}</p>`,
    {
      status: safe ? 200 : 404,
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "private, no-store",
      },
    },
  );
}
