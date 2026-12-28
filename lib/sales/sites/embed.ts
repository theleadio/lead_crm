import { db } from "../sql.ts";
import { isRenderHost, PUBLIC_HOST } from "./host.ts";
import { parsePage } from "./tree-server.ts";
import { isUuid } from "./stats.ts";
import { withAutoHeight } from "./render/auto-height.ts";

// The HTML of an Embed block ("html" mode), served from its own address so the
// page's strict Content-Security-Policy does not apply to it (a srcdoc frame
// would inherit it and could run no script). Safe because:
//  - the page frames it with a sandbox that has no allow-same-origin, and
//  - this response carries its own `sandbox` directive, so even opened directly
//    in a tab it runs as an opaque origin: no cookies, no access to this site.
export const SANDBOX_CSP = [
  "sandbox allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox allow-presentation",
  "default-src 'none'",
  "script-src 'unsafe-inline' https:",
  "style-src 'unsafe-inline' https:",
  "img-src https: data: blob:",
  "media-src https: data: blob:",
  "font-src https: data:",
  "connect-src https:",
  "frame-src https:",
  "worker-src blob:",
  "form-action https:",
];
const EMBED_CSP = [...SANDBOX_CSP, "frame-ancestors 'self'"].join("; ");

// A "whole page" block framed by its page (serve.ts wholePageDocument): its
// links to other pages must open in the top window, on a click only.
export const WHOLE_SANDBOX = `${SANDBOX_CSP[0].slice("sandbox ".length)} allow-top-navigation-by-user-activation`;
const WHOLE_CSP = [
  `sandbox ${WHOLE_SANDBOX}`,
  ...SANDBOX_CSP.slice(1),
  "frame-ancestors 'self'",
].join("; ");

// In the framed whole page, a click on a link to another page (not a #section
// of this one, and with no target of its own) opens it in the top window, as
// it would if the page were the document itself.
export const TOP_LINKS = `document.addEventListener("click",function(e){var a=e.target&&e.target.closest&&e.target.closest("a[href]");if(!a||a.target)return;var h=a.getAttribute("href")||"";if(h.charAt(0)==="#"||/^(javascript|mailto|tel):/i.test(h))return;a.target="_top"},true)`;

// A custom design does not run runtime.js, so it carries the class asked for by
// ?class=<code> to its payment and HRDC links itself. Same rule as askedClass
// and classLink in runtime-core.ts: change them together.
export const CARRY_CLASS = `(function(){var c=new URLSearchParams(location.search).get("class")||"";if(!/^[A-Za-z0-9-]{1,60}$/.test(c))return;document.querySelectorAll("a[href]").forEach(function(a){var h=a.getAttribute("href")||"",u;if(h.charAt(0)==="#")return;try{u=new URL(h,location.href)}catch(e){return}if(u.host!==location.host&&!/(^|\\.)thelead\\.io$/.test(u.hostname))return;if(!/(-payment|^\\/hrdc)\\/?$/.test(u.pathname))return;if(u.searchParams.get("class"))return;u.searchParams.set("class",c);a.setAttribute("href",u.href)})})()`;

export const withTopLinks = (html: string) =>
  `${html}<script>${CARRY_CLASS};${TOP_LINKS}</script>`;

// The HTML block marked "whole page", if the page has one.
export function fullPageBlock(
  project: unknown,
): { id: string; html: string; ownHeader: boolean } | null {
  const parsed = parsePage(project);
  if (!parsed.ok) return null;
  for (const sec of parsed.page.sections)
    for (const r of sec.rows)
      for (const c of r.cols)
        for (const e of c.els) {
          if (e.type !== "embed") continue;
          const p = e.props as {
            mode: string;
            html: string;
            full?: boolean;
            ownHeader?: boolean;
          };
          if (p.mode === "html" && p.full && p.html.trim())
            return { id: e.id, html: p.html, ownHeader: p.ownHeader === true };
        }
  return null;
}

export const fullPageCode = (project: unknown): string | null =>
  fullPageBlock(project)?.html ?? null;

const notFound = () => new Response("Not found", { status: 404 });

export function embedDocument(html: string): string {
  if (/^\s*(<!doctype|<html)/i.test(html)) return html;
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><base target="_blank"><style>html,body{margin:0}body{font-family:system-ui,sans-serif}</style></head><body>${html}</body></html>`;
}

export async function handleEmbed(
  host: string,
  pageId: string,
  elementId: string,
): Promise<Response> {
  if (
    !isRenderHost(host, process.env) ||
    !isUuid(pageId) ||
    !/^[A-Za-z0-9_-]{1,80}$/.test(elementId)
  )
    return notFound();
  const [v] = await db()`
    SELECT v.project
    FROM sales.site_page p
    JOIN sales.site s ON s.id = p.site_id
    JOIN sales.page_version v ON v.id = p.active_version_id AND v.status = 'published'
    WHERE p.id = ${pageId} AND s.domain = ${PUBLIC_HOST}`;
  const parsed = v ? parsePage(v.project) : null;
  if (!parsed?.ok) return notFound();
  for (const sec of [
    ...parsed.page.sections,
    ...parsed.page.popups.flatMap((p) => p.sections),
  ])
    for (const r of sec.rows)
      for (const c of r.cols)
        for (const e of c.els) {
          if (e.id !== elementId || e.type !== "embed") continue;
          const p = e.props as {
            mode: string;
            html: string;
            auto?: boolean;
            full?: boolean;
          };
          if (p.mode !== "html" || !p.html.trim()) return notFound();
          const whole = p.full === true;
          return new Response(
            embedDocument(
              whole
                ? withTopLinks(p.html)
                : p.auto
                  ? withAutoHeight(p.html)
                  : p.html,
            ),
            {
              headers: {
                "Content-Type": "text/html; charset=utf-8",
                "Content-Security-Policy": whole ? WHOLE_CSP : EMBED_CSP,
                "X-Content-Type-Options": "nosniff",
                "X-Robots-Tag": "noindex",
                "Referrer-Policy": "no-referrer",
                "Cache-Control": "public, max-age=0, must-revalidate",
                "Netlify-CDN-Cache-Control":
                  "public, s-maxage=31536000, stale-while-revalidate=60",
                "Netlify-Cache-Tag": `page:${pageId}`,
              },
            },
          );
        }
  return notFound();
}
