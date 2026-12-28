import { randomBytes } from "node:crypto";
import { db } from "../sql.ts";
import { applyValues, loadValues } from "./custom-values.ts";
import { createHash } from "node:crypto";
import {
  CARRY_CLASS,
  fullPageBlock,
  SANDBOX_CSP,
  WHOLE_SANDBOX,
} from "./embed.ts";
import { AUTO_HEIGHT } from "./render/auto-height.ts";
import { FONTS_URL } from "./fonts.ts";
import { holdingHtml } from "./holding.ts";
import {
  isPublicHost,
  isRenderHost,
  isWebsitePagePath,
  websitePath,
  PUBLIC_HOST,
  WEBSITE_HOSTS,
  OLD_LINK_FALLBACK,
  withQuery,
} from "./host.ts";
import {
  normalizePath,
  siteSettingsSchema,
  type SiteSettings,
} from "./model.ts";

export { PUBLIC_HOST, isPublicHost };

export type SiteRow = {
  id: string;
  domain: string;
  language: "en" | "zh";
  settings: SiteSettings;
};
export type Resolved =
  | {
      kind: "page";
      pageId: string;
      html: string;
      css: string;
      site: SiteRow;
      values?: Map<string, string>;
      code?: string | null;
      // The whole-page block's element id, for its framed address.
      codeId?: string | null;
      // The whole page has its own top bar: no website header mount.
      codeOwnHeader?: boolean;
      path?: string;
      pageKind?: string;
    }
  | { kind: "redirect"; to: string }
  | { kind: "holding"; language: "en" | "zh"; status: 200 | 404 };

export const toSite = (r: {
  id: string;
  domain: string;
  language: "en" | "zh";
  settings: unknown;
}): SiteRow => {
  const s = siteSettingsSchema.safeParse(r.settings);
  return {
    id: r.id,
    domain: r.domain,
    language: r.language,
    settings: s.success
      ? s.data
      : { pixels: {}, capi: false, paymentMode: "test", seo: {} },
  };
};

// `host` is accepted for the interface; site.localhost (dev) serves the same
// routes as production, so there is one domain to look up.
export async function resolve(
  _host: string,
  rawPath: string,
): Promise<Resolved> {
  const domain = PUBLIC_HOST;
  const path = normalizePath(rawPath);
  const sql = db();
  const [r] =
    await sql`SELECT page_id, redirect_to FROM sales.site_route WHERE domain = ${domain} AND path = ${path}`;
  if (r?.redirect_to) return { kind: "redirect", to: r.redirect_to };
  if (r?.page_id) {
    const [p] = await sql`
      SELECT p.kind AS page_kind, v.project, v.html, v.css, s.id, s.domain, s.language, s.settings
      FROM sales.site_page p
      JOIN sales.page_version v ON v.id = p.active_version_id AND v.status = 'published'
      JOIN sales.site s ON s.id = p.site_id
      WHERE p.id = ${r.page_id}`;
    const whole = p ? fullPageBlock(p.project) : null;
    if (p)
      return {
        kind: "page",
        pageId: r.page_id,
        html: p.html,
        css: p.css,
        site: toSite(p as never),
        values: await loadValues(`${p.html}${p.css ?? ""}`),
        code: whole?.html ?? null,
        codeId: whole?.id ?? null,
        codeOwnHeader: whole?.ownHeader ?? false,
        path,
        pageKind: p.page_kind as string,
      };
  }
  // Unpublished (route kept, no page): holding page. Unknown path: holding + 404.
  const [s] = await sql`
    SELECT language FROM sales.site
    WHERE domain = ${domain} AND (${path} = base_path OR ${path} LIKE base_path || '/%')
    ORDER BY length(base_path) DESC LIMIT 1`;
  return {
    kind: "holding",
    language: (s?.language as "en" | "zh") ?? "en",
    status: r ? 200 : 404,
  };
}

// ---- document ----

const ID_RE = /^[A-Za-z0-9_-]{3,40}$/;
const esc = (s: string) =>
  s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

export const newNonce = () => randomBytes(16).toString("base64");

