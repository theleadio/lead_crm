# CRM API for the Astro site (thelead.io)

For Zhixuan. Plan B, 11 Dec 2026. The plan and diagrams are in `docs/website/plan.md`.

## The split

- **CRM (crm.thelead.io)** keeps the landing page editor (Sites & Funnels, AI365
  sign-in) and stays the system of record for people, classes, payments and enrolment.
  It publishes pages at `/certifications/<slug>` and `/programmes-events/<slug>`.
- **Astro (thelead.io)** serves those URLs. For each request it asks the CRM for the
  published page over a signed server-to-server API, renders it, and caches it for
  a short time. Forms, coupon and checkout go through Astro to the CRM the same way.
- **Stripe's webhook** stays on `https://crm.thelead.io/api/webhooks/stripe`.
- The visitor's browser talks only to thelead.io.

Nothing here is live until `WEBSITE_API_SECRET` is set. With it unset, every
`/api/website/*` call answers 503.

## Signing

Every call is signed with `WEBSITE_API_SECRET` (a generated string of at least 16
characters, set on the CRM and on the Astro site's server; never in the browser).

```
X-Lead-Timestamp: <unix seconds>
X-Lead-Signature: v1=<hex HMAC-SHA256 of "<timestamp>.<METHOD>.<path?query>.<raw body>">
```

- `METHOD` is upper case. `path?query` is exactly what you request, for example
  `/api/website/page?path=/certifications/claude-ai-mastery&render=1`.
- The body is the exact bytes you send (empty for GET).
- **`<path?query>` is normalized**: the pathname, then the query with parameters sorted by
  name and written as `URLSearchParams` writes them (`/` becomes `%2F`). In JS:
  `const sp = new URLSearchParams(url.search); sp.sort(); const signedPath = url.pathname + (sp.size ? `?${sp}` : "");`
  Example: `/api/website/page?path=%2Fcertifications%2Fx%2F&render=1`. This does not depend on how
  Netlify re-writes the query on the way in. For now the CRM also accepts the query exactly as
  received, so switching is not a flag day; that fallback will be removed later.
- The timestamp may be at most 5 minutes off. A bad or missing signature answers 401.

Reference code: `signWebsiteRequest` in `lib/website/signature.ts`.

## Endpoints

### `GET /api/website/page?path=<path>[&render=1]`

The live page for a public path. Only `/certifications/<slug>` and
`/programmes-events/<slug>` (and their `-cn`, `-payment`, `-thank-you` steps) are
answered; any other path is 404.

- `200` `{ kind:"page", pageId, path, pageKind, funnel:{id,name,language}, settings, html, css, code, values, steps:[{pageId,position,kind,name,path}] }`.
  `steps` are the funnel's live steps in order (landing, payment, thank-you).
- With `render=1` it also returns `document: { html, headers }`: the finished HTML
  document the CRM already serves today (page scripts, pixels, SEO, canonical link) and
  the headers that must go with it (`content-security-policy`, `x-robots-tag`). Serving
  that is the shortest route to a page that behaves exactly as it does now: Astro adds no
  page logic.
- Paths come back with a trailing slash (`/certifications/<slug>/`), the same as the
  canonical link, the funnel steps, and the thank-you URL Stripe returns to, to match
  thelead.io's `trailingSlash: 'always'`. Request paths may have it or not.
- `200` `{ redirect: "/new-path/" }` for a retired path. `404` when nothing is live.
- Not cached by the CRM. Cache it for about 60 seconds on your side, and keep serving the
  last copy if the CRM does not answer.

### `GET /api/website/sitemap`

`200 { paths: ["/certifications/<slug>/", ...] }`: the live landing pages for thelead.io's
sitemap (payment and thank-you steps, drafts and `noindex` funnels left out). Build
`sitemap.xml` from it with `https://thelead.io` in front, and list it in `robots.txt`.
Payment and thank-you pages also carry `noindex` in the document from `render=1`.

### `GET /api/website/class/<code>`

Class facts for an order form: `{ code, name, startDate, endDate, priceMyr, seatsLeft, status }`. 404 for a class that is not public.

### `POST /api/website/coupon`

Body `{ code, client:{ip} }`. `200 { percentOff, amountOffSen }`, `404 invalid`, `429 limited`.

### `POST /api/website/form`

Body: what the browser posts to `/api/site/form` (`pageId, formId, idempotencyKey,
fullName, email, phone, companyName, jobTitle, message, answers, consentMarketing,
landingUrl, referrer`) plus `client`. Answers as `/api/site/form`: `{ after }`, `400
invalid`, `429 limited`, `404 not_found`, `502 unavailable`.

### `POST /api/website/checkout`

Body: the browser's `/api/site/checkout` payload (adds `classCode, companion,
couponCode`) plus `client`. Answers as `/api/site/checkout`: `{ redirect }`,
`{ embedded:{clientSecret,publishableKey,uiMode} }`, `{ result }`, or an error. Stripe
returns the buyer to `https://thelead.io` plus the funnel's thank-you step (or to
`client.origin` when that is `PUBLIC_WEBSITE_URL` or in `PUBLIC_ALLOWED_ORIGINS`).

