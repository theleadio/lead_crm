# CRM → LMS class provisioning (spec for the LMS team)

Status: proposed, 3 Dec 2026. **The LMS endpoint below does not exist yet** as
far as the CRM repo can tell (the LMS repo is not available here). The LMS team
builds it; the CRM client is `lib/sales/lms/provision.ts`.

## In plain words (the one distinction)
- **The LMS creates the class.** It makes the cohort and generates its own
  `id` (UUID), `slug` and `code`.
- **The CRM triggers it.** The CRM calls the LMS endpoint to create or open
  the class. The LMS never creates a class first and pushes it to the CRM.
- **The CRM may keep its own class code or tracking id** (`crmCode`,
  `clientRef`). That is only a reference sent along. It is not the LMS code,
  and it does not replace anything the LMS generates.
- Calling the endpoint is the CRM's job. Generating the identifiers is the LMS's job.

### Short WhatsApp / team message
> Clarification: the CRM calls the LMS endpoint to create/open the class. The
> LMS creates it and generates its own class code, UUID and slug, and returns
> them. The LMS does not create classes first and push them to the CRM. The CRM
> can keep its own internal class code/tracking id and send it as a reference
> (`crmCode`), but that is not the LMS code. Auth: the CRM signs the call with
> our handoff secret.

## Technical flow
1. Staff create a class in the CRM (draft). It has a CRM id and may have a CRM code.
2. CRM `POST`s to the LMS `/api/crm/classes`, signed with the handoff secret.
3. LMS creates the cohort once per `clientRef` and replies `{ id, slug, code }`.
4. CRM saves `class.lms_cohort_id = id` (and the LMS code/slug) (not built yet).
5. The nightly sync then links by `lms_cohort_id`, as for any linked class.

## Auth
The CRM signs each call with the handoff secret. The secret itself is never sent.
- `x-lead-timestamp: <unix seconds>` (LMS rejects more than 5 min off)
- `x-lead-signature: v1=<hex HMAC-SHA256 of "<timestamp>.<raw body>">`
- `idempotency-key: <clientRef>` (must equal `clientRef` in the body)
- `content-type: application/json`

Same scheme as the CRM to LMS enrolment notices (`lib/sales/lms/send.ts`).
CRM env: `LMS_HANDOFF_SECRET` (falls back to `LMS_WEBHOOK_SECRET`).
**To confirm with Shawn:** that "handoff secret" means the CRM/LMS shared secret
and not `AI365_HANDOFF_SECRET` (that one is for AI365 sign-in and must never be
sent to the LMS), and that signing is acceptable instead of a plain bearer header.

## Request: `POST /api/crm/classes`
```json
{
  "clientRef": "CRM class uuid (idempotency key)",
  "name": "AI Agents Foundation Jan 2027",
  "crmCode": "AAF-2027-01",
  "course": { "id": "uuid", "code": "aaf", "name": "AI Agents Foundation" },
  "startDate": "2027-01-10", "endDate": "2027-01-11",
  "startTime": "09:00", "endTime": "18:00",
  "language": "en", "mode": "in_person",
  "venueName": "…", "city": "…", "capacity": 30
}
```
Only `crmCode`, times, venue, city and capacity are optional.
Course matching: CRM course ids equal LMS course ids for synced courses (see
`scripts/sync-lms.ts`). LMS team: confirm, or match on `course.code`.

## Response
`201` created, `200` replay of the same `clientRef`. Both:
`{ "id": "<LMS cohort uuid>", "slug": "<LMS slug>", "code": "<LMS class code>" }`

| Status | `error.code` | Meaning | CRM retries? |
|---|---|---|---|
| 400 | `invalid` | bad or missing field | no |
| 401 | `bad_signature` | signature or clock skew | no |
| 404 | `course_not_found` | unknown course | no |
| 409 | `idempotency_conflict` | same `clientRef`, different body | no |
| 429, 5xx, timeout | any | LMS busy or down | yes, same `clientRef` |

Errors are `{ "error": { "code", "message" } }`.

## Idempotency
`clientRef` (the CRM class id) is unique on the LMS side. Same `clientRef` and
same body returns the original ids with `200` and never creates a second cohort.
Same `clientRef` with a different body is `409 idempotency_conflict`. The LMS
needs a UNIQUE index on `client_ref` so parallel requests cannot both create.

## Starter code for the LMS team
`docs/superpowers/specs/lms-endpoint-starter/provision-class.ts`: signature
check, field validation, idempotent create, with a `Store` interface to back
with the LMS database. Tested in `tests/sales/lms-endpoint-starter.test.ts`.
The LMS stack is unknown to this repo, so it is framework-neutral.

## Not in this PR
- The LMS endpoint itself (LMS team; starter above).
- Saving the reply onto `class` and a button or action that triggers it.
- Reconsidering the 23 Nov rule "classes are managed in the LMS, CRM never
  writes to it" (`lib/classes/lms-lock.ts`, PR #111). A CRM-born, LMS-linked class
  keeps its own code today. Whether the LMS code replaces it, or the CRM keeps
  both side by side, is not decided.
