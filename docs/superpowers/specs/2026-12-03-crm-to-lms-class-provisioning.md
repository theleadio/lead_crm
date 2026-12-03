# CRM → LMS class provisioning (spec for the LMS team)

Status: proposed, 3 Dec 2026. **The LMS endpoint below does not exist yet** as
far as the CRM repo can tell (the LMS repo is not available here). The LMS team
builds it; the CRM client is `lib/sales/lms/provision.ts`.

## In plain words
- Until now the LMS made classes and the CRM copied them in each night.
- Now the CRM asks the LMS to make the class, and the LMS answers with the
  class's id, slug and code. The CRM saves those.
- This unblocks the 2027 landing pages, which need a class code.

## Technical flow
1. Staff create a class in the CRM (draft). It has a CRM id (`class.id`).
2. CRM `POST`s to the LMS `…/api/crm/classes`, signed with the shared secret.
3. LMS creates the cohort (or returns the one already made for that `clientRef`)
   and replies `{ id, slug, code }`.
4. CRM saves `class.lms_cohort_id = id` and `class.code = code` (not built yet,
   see "Not in this PR").
5. The nightly sync then links by `lms_cohort_id` as it does for any linked class.

## Auth
Same as CRM→LMS enrolment notices (`lib/sales/lms/send.ts`), so the LMS reuses
one verifier. The secret never travels:
- `x-lead-timestamp: <unix seconds>` (reject if more than ~5 min off)
- `x-lead-signature: v1=<hex HMAC-SHA256 of "<timestamp>.<raw body>">`
- `idempotency-key: <clientRef>`
- `content-type: application/json`

Open question: which secret. The client uses `LMS_WEBHOOK_SECRET` (the existing
CRM↔LMS secret). `AI365_HANDOFF_SECRET` is for AI365 sign-in and must not be
sent to the LMS. If Shawn means a new dedicated "handoff" secret for the LMS,
only the env name changes.

## Request: `POST /api/crm/classes`
```json
{
  "clientRef": "CRM class uuid (idempotency key)",
  "course": { "id": "uuid", "code": "aaf", "name": "AI Agents Foundation" },
  "requestedCode": "optional, e.g. AAF-2027-01",
  "startDate": "2027-01-10", "endDate": "2027-01-11",
  "startTime": "09:00", "endTime": "18:00",
  "language": "en", "mode": "in_person",
  "venueName": "…", "city": "…", "capacity": 30
}
```
Course matching: CRM course ids equal LMS course ids for synced courses (see
`scripts/sync-lms.ts`). LMS team: confirm, or match on `course.code`.

## Response
- `201` created, `200` replay of the same `clientRef` (same body as 201):
  `{ "id": "<cohort uuid>", "slug": "<slug>", "code": "<class code>" }`
- `code` is the authoritative class code. Today the CRM uses the LMS slug as the
  code, so `code` should equal `slug` unless the LMS says otherwise.
- Errors use `{ "error": { "code": "...", "message": "..." } }`:

| Status | `error.code` | Meaning | CRM retries? |
|---|---|---|---|
| 400 | `invalid` | bad or missing field | no |
| 401 | `bad_signature` | signature or clock skew | no |
| 404 | `course_not_found` | unknown course | no |
| 409 | `code_taken` | `requestedCode` already used | no (pick another) |
| 409 | `idempotency_conflict` | same `clientRef`, different body | no |
| 429, 5xx, timeout | any | LMS busy or down | yes, same `clientRef` |

## Idempotency
`clientRef` (= CRM class id) is unique on the LMS side. Same `clientRef` and same
body returns the original cohort with `200` and never creates a second one. Same
`clientRef` with a different body is `409 idempotency_conflict`.

## Not in this PR
- LMS endpoint (LMS team).
- Saving the reply onto `class` and a button or action that triggers it.
- Reconsidering the 23 Nov rule "classes are managed in the LMS, CRM never
  writes to it" (`lib/classes/lms-lock.ts`, PR #111). A CRM-born, LMS-linked class
  keeps its own code today; with this flow the LMS code replaces it.
