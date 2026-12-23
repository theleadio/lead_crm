# Running the 5-minute jobs from an outside timer

GitHub's own `schedule` trigger is unreliable for busy public repos. Between
8 and 13 Dec 2026, `wati` and `sales-jobs` (both set to every 5 minutes) ran
only about 2 to 3 times a day. Both workflows already accept
`workflow_dispatch`, which GitHub starts straight away, so an outside timer
can call that instead. **No code change is needed**; the `schedule:` lines stay
as a fallback. Both workflows use `concurrency`, so a timer call and a
scheduled run never overlap.

## What Shawn does (about 10 minutes, once)

1. **Make a GitHub token** (GitHub > Settings > Developer settings >
   Fine-grained tokens > Generate new token):
   - Resource owner: `theleadio`. Repository access: **Only select
     repositories** > `lead_crm`. (If the org blocks fine-grained tokens, ask
     Dr Lau to allow them.)
   - Repository permissions: **Actions: Read and write**. Nothing else.
   - Expiry: the longest allowed. Note the date; the timer stops when it ends.
2. **Make a free account at cron-job.org** and add two cron jobs:

   | Title      | URL (POST)                                                                                    | Every |
   | ---------- | --------------------------------------------------------------------------------------------- | ----- |
   | wati       | `https://api.github.com/repos/theleadio/lead_crm/actions/workflows/wati.yml/dispatches`       | 5 min |
   | sales-jobs | `https://api.github.com/repos/theleadio/lead_crm/actions/workflows/sales-jobs.yml/dispatches` | 5 min |

   For both: request method **POST**, request body `{"ref":"main"}`, and these
   headers:
   - `Authorization: Bearer <the token>`
   - `Accept: application/vnd.github+json`
   - `X-GitHub-Api-Version: 2022-11-28`
   - `Content-Type: application/json`
   - `User-Agent: lead-crm-timer`

   GitHub answers **204** when it starts a run. In cron-job.org, turn on
   failure notifications so a bad or expired token is noticed.

3. **Check:** Actions > wati / sales-jobs should show a new run
   ("workflow_dispatch") every 5 minutes.

Optional: do the same for `daily-sync.yml` once a day, since its schedule has
also been skipping. It is currently failing for other reasons (below).

## Things to know

- The token can only start workflows in `lead_crm`. It cannot read secrets or
  push code. Treat it like a password anyway: keep it only in cron-job.org.
- **Cost if the repo is made private:** every run installs packages and takes
  roughly 1 to 2 minutes. At 288 runs a day per workflow, that is far more than
  a private repo's free Actions minutes. On a public repo it is free. Settle
  this before changing visibility (Dr Lau's decision). For a private repo the
  alternative is a small timer endpoint in the app that runs the jobs
  directly; that would be a code change and its own PR.
- Test the call once from a terminal first:
  `curl -X POST -H "Authorization: Bearer $TOKEN" -H "Accept: application/vnd.github+json" -d '{"ref":"main"}' https://api.github.com/repos/theleadio/lead_crm/actions/workflows/wati.yml/dispatches`
  (no output means accepted).

## daily-sync failures (14 Dec)

- `wati-ctwa`: WATI answers 401. Re-paste the current WATI token into the
  `WATI_API_TOKEN` secret (and check `WATI_API_HOST`) under lead_crm >
  Settings > Secrets and variables > Actions.
- `ads`: Meta answers 403 `(#200) Ad account owner has NOT grant ads_management
or ads_read`. This is a permission on the token, not a code fault. Make a
  token for a Meta system user that has **ads_read** and access to the ad
  account, then replace `META_ACCESS_TOKEN`. Check `META_AD_ACCOUNT_ID` too.