### The `client` object (inside the signed body)

The CRM cannot see the visitor, so pass it on:
`{ ip, userAgent, firstTouch, lastTouch, fbp, origin }`. `ip` is the visitor's address
(rate limits and Meta CAPI use it), `firstTouch` / `lastTouch` are the values of the
`lead_first_touch` / `lead_last_touch` cookies, `fbp` the `_fbp` cookie, `origin` the
page's origin. Without `firstTouch` / `lastTouch`, UTM attribution is lost.
`ip` is required on `form`, `coupon` and `checkout`: without it they answer
`400 { error: "client_ip_required" }`, so a missing header on your side shows at once
instead of putting every visitor in one rate-limit bucket (429 for all).

## Shared header and footer

The `document.html` from `render=1` has two empty mount points that your site replaces
with its own header and footer (server-side string replace is enough):

- `<div id="lead-site-header" data-variant="full"></div>` first in `<body>`. `data-variant`
  is `logo` on the payment (checkout) step: logo only, no menu and no Register button.
  Every other step is `full`.
- `<div id="lead-site-footer"></div>` last in `<body>`.

Left alone they are empty and invisible. A "whole page" HTML page gets them too, except
that a whole page marked as having its own top bar ("thelead.io top bar: Hide" in the
editor) has no header mount, only the footer: draw no header when the mount is missing.

## What the browser calls on thelead.io

The page script (`/site/runtime.js` and `/site/runtime.css`, in `public/site/`) calls
these paths on the page's own origin, so Astro needs routes with the same paths:

| Browser calls (on thelead.io)              | Astro forwards to                                                                                               |
| ------------------------------------------ | --------------------------------------------------------------------------------------------------------------- |
| `GET /api/site/class/<code>`               | `GET /api/website/class/<code>`                                                                                 |
| `POST /api/site/coupon`                    | `POST /api/website/coupon`                                                                                      |
| `POST /api/site/form`                      | `POST /api/website/form`                                                                                        |
| `POST /api/site/checkout`                  | `POST /api/website/checkout`                                                                                    |
| `GET /api/site/embed/<pageId>/<elementId>` | `GET /api/website/embed/<pageId>/<elementId>` (signed; pass on body, `content-type`, `content-security-policy`) |
| `POST /api/site/view`                      | **not in this PR** (answer 204)                                                                                 |

`/site/runtime.js` and `/site/runtime.css` are static files in this repo (`public/site/`).
Proxy them rather than copying: `/site/*` on thelead.io to `https://crm.thelead.io/site/*`,
so they never drift (rebuilt with `npm run sales:build-runtime`). I have not checked that
crm.thelead.io serves them today (no network access to it from here): please test it on
the deploy preview. Check the browser's
`Origin` yourself on the form, checkout and coupon routes: the CRM no longer sees it.

## Not in this PR

- **Page views** (`/api/site/view`): the CRM's own endpoint still works, but the
  thelead.io version needs a signed route. Answer 204 for views until then.
- **HTML embeds** are covered by `GET /api/website/embed/...` above. To see which
  published pages have one, run in the database (read-only):
  `SELECT DISTINCT r.path, e->>'id' AS element FROM sales.site_page p JOIN sales.page_version v ON v.id=p.active_version_id JOIN sales.site_route r ON r.page_id=p.id, jsonb_path_query(v.project, '$.**.els[*] ? (@.type=="embed" && @.props.mode=="html")') e WHERE v.status='published' AND r.path ~ '^/(certifications|programmes-events)/';`
  (Not run against production by me.)
- **Fallback if Astro cannot render on request:** keep the Netlify proxy from thelead.io
  to the CRM (it works today for `/certifications/`, PR 168) and add `/programmes-events/`.
  Then none of the above is needed: the CRM serves the pages and its own `/api/site/*`.
