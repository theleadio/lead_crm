# Draft: lead_sales folded into lead_crm as one app

**Status:** layout draft for review. Not for merge or deploy. Delete this file when the real merge lands.

## What this branch is
A mechanical copy of lead_sales `main` (d0a2de6) into lead_crm `main` (d2e3399) so the team can review where things go:

| lead_sales | Here |
|---|---|
| `app/(app)/*` pages | `app/(sales)/*` |
| `app/api/*` | `app/api/*` (no path collides with the CRM's) |
| `app/site-render` | `app/site-render` |
| `app/logo.tsx` | `app/sales-logo.tsx` |
| `lib/*` | `lib/sales/*`, with `@/lib/` imports rewritten to `@/lib/sales/` |
| `public/site/*` | `public/site/*` |
| `db/migrations` | `db/migrations` (its `sales`-schema runner, ledger and guard are not wired up here) |
| `sanitize-html` and its types | added to `package.json` |

`tsc --noEmit` and `next build` pass on this branch (run on a machine with no database or environment variables).

## What this branch is not
It is not a working merge. Not done, on purpose, until reviewed:
- `proxy.ts` of lead_sales is **not** merged: no public-host rule for `ai.thelead.io`, and the sales page prefixes are not in the CRM's `CRM_ROUTES`, so those pages are not gated at the proxy.
- Sales pages still call the Supabase sign-in code in `lib/sales/auth`. They must switch to the CRM session (decided: one login, the CRM's).
- `app/(sales)/layout.tsx` has no `<html>` root of its own.
- The duplicated folders `lib/sales/{api,audit.ts,auth,home,lms,payments,sql.ts,wati}` are not merged into the CRM's. `lib/sales/crm/*` copies are not replaced by the originals.
- lead_sales `scripts/`, `tests/`, `docs/`, workflows, `netlify.toml` and the generated `public/site/runtime.js` build step (`build:runtime`) are not brought over.
- No webhook, database, email or social job was run.

See the plan and the collision list in the AI365 project files (`merge/one-app-collision-inventory.md`).