function pixels(p: SiteSettings["pixels"], nonce: string): string {
  const out: string[] = [];
  const tag = (js: string) => `<script nonce="${nonce}">${js}</script>`;
  if (p.meta && ID_RE.test(p.meta)) {
    out.push(
      tag(
        `!function(f,b,e,v,n,t,s){if(f.fbq)return;n=f.fbq=function(){n.callMethod?n.callMethod.apply(n,arguments):n.queue.push(arguments)};if(!f._fbq)f._fbq=n;n.push=n;n.loaded=!0;n.version='2.0';n.queue=[];t=b.createElement(e);t.async=!0;t.src=v;s=b.getElementsByTagName(e)[0];s.parentNode.insertBefore(t,s)}(window,document,'script','https://connect.facebook.net/en_US/fbevents.js');fbq('init','${p.meta}');fbq('track','PageView');`,
      ),
    );
  }
  if (p.google && /^(G|AW)-/.test(p.google) && ID_RE.test(p.google)) {
    out.push(
      `<script async src="https://www.googletagmanager.com/gtag/js?id=${p.google}"></script>`,
      tag(
        `window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments)}gtag('js',new Date());gtag('config','${p.google}');`,
      ),
    );
  }
  if (p.linkedin && ID_RE.test(p.linkedin)) {
    out.push(
      tag(
        `_linkedin_partner_id='${p.linkedin}';window._linkedin_data_partner_ids=window._linkedin_data_partner_ids||[];window._linkedin_data_partner_ids.push(_linkedin_partner_id);(function(l){if(!l){window.lintrk=function(a,b){window.lintrk.q.push([a,b])};window.lintrk.q=[]}var s=document.getElementsByTagName('script')[0];var b=document.createElement('script');b.type='text/javascript';b.async=true;b.src='https://snap.licdn.com/li.lms-analytics/insight.min.js';s.parentNode.insertBefore(b,s)})(window.lintrk);`,
      ),
    );
  }
  if (p.tiktok && ID_RE.test(p.tiktok)) {
    out.push(
      tag(
        `!function(w,d,t){w.TiktokAnalyticsObject=t;var ttq=w[t]=w[t]||[];ttq.methods=['page','track','identify','instances','debug','on','off','once','ready','alias','group','enableCookie','disableCookie'];ttq.setAndDefer=function(t,e){t[e]=function(){t.push([e].concat(Array.prototype.slice.call(arguments,0)))}};for(var i=0;i<ttq.methods.length;i++)ttq.setAndDefer(ttq,ttq.methods[i]);ttq.load=function(e){var n='https://analytics.tiktok.com/i18n/pixel/events.js';ttq._i=ttq._i||{};ttq._i[e]=[];ttq._t=ttq._t||{};ttq._t[e]=+new Date;var o=d.createElement('script');o.type='text/javascript';o.async=!0;o.src=n+'?sdkid='+e+'&lib='+t;var a=d.getElementsByTagName('script')[0];a.parentNode.insertBefore(o,a)};ttq.load('${p.tiktok}');ttq.page()}(window,document,'ttq');`,
      ),
    );
  }
  return out.join("");
}

// Payment and thank-you steps are never worth indexing (they share the funnel's title and
// description with the landing page, and the thank-you page is a conversion page).
const hiddenKind = (k?: string) => k === "checkout" || k === "thank_you";

