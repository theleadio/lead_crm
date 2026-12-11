# Sales scripts and jobs (from lead_sales)

Run with `npm run sales:<name>` (see package.json). They read `DATABASE_URL`
and the same settings as lead_sales.

- Background jobs (`lms-run`, `meta-run`, `automations-run`, `capi-run`,
  `email-run`, `social-run`): run by `.github/workflows/sales-jobs.yml`.
  **That workflow's schedule is on after the cutover.** lead_sales' own
  `schedule` workflow must stay off: running both would send every email and
  notice twice. Roll back by commenting the `schedule:` lines out here and
  turning lead_sales' schedule back on.
- `migrate.ts`: applies `db/migrations/*.sql` to the `sales` schema only.
- `build-runtime.ts`: rebuilds `public/site/runtime.js` and `runtime.css`.
- `seed-site-templates.ts`, `consent-import.ts`, `lms-backfill.ts`,
  `check-*.ts`: one-off tools.

Tests: `npm run test:sales` needs an EMPTY database with the CRM and sales
migrations applied (counts in the email and automation tests assume no other
people). The CRM's own tests (`npm test`) need the dev seed. Use two databases.
