# Landing pages on thelead.io: plan B

11 Dec 2026. Approved by Shawn. Diagram, with the call-by-call flows:
https://claude.ai/artifact/GHLLP3mciBCSUdiU8g4AYX

## In one paragraph

Marketing keeps building and publishing landing pages in the CRM editor
(crm.thelead.io, AI365 sign-in). The Astro site on thelead.io asks the CRM for each
published page over a signed API, renders it on request with a short cache, and
forwards the forms, coupon and checkout to the CRM the same way. Certification courses
live at `/certifications/<slug>`; Mastery, workshops and free AI events at
`/programmes-events/<slug>`. Stripe sends the buyer back to the thelead.io thank-you
page; Stripe's webhook stays on crm.thelead.io. ai.thelead.io is shut down with
SalesProcess. Shawn decided (11 Dec): keep 301 redirects from old ai.thelead.io paths
to the thelead.io paths for about a year. That needs Jaman to keep the ai.thelead.io
DNS and a list of old to new paths (a funnel at ai.thelead.io/certifications/x becomes
thelead.io/certifications/x/; paths outside the two prefixes need a mapping from Shawn).

## The five flows

1. **View a page.** Browser asks Astro. On a cache miss Astro calls
   `GET /api/website/page?path=...&render=1` (signed). The CRM returns the finished
   HTML document and its security headers. Astro caches it about 60 seconds, and serves
   the cached copy if the CRM is down.
2. **Class facts and form.** The page script calls Astro's `/api/site/class`, `/form`.
   Astro adds `client` (visitor IP, cookies, user agent), signs, and forwards to
   `/api/website/class` and `/form`. The CRM checks the form against the published page,
   creates the person, touchpoint and deal, and queues the Meta event.
3. **Pay.** Same through `/api/site/coupon` and `/checkout`. The CRM registers, creates
   the Stripe Checkout session with return URL `https://thelead.io/<thank-you path>`,
   and answers with an embedded `clientSecret` or a redirect URL. The card is entered on
   Stripe.
4. **Stripe webhook.** Stripe calls `crm.thelead.io/api/webhooks/stripe` directly. The
   CRM marks the payment, confirms the enrolment and tells the LMS. It does not depend on
   thelead.io.
5. **Edit and publish.** In the CRM editor. The new page shows on thelead.io when
   Astro's cache expires.

## Who does what

| # | Step | Who |
|---|---|---|
| 1 | Approve plan B and the paths | Shawn (done) |
| 2 | This PR: the signed API on the CRM's current pages, both prefixes | Claude |
| 3 | Generate `WEBSITE_API_SECRET`; set it on the CRM (Netlify) and the Astro server | Shawn, Zhixuan |
| 4 | Confirm Astro can render on request; build the two page routes, the four forwarders, serve `/site/runtime.*`, short cache with stale-on-error; test on a deploy preview | Zhixuan |
| 5 | Move each funnel under `/certifications/` or `/programmes-events/` in the editor; Shawn reviews each page before publishing | Claude, Shawn |
| 6 | End-to-end test with the Stripe test card: form, payment, thank-you, webhook, enrolment, Meta events | Claude, Shawn |
| 7 | Point the `/programmes-events/` listing links at the new pages; Shawn checks that no ad, template, QR code or email still uses ai.thelead.io | Zhixuan, Shawn |
| 8 | Live Stripe keys and webhook endpoint | Shawn |
| 9 | Go-live switch; remove test env vars and the test class. Rollback: switch the Astro page routes off so thelead.io goes back to the proxy | Zhixuan, Claude |

## Open questions for Zhixuan

1. Is thelead.io fully static, or does it already have an on-demand (server) setup on Netlify?
2. If static only: can you add on-demand routes for the two prefixes? What does that do to build time and function credits?
3. Can they cache for about 60 seconds and serve the last copy when the CRM is down?
4. Can the four `/api/site/*` routes forward to the CRM, signed, with the visitor's IP and cookies?
5. If 2 to 4 are hard: keep the Netlify proxy that works today for `/certifications/`, and add `/programmes-events/<slug>`. Would that clash with the existing `/programmes-events/` listing page?
6. When can you test on a deploy preview?

## Risks

- Pages depend on the CRM at request time (softened by the stale copy).
- Netlify cost per cache miss is not measured.
- Page-view counting is not covered yet (see `astro-api.md`); HTML embeds have a signed route.