function headTags(
  page: {
    pageId?: string;
    path?: string;
    pageKind?: string;
    values?: Map<string, string>;
  },
  site: Pick<SiteRow, "settings">,
  alternates: { lang: string; url: string }[] = [],
): string {
  const { seo, favicon } = site.settings;
  const sub = (t: string) => (page.values ? applyValues(t, page.values) : t);
  return [
    `<title>${sub(esc(seo.title ?? ""))}</title>`,
    page.pageId &&
      `<meta name="lead-page" content="${esc(page.pageId)}"><meta name="lead-variant" content="A">`,
    seo.description &&
      `<meta name="description" content="${sub(esc(seo.description))}">`,
    seo.title && `<meta property="og:title" content="${sub(esc(seo.title))}">`,
    seo.description &&
      `<meta property="og:description" content="${sub(esc(seo.description))}">`,
    seo.image && `<meta property="og:image" content="${esc(seo.image)}">`,
    (seo.noindex || hiddenKind(page.pageKind)) &&
      `<meta name="robots" content="noindex">`,
    `<meta property="og:type" content="website"><meta property="og:site_name" content="LEAD">`,
    seo.image
      ? `<meta name="twitter:card" content="summary_large_image">`
      : `<meta name="twitter:card" content="summary">`,
    page.path &&
      isWebsitePagePath(page.path) &&
      `<meta property="og:url" content="${esc(`https://${WEBSITE_HOSTS[0]}${websitePath(page.path)}`)}">`,
    // Pages under /certifications/ and /programmes-events/ are also served by the website, whose
    // URL is the canonical one.
    page.path &&
      isWebsitePagePath(page.path) &&
      `<link rel="canonical" href="${esc(`https://${WEBSITE_HOSTS[0]}${websitePath(page.path)}`)}">`,
    favicon && `<link rel="icon" href="${esc(favicon)}">`,
    ...alternates.map(
      (a) =>
        `<link rel="alternate" hreflang="${esc(a.lang)}" href="${esc(a.url)}">`,
    ),
  ]
    .filter(Boolean)
    .join("");
}

// A "whole page" HTML block: the author's code as the document itself. The
// sandbox CSP (no allow-same-origin) makes it an opaque origin, as in the embed
// route: no cookies, no access to this site. So no pixels and no runtime.js.
export function codeResponse(
  page: {
    code: string;
    pageId?: string;
    path?: string;
    pageKind?: string;
    values?: Map<string, string>;
  },
  site: Pick<SiteRow, "language" | "settings">,
  headers: Record<string, string>,
): Response {
  const html = `<!doctype html><html lang="${site.language}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${headTags(page, site)}<style>html,body{margin:0}</style></head><body>${page.code}<script>${CARRY_CLASS}</script></body></html>`;
  return new Response(html, {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Content-Security-Policy": [
        ...SANDBOX_CSP,
        "frame-ancestors 'none'",
      ].join("; "),
      "X-Content-Type-Options": "nosniff",
      ...headers,
    },
  });
}

// A whole-page block on a funnel with a tracking pixel: the pixels need a
// real origin (cookies), which the sandboxed document cannot give them. So
// this page carries the head tags, pixels and runtime.js (views, attribution),
// and shows the author's code in a sandboxed frame from the embed route, which
// fills the screen below the website's header and scrolls on its own, so its
// sticky and fixed parts and its vh units behave as on their own page. The
// visitor's query (UTM) is passed to the frame, where the page's own script
// reads it. The website's footer follows once the frame is scrolled through.
// The visitor's query (UTM) and #part go to the frame, so thelead.io/<page>/#pricing
// opens at that section. A later #part change (a top-bar link to #pricing)
// moves the frame too: only the fragment differs, so it scrolls, no reload.
export const WHOLE_JS = `(function(){var f=document.getElementById("lp-whole"),b=f.getAttribute("data-src")+location.search;f.src=b+location.hash;addEventListener("hashchange",function(){f.src=b+location.hash})})()`;

export function wholePageDocument(
  page: {
    pageId: string;
    codeId: string;
    codeOwnHeader?: boolean;
    path?: string;
    pageKind?: string;
    values?: Map<string, string>;
  },
  site: Pick<SiteRow, "language" | "settings">,
  nonce: string,
): string {
  // A design with its own top bar gets no header mount, so the website
  // draws none (it fills the mounts by string replace). The footer stays.
  const header = page.codeOwnHeader
    ? ""
    : `<div id="lead-site-header" data-variant="${page.pageKind === "checkout" ? "logo" : "full"}"></div>`;
  const title = site.settings.seo.title || "Page";
  const src = `/api/site/embed/${encodeURIComponent(page.pageId)}/${encodeURIComponent(page.codeId)}`;
  // The site footer sits under the shell, so the outer page scrolls too. Hide its
  // scrollbar so the visitor sees one; the frame hands the scroll on at its end.
  const css = `html,body{margin:0}html{scrollbar-width:none}html::-webkit-scrollbar{display:none}.lp-shell{display:flex;flex-direction:column;height:100vh;height:100dvh}.lp-shell>#lead-site-header,.lp-shell>header{flex:none}#lp-whole{flex:1;min-height:0;width:100%;border:0;display:block}`;
  return `<!doctype html><html lang="${site.language}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${headTags(page, site)}<style>${css}</style>${pixels(site.settings.pixels, nonce)}</head><body><div class="lp-shell">${header}<iframe id="lp-whole" title="${esc(title)}" data-src="${esc(src)}" sandbox="${WHOLE_SANDBOX}" referrerpolicy="strict-origin-when-cross-origin" allow="fullscreen"></iframe></div><div id="lead-site-footer"></div><script nonce="${nonce}">${WHOLE_JS}</script><script src="/site/runtime.js" defer></script></body></html>`;
}

