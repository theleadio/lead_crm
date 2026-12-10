# CRM API for the Astro site (thelead.io)

For Zhixuan. Status: proposal in this PR, 10 Dec 2026. Nothing here is live until
`WEBSITE_API_SECRET` is set and migration 031 is applied on production (both need
Shawn's OK).

## The split

- **Astro (thelead.io)** serves the landing, payment and thank-you pages under
  `/certifications/<slug>(-cn)(-payment|-thank-you)`, owns the page editor, and
  stores page content in Supabase (same database as the CRM, schema `website`).
- **CRM (crm.thelead.io)** stays the system of record for people, classes, payments
  and enrolment. It exposes signed data endpoints under `/api/website/*`. The
  browser never calls them; only Astro's server does.
- **Stripe's webhook** stays on `https://crm.thelead.io/api/webhooks/stripe`.
- The visitor's browser talks only to thelead.io.

## Content tables (migration 031)

Schema `website`: `funnel`, `page`, `page_version`, `redirect`. They copy the shape of
the CRM's Sites tables so the existing funnels import 1:1 (`npm run website:import`)
and the page scripts keep working:

| Table | Holds |
|---|---|
| `funnel` | `slug` (unique, e.g. `claude-ai-video-editing-cn`), `name`, `language` (`en`/`zh`), `settings` (jsonb: pixels, `capi`, `paymentMode`, `seo`, `privacyUrl`, `chatWidget.whatsapp`, favicon) |
| `page` | one step: `funnel_id`, `position`, `name`, `path` (unique public path, e.g. `/certifications/claude-ai-video-editing-cn-payment`), `kind` (`page` / `checkout` / `thank_you`), `active_version_id` (null = not live) |
| `page_version` | `html`, `css`, `project` (editor tree, jsonb), `status` (`draft` / `published` / `archived`), `variant` (`A`), `published_at` |
| `redirect` | `from_path` to `to_path` (old addresses) |

A page is live when `active_version_id` points at a `published` version. Publishing =
insert a published version, set `active_version_id`, archive the previous one.

Forms and orders are elements inside `html`: a `<div data-lead="form">` or
`<div data-lead="order">` with a `data-id` and a JSON `data-settings` attribute. The CRM
reads their settings from the published `html`, never from the request, and finds them
with `components()` in `lib/sales/sites/publish.ts`. An editor that produces any other
markup for forms or orders will not work with `/api/website/form` and `/checkout`.
Pages are cleaned and checked before publishing in the CRM (`publishCheck`); the Astro
editor must apply equivalent checks (that is part of building the editor, not done here).

**Database access for the editor:** use the `website_editor` role
(`scripts/website-editor-role.sql`, Shawn runs it once). It can read and write only the
`website` schema. Never put the CRM's `DATABASE_URL` in the Astro site.

## Signing

Every call to `/api/website/*` is signed with `WEBSITE_API_SECRET` (a generated string
of at least 16 characters, set on the Astro site's server and on the CRM; never in the
browser).

```
X-Lead-Timestamp: <unix seconds>
X-Lead-Signature: v1=<hex HMAC-SHA256 of "<timestamp>.<METHOD>.<path?query>.<raw body>">
```

- `METHOD` is upper case. `path?query` is exactly what you request, for example
  `/api/website/page?path=/certifications/claude-ai-mastery&render=1`.
- The body is the exact bytes you send (empty for GET).
- The timestamp may be at most 5 minutes off. A bad or missing signature answers 401;
  an unset secret on the CRM answers 503.

Reference: `signWebsiteRequest` in `lib/website/signature.ts`.

## Endpoints

### `GET /api/website/page?path=/certifications/<slug>[&render=1]`
The live page for a thelead.io path.
- `200` `{ kind:"page", pageId, path, pageKind, funnel:{id,slug,name,language}, settings, html, css, code, values, steps:[{pageId,position,kind,name,path}] }`
  `code` is set when the page is a whole HTML document. `values` are the CRM's custom
  values (`{{key}}`) for you to substitute in `html` and the title.
- With `render=1` it also returns `document: { html, headers }`: the finished HTML
  document the CRM would have served (page scripts, pixels, SEO, canonical) and the
  headers that go with it (`content-security-policy`, `x-robots-tag`). Serving that
  is the shortest route to a page that behaves exactly as today.
- `200` `{ redirect: "/new-path" }` for a retired path. `404` when nothing is live there.
- Not cached by the CRM. Cache it on your side for a short time.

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
`{ embedded:{clientSecret,publishableKey,uiMode} }`, `{ result }`, or an error.
Stripe returns the buyer to `client.origin + <thank-you step path>`; `origin` must be
`PUBLIC_WEBSITE_URL` or in `PUBLIC_ALLOWED_ORIGINS`, otherwise it falls back to
`PUBLIC_WEBSITE_URL`.

### The `client` object (inside the signed body)
The CRM cannot see the visitor, so pass it on:
`{ ip, userAgent, firstTouch, lastTouch, fbp, origin }`. `ip` is the visitor's address
(rate limits and Meta CAPI use it), `firstTouch` / `lastTouch` are the values of the
`lead_first_touch` / `lead_last_touch` cookies, `fbp` the `_fbp` cookie, `origin` the
page's origin (`https://thelead.io`). Without `firstTouch` / `lastTouch`, UTM
attribution is lost.

## What the browser calls on thelead.io

The page script (`/site/runtime.js` and `/site/runtime.css`, in this repo's
`public/site/`) calls these paths on the page's own origin, so Astro needs routes with
the same paths that forward to the endpoints above (adding `client`, signing):

| Browser calls (on thelead.io) | Forward to |
|---|---|
| `GET /api/site/class/<code>` | `GET /api/website/class/<code>` |
| `POST /api/site/coupon` | `POST /api/website/coupon` |
| `POST /api/site/form` | `POST /api/website/form` |
| `POST /api/site/checkout` | `POST /api/website/checkout` |
| `POST /api/site/view` | **not in this PR** (see below) |
| `GET /api/site/embed/...` | **not in this PR** (see below) |

Serve `/site/runtime.js` and `/site/runtime.css` from Astro (copy from `public/site/`,
regenerate with `npm run sales:build-runtime` when it changes). Check the browser's
`Origin` yourself on form, checkout and coupon routes (the CRM no longer can).

## Not in this PR (decisions needed)

- **Page views** (`/api/site/view`): the CRM's counter has a foreign key to the CRM's
  own page table, so it cannot count website-only pages. Answer 204 for now, or count
  views in the website schema (a small follow-up table).
- **HTML embeds** (`/api/site/embed/...`): used by pages with an HTML block. Check
  whether any of the 13 pages use one before go-live.
- **Image uploads** (`/api/site/image`): the editor's image handling is yours.
