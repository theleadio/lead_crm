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
- `200` `{ redirect: "/new-path" }` for a retired path. `404` when nothing is live.
- Not cached by the CRM. Cache it for about 60 seconds on your side, and keep serving the
  last copy if the CRM does not answer.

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

## What the browser calls on thelead.io

The page script (`/site/runtime.js` and `/site/runtime.css`, in `public/site/`) calls
these paths on the page's own origin, so Astro needs routes with the same paths:

| Browser calls (on thelead.io) | Astro forwards to |
|---|---|
| `GET /api/site/class/<code>` | `GET /api/website/class/<code>` |
| `POST /api/site/coupon` | `POST /api/website/coupon` |
| `POST /api/site/form` | `POST /api/website/form` |
| `POST /api/site/checkout` | `POST /api/website/checkout` |
| `POST /api/site/view` | **not in this PR** |
| `GET /api/site/embed/...` | **not in this PR** |

Serve `/site/runtime.js` and `/site/runtime.css` from Astro (copy from `public/site/`;
rebuild with `npm run sales:build-runtime` when the runtime changes). Check the browser's
`Origin` yourself on the form, checkout and coupon routes: the CRM no longer sees it.

## Not in this PR

- **Page views** (`/api/site/view`) and **HTML embeds** (`/api/site/embed/...`): the
  CRM's own endpoints still work, but the thelead.io versions need a signed route each.
  Shawn is checking which pages use an embed. Answer 204 for views until then.
- **Fallback if Astro cannot render on request:** keep the Netlify proxy from thelead.io
  to the CRM (it works today for `/certifications/`, PR 168) and add `/programmes-events/`.
  Then none of the above is needed: the CRM serves the pages and its own `/api/site/*`.