const hasPixel = (p: SiteSettings["pixels"]) =>
  Boolean(p.meta || p.google || p.linkedin || p.tiktok);

// ponytail: no page-level SEO or linked-language model exists yet, so only
// site SEO is used and `alternates` is supplied by the caller (none today).
export function renderDocument(
  page: {
    html: string;
    css: string;
    pageId?: string;
    path?: string;
    pageKind?: string;
    values?: Map<string, string>;
  },
  site: Pick<SiteRow, "language" | "settings">,
  nonce: string,
  opts: { alternates?: { lang: string; url: string }[] } = {},
): string {
  const { pixels: px } = site.settings;
  // Custom values: {{key}} in body, title and meta text becomes the current (escaped) value.
  const sub = (t: string) => (page.values ? applyValues(t, page.values) : t);
  const key = process.env.TURNSTILE_SITE_KEY ?? "";
  const turnstile = /^[0-9A-Za-z_-]{10,100}$/.test(key)
    ? ` data-turnstile="${esc(key)}"`
    : "";
  // Checkout steps: a WhatsApp button in the corner, as SalesProcess's
  // payment form had (Shawn, 28 Dec). The number is the funnel's Chat widget
  // setting; digits only, so nothing else reaches the link.
  const wa =
    page.pageKind === "checkout"
      ? (site.settings.chatWidget?.whatsapp ?? "").replace(/\D/g, "")
      : "";
  const waBtn = wa
    ? `<a class="lead-wa" href="https://wa.me/${wa}" target="_blank" rel="noopener" aria-label="WhatsApp"><svg viewBox="0 0 32 32" width="30" height="30" aria-hidden="true" fill="#fff"><path d="M16 3a13 13 0 0 0-11.2 19.6L3 29l6.6-1.7A13 13 0 1 0 16 3Zm0 23.7c-2 0-4-.5-5.7-1.6l-.4-.2-3.9 1 1-3.8-.3-.4A10.7 10.7 0 1 1 16 26.7Zm5.9-8c-.3-.2-1.9-1-2.2-1-.3-.1-.5-.2-.7.2l-1 1.2c-.2.2-.4.2-.7.1-.3-.2-1.4-.5-2.6-1.6-1-.9-1.6-1.9-1.8-2.2-.2-.3 0-.5.1-.7l.5-.6.3-.5c.1-.2 0-.4 0-.6l-1-2.4c-.3-.6-.5-.5-.7-.5h-.6c-.2 0-.6.1-.9.4-.3.3-1.2 1.1-1.2 2.8s1.2 3.2 1.4 3.5c.2.2 2.4 3.6 5.7 5 .8.4 1.4.6 1.9.7.8.3 1.5.2 2.1.1.6-.1 1.9-.8 2.2-1.5.3-.7.3-1.3.2-1.5-.1-.1-.3-.2-.6-.4Z"/></svg></a>`
    : "";
  return `<!doctype html><html lang="${site.language}"${turnstile}><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${headTags(page, site, opts.alternates)}<link rel="stylesheet" href="${FONTS_URL}"><link rel="stylesheet" href="/site/runtime.css"><style>${page.css.replace(/<\/style/gi, "<\\/style")}</style>${pixels(px, nonce)}</head><body>${sub(page.html)}${waBtn}<script src="/site/runtime.js" defer></script></body></html>`;
}

