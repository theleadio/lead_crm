# Sales scripts and jobs (from lead_sales)

Run with `npm run sales:<name>` (see package.json). They read `DATABASE_URL`
and the same settings as lead_sales.

- Background jobs (`lms-run`, `meta-run`, `automations-run`, `capi-run`,
  `email-run`, `social-run`): run by `.github/workflows/sales-jobs.yml`.
  **That workflow has its schedule switched off.** lead_sales' own
  `schedule` workflow still runs the same jobs against the same database, and
  running both would send every email and notice twice. At the cutover: turn
  lead_sales' schedule off, then uncomment the `schedule:` lines here.
- `migrate.ts`: applies `db/migrations/*.sql` to the `sales` schema only.
- `build-runtime.ts`: rebuilds `public/site/runtime.js` and `runtime.css`.
- `seed-site-templates.ts`, `consent-import.ts`, `lms-backfill.ts`,
  `check-*.ts`: one-off tools.

Tests: `npm run test:sales` needs an EMPTY database with the CRM and sales
migrations applied (counts in the email and automation tests assume no other
people). The CRM's own tests (`npm test`) need the dev seed. Use two databases.
