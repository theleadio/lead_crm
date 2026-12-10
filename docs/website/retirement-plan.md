# Retiring public page rendering in the CRM

Status: plan, 10 Dec 2026. Nothing here is removed in the PR that adds `/api/website/*`.

## Until cutover (nothing changes)

The CRM keeps serving `/certifications/*` (PR #168), the `/site-render` route, the
`/api/site/*` browser endpoints and the Sites & Funnels editor. thelead.io still
proxies to it. The new `website` schema and `/api/website/*` routes sit unused.

## Cutover order

1. Shawn approves; apply migration 031 on production; run
   `npm run website:import` (dry run, then `--apply`).
2. Shawn runs `scripts/website-editor-role.sql`; Zhixuan gets the role's connection
   string. Set `WEBSITE_API_SECRET` on the CRM (Netlify) and on the Astro site.
3. Zhixuan builds the Astro page route, the editor (AI365 sign-in; add the
   thelead.io return URL on the AI365 side) and the forwarding routes
   (`docs/website/astro-api.md`). Test on a deploy preview with the test class.
4. Compare each imported page with the CRM's own render. Remove the proxy rules for
   `/certifications/*`, `/site/*`, `/api/site/*` on thelead.io when Astro serves them.
5. From then on pages are edited only in Astro. **Freeze the CRM Sites editor**
   (read only) the day Astro goes live, so the two copies cannot drift.

## After Astro has been live and stable (a separate, later PR)

Remove from the CRM, in this order:

- the `/certifications` and `/site-render` routes, `SITE_RENDER_TEST_HOSTS`,
  `SITE_API_TEST_HOSTS`, and the host logic in `lib/sales/sites/host.ts` and `proxy.ts`;
- the browser endpoints `/api/site/*` (the `/api/website/*` ones replace them);
- the Sites & Funnels editor screens (`app/(app)/(crm)/sites`, `website` page) and
  the nav entries; point "Website" at the Astro editor;
- `forms.ts` / `checkout.ts` support for `source: "sales"` (keep `website`).

Keep: the CRM's Sites tables (read only) for one release as a backup, the Stripe
webhook, `crm-api.ts` (the CRM calling its own register/lead endpoints), CAPI queue.
Drop the Sites tables only after Shawn confirms a backup.

## Rollback

Before the freeze: switch the proxy rules on thelead.io back on; the CRM still has the
pages. After the freeze: re-run the import is NOT a rollback (it never overwrites),
so keep the CRM Sites tables until Astro is trusted.