// Draft preview inlines HTML blocks as srcdoc, which inherits this policy.
const AUTO_HEIGHT_HASH = `sha256-${createHash("sha256").update(AUTO_HEIGHT).digest("base64")}`;

export function csp(nonce: string): string {
  return `default-src 'self'; script-src 'self' 'nonce-${nonce}' https://connect.facebook.net https://www.googletagmanager.com https://snap.licdn.com https://analytics.tiktok.com https://challenges.cloudflare.com https://js.stripe.com '${AUTO_HEIGHT_HASH}'; frame-src 'self' https:; img-src 'self' data: https:; connect-src 'self' https://www.facebook.com https://connect.facebook.net https://www.google-analytics.com https://*.google-analytics.com https://www.googletagmanager.com https://*.doubleclick.net https://px.ads.linkedin.com https://analytics.tiktok.com https://*.tiktok.com https://challenges.cloudflare.com https://api.stripe.com https://checkout.stripe.com; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; form-action 'self'; base-uri 'none'; frame-ancestors 'none'; object-src 'none'`;
}

export function pageResponse(r: Extract<Resolved, { kind: "page" }>): Response {
  if (r.code && r.codeId && hasPixel(r.site.settings.pixels)) {
    const nonce = newNonce();
    const h = new Headers({
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "public, max-age=0, must-revalidate",
      "Netlify-CDN-Cache-Control":
        "public, s-maxage=31536000, stale-while-revalidate=60",
      "Netlify-Cache-Tag": `page:${r.pageId}`,
      "Content-Security-Policy": csp(nonce),
    });
    if (r.site.settings.seo.noindex || hiddenKind(r.pageKind))
      h.set("X-Robots-Tag", "noindex");
    return new Response(
      wholePageDocument({ ...r, codeId: r.codeId }, r.site, nonce),
      { headers: h },
    );
  }
  if (r.code) {
    return codeResponse({ ...r, code: r.code }, r.site, {
      "Cache-Control": "public, max-age=0, must-revalidate",
      "Netlify-CDN-Cache-Control":
        "public, s-maxage=31536000, stale-while-revalidate=60",
      "Netlify-Cache-Tag": `page:${r.pageId}`,
      ...(r.site.settings.seo.noindex || hiddenKind(r.pageKind)
        ? { "X-Robots-Tag": "noindex" }
        : {}),
    });
  }
  const nonce = newNonce();
  const h = new Headers({
    "Content-Type": "text/html; charset=utf-8",
    "Cache-Control": "public, max-age=0, must-revalidate",
    "Netlify-CDN-Cache-Control":
      "public, s-maxage=31536000, stale-while-revalidate=60",
    "Netlify-Cache-Tag": `page:${r.pageId}`,
    "Content-Security-Policy": csp(nonce),
  });
  if (r.site.settings.seo.noindex || hiddenKind(r.pageKind))
    h.set("X-Robots-Tag", "noindex");
  return new Response(renderDocument(r, r.site, nonce), { headers: h });
}

// The render route's whole behaviour, so it is testable and refuses on its own
// when reached on a non-public host (not only through the proxy's path check).
export async function handleRender(
  host: string,
  path: string,
  search = "",
): Promise<Response> {
  if (!isRenderHost(host, process.env))
    return new Response("Not found", { status: 404 });
  const r = await resolve(host, path);
  const moved = (to: string) =>
    new Response(null, {
      status: 301,
      headers: {
        Location: withQuery(to, search),
        "Cache-Control": "public, max-age=300",
      },
    });
  if (r.kind === "redirect") return moved(r.to);
  if (r.kind === "page") return pageResponse(r);
  // An old ai.thelead.io link with no row of its own goes to the website, not
  // a dead end. Only on the public host itself (test hosts keep the 404), and
  // never for the website's own page paths: thelead.io proxies those here, so
  // a redirect back to thelead.io could loop.
  if (
    r.status === 404 &&
    isPublicHost(host) &&
    !isWebsitePagePath(normalizePath(path))
  )
    return moved(OLD_LINK_FALLBACK);
  return new Response(holdingHtml(r.language), {
    status: r.status,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "X-Robots-Tag": "noindex",
      "Cache-Control": "no-store",
    },
  });
}
