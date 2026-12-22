# HRDC Board Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Finance follows each HRDC case on its own board, from the website form to money in, and staff send the grant email and WhatsApp from the deal.

**Architecture:** The existing `corporate` pipeline gets real HRDC stages (migration 039) and is labelled HRDC. Stage rules stay in `lib/deals/stage-rules.ts`, and stage moves stay in `moveDealStage()`. Email wording and the submit-by date are pure functions, so the preview and the sent email share one source.

**Tech Stack:** Next.js 16, postgres.js, zod, node:test, Supabase storage, Resend, WATI v3.

**Spec:** `docs/superpowers/specs/2026-12-22-hrdc-board-design.md`

## Global Constraints

- Worktree `C:\Users\zhish\crm-hrdc-board`, branch `feat/hrdc-board`, off company/main b0693c2.
- Read the relevant guide in `node_modules/next/dist/docs/` before writing Next.js code (AGENTS.md).
- DB tests run only on the test DB: `node --env-file=.env.test.local --test --test-concurrency=1 <file>`. Confirm `DATABASE_URL` there is `lead_crm_test` first. Never use `.env.local`, which is production.
- Commit locally. Do not push: every push costs Netlify credits, so Zixuan says when.
- No Claude attribution in commits or PRs.
- No developer jargon on screen: no field names, § numbers or raw stage values.
- No new dependency.
- Stages, in order: `new, submitted, approved, claim, won, lost`. Labels on the HRDC board: New, Submitted, Approved, Claim, **Money in** (stored as `won`), Lost. The word "Won" never shows on an HRDC deal; the Individual board keeps it.
- IC numbers come from `person.ic_number` (migration 038, branch `feat/roster-remark-ic`). Never copy one into another table, an email, a WhatsApp message, a log or an audit row.
- 037 is used by `claude/no-proof-payments` and 038 by `feat/roster-remark-ic`. This plan uses 039; check the number is still free before creating the file.
- `feat/roster-remark-ic` merges before Task 3 starts. Merge main into this branch then.
- Migration 039 is run on production by Zixuan after Shawn's OK, just before the deploy.

## Review Focus

1. **Two staff click Send at once, or one double-clicks:** the customer gets one email. (Task 7)
2. **An HRDC request from someone with an open Individual deal for the same course:** it opens an HRDC deal and leaves the Individual one alone. (Task 4)
3. **Sales tries to move an HRDC deal to Money in:** refused with a message naming Finance, and the card goes back. (Task 2)
4. **The attached "PDF" is a renamed image, or is missing from storage:** refused with a clear message, nothing sent. (Tasks 5 and 7)
5. **A deal moves back from Money in to Claim:** the Money in tick clears, and JD14 and the claim tick stay. (Task 3)

## File map

| File                                                                       | Responsibility                                      |
| -------------------------------------------------------------------------- | --------------------------------------------------- |
| `lib/db/migrations/039_hrdc_board.sql`                                     | stage CHECKs, new columns, moves the open HRDC deal |
| `lib/deals/types.ts`, `stage-rules.ts`, `stage-service.ts`, `hrdc-task.ts` | stages, gates, moves, deadline task                 |
| `lib/deals/hrdc-ticks.ts`                                                  | JD14 and claim ticks                                |
| `lib/deals/hrdc-submit-by.ts`                                              | submit-by date                                      |
| `lib/deals/hrdc-email.ts`                                                  | email wording (pure)                                |
| `lib/deals/hrdc-send.ts`                                                   | sends email and WhatsApp                            |
| `lib/uploads/pdf.ts`                                                       | checks and saves the quotation and brochure         |
| `app/(app)/(crm)/deals/[id]/hrdc-panel.tsx`                                | ticks, quotation, send buttons                      |
| `app/(app)/(crm)/deals/[id]/hrdc-email-dialog.tsx`                         | fields and preview                                  |

---

## PR 1: board, ticks, access

### Task 1: Migration 039

**Files:**

- Create: `lib/db/migrations/039_hrdc_board.sql`, `lib/db/tests/039_hrdc_board_tests.sql`
- Modify: `lib/db/README.md`, `scripts/seed-dev.ts:300-400`

**Interfaces:**

- Produces on `deal`: `hrdc_jd14_at timestamptz`, `hrdc_jd14_by uuid → app_user`, `hrdc_claimed_at timestamptz`, `hrdc_claimed_by uuid → app_user`, `hrdc_email_sent_at timestamptz`.
- Produces on `course`: `hrdc_programme_code text`, `hrdc_brochure_key text`.
- The quotation uses the existing `deal.hrdc_document_key`.

- [ ] **Step 1: Write the SQL test**, in the style of `036_finance_role_tests.sql`. Checks:
  - corporate accepts `submitted`, `approved` and `claim` when company, headcount and funding are set
  - corporate refuses `discovery`, `proposal_sent` and `funding`
  - corporate `submitted` without a company is refused
  - corporate `new` without a company is accepted
  - individual still accepts `engaged` and refuses `submitted`
- [ ] **Step 2: Run it and see it fail**

Run: `node --env-file=.env.test.local scripts/run-sql.ts lib/db/tests/039_hrdc_board_tests.sql`
Expected: FAIL lines for the new stages.

- [ ] **Step 3: Write the migration** in one transaction, safe to run twice. The two old CHECKs have no names of their own, so find them by content:

```sql
DO $$ DECLARE c record; BEGIN
  FOR c IN SELECT conname FROM pg_constraint
    WHERE conrelid = 'deal'::regclass AND contype = 'c'
      AND pg_get_constraintdef(oid) LIKE '%discovery%'
  LOOP EXECUTE format('ALTER TABLE deal DROP CONSTRAINT %I', c.conname); END LOOP;
END $$;
UPDATE deal SET stage = CASE stage WHEN 'discovery' THEN 'new' ELSE 'submitted' END
  WHERE pipeline = 'corporate' AND stage IN ('discovery','proposal_sent','funding');
UPDATE deal SET pipeline = 'corporate'
  WHERE pipeline = 'individual' AND funding_type = 'hrdc' AND stage = 'new' AND deleted_at IS NULL;
```

Then add `deal_stage_pipeline_check` and `deal_hrdc_fields_check` (drop-if-exists first) with the stage lists above. The second requires company, headcount and funding type for a corporate deal outside `new` and `lost`. Then add the columns with `ADD COLUMN IF NOT EXISTS`.

- [ ] **Step 4: Apply it to the test DB twice, then rerun the test.** Expected: all PASS, 0 failed. Note it in `Desktop/learn/task-list.md`, because the test DB is shared.
- [ ] **Step 5: Update the seed.** Map `discovery` to `new`, `proposal_sent` and `funding` to `submitted`. Update the matching README lines.
- [ ] **Step 6: Commit** `feat(db): HRDC stages and fields (039)`

### Task 2: Stages, gates and Finance access

**Files:**

- Modify: `lib/deals/types.ts`, `lib/deals/stage-rules.ts`, `lib/deals/stage-service.ts`, `lib/deals/hrdc-task.ts`, `lib/deals/detail-service.ts`, `lib/auth/permissions.ts`, `app/api/deals/route.ts`, `app/api/deals/[id]/stage/route.ts`
- Test: `tests/deals-stage-rules.test.ts`, `tests/deals-db.test.ts`, `tests/deals-detail-db.test.ts`, `tests/deals-create-db.test.ts`, `tests/permissions.test.ts`, `tests/home.test.ts`, `tests/home-db.test.ts`, `tests/enquiries-view.test.ts`, `tests/deals-validation.test.ts`

**Interfaces:**

- Produces:
  - `STAGES.corporate = ["new","submitted","approved","claim","won","lost"]`
  - `pipelineLabel(p: Pipeline): "Individual" | "HRDC"` in `types.ts`
  - `canWriteDealIn(viewer: Viewer, pipeline: Pipeline): boolean` in `permissions.ts`: `canWriteDeal`, or Finance on `corporate`
  - `canConfirmHrdcMoney(viewer: Viewer): boolean`: super_admin, finance
  - `DealForMove` gains `jd14At: string | null; claimedAt: string | null`
  - `MoveCode` gains `"finance_only"`
  - `switchBoard(dealId: string, to: Pipeline, viewer: Viewer): Promise<void>` in `stage-service.ts`, called inside `updateDeal`'s transaction

- [ ] **Step 1: Write the failing rule tests**, plus `stageLabel("corporate", "won") === "Money in"` and `stageLabel("individual", "won") === "Won"`

```ts
const ready: DealForMove = {
  ...individual,
  pipeline: "corporate",
  stage: "new",
  companyId: "c1",
  headcount: 5,
  fundingType: "hrdc",
  hrdcGrantRef: "G-1",
  hrdcApprovalDate: "2026-12-28",
  jd14At: "2027-01-10",
  claimedAt: "2027-01-12",
};
test("hrdc: each stage names what is missing, earlier stages included", () => {
  const miss = (p: Partial<DealForMove>, to: string) => {
    const r = checkMove({ ...ready, ...p }, to, null);
    return r.ok ? [] : r.missing;
  };
  assert.deepEqual(miss({ companyId: null }, "submitted"), ["companyId"]);
  assert.deepEqual(miss({ hrdcGrantRef: " " }, "submitted"), ["hrdcGrantRef"]);
  assert.deepEqual(miss({ hrdcApprovalDate: null }, "approved"), [
    "hrdcApprovalDate",
  ]);
  assert.deepEqual(miss({ jd14At: null }, "claim"), ["jd14At"]);
  assert.deepEqual(miss({ claimedAt: null }, "won"), ["claimedAt"]);
  assert.deepEqual(miss({ hrdcGrantRef: null }, "claim"), ["hrdcGrantRef"]);
  assert.deepEqual(miss({ hrdcDeadlineDate: null }, "won"), []);
});
```

In `permissions.test.ts`: Finance gets `canWriteDealIn(fin, "corporate") === true` and `canWriteDealIn(fin, "individual") === false`. Sales gets true for both, and `canConfirmHrdcMoney(sales) === false`.

- [ ] **Step 2: Run both files.** Expected: FAIL.
- [ ] **Step 3: Implement the rules.**
  - Missing company, headcount or funding keeps code `corporate_fields_missing`. The other fields use `hrdc_fields_missing`.
  - `CORPORATE_GATED_STAGES = ["submitted","approved","claim","won"]`. `INCOMPLETE_STAGES = ["new"]`.
  - The individual HRDC won rule stays as it is.
  - Labels: `jd14At` "JD14 received", `claimedAt` "HRDC claim submitted".
  - `keepCorporateFieldsMessage` says "An HRDC deal in …" and names New as the stage to go back to.
- [ ] **Step 4: Write the failing DB tests**
  - Sales moving a claim deal to `won` gets `{ kind: "rule", code: "finance_only" }`, and the stage stays `claim`. Finance succeeds.
  - Finance edits and moves a corporate deal. Finance on an individual deal gets `forbidden`.
  - `createDeal` with `pipeline: "corporate"` and no funding type stores `hrdc`.
- [ ] **Step 5: Implement.** `moveDealStage` and `updateDeal` check `canWriteDealIn` after loading the deal row. `createDeal` and the two routes check it with the body's pipeline or leave it to the service. Text for `finance_only`: "Only Finance can mark the money as received."
- [ ] **Step 6: Change the deadline task.** Add `pipeline` to `DealForHrdcTask`. The task is open while a corporate HRDC deal in `new` has a deadline date. Export `completeHrdcDeadlineTask(dealId: string, viewer: Viewer): Promise<void>`, which sets `done_at` and `done_by` and leaves `is_cancelled` false. `moveDealStage` calls it on leaving `new`, and calls `raiseHrdcDeadlineTask` on entering `new`. Test: with a date, new → submitted completes the task, and back to new opens a second one.
- [ ] **Step 7: Switch boards when the funding changes.** Write the failing DB tests first:
  - an Individual deal in `engaged`, funding set to `hrdc`: pipeline `corporate`, stage `new`, headcount 1, one history row and one audit row
  - an Individual deal with headcount 3 keeps 3
  - an Individual deal in `won` or `lost`: funding changes, the board does not
  - an Individual deal with a live payment: `invalid` on `fundingType`, "This deal already has a payment. Refund or cancel it first."
  - an HRDC deal in `new`, funding set to `self`: back to Individual `new`, and the HRDC fields are cleared as today
  - an HRDC deal in `submitted`, funding set to `self`: `invalid`, "Move the deal back to New first."

  The edit needs `canWriteDealIn` for the board the deal is on. Reuse `hasLivePayment`.

- [ ] **Step 8: Move the other listed tests to the new stage names, then run all of them.** Expected: PASS. `npx tsc --noEmit` is clean.
- [ ] **Step 9: Commit** `feat(deals): HRDC stages, gates and Finance access`

### Task 3: Ticks, participants and screens

**Files:**

- Create: `lib/deals/hrdc-ticks.ts`, `app/api/deals/[id]/hrdc/route.ts`, `app/(app)/(crm)/deals/[id]/hrdc-panel.tsx`, `tests/hrdc-ticks-db.test.ts`, `tests/hrdc-seat-label.test.ts`
- Modify: `lib/deals/detail-service.ts`, `lib/deals/types.ts`, `lib/deals/format.ts`, `lib/enrolments/service.ts:556-567`, `deal-detail.tsx`, `create-enrolment.tsx`, `[id]/page.tsx`, `deals/page.tsx`, `deals-board.tsx`, `deal-card.tsx`, `new-deal.tsx`, `dashboard/deals-panel.tsx`, `enquiries/context-panel.tsx:281`

**Interfaces:**

- Consumes: `canWriteDealIn`, `canConfirmHrdcMoney`, `pipelineLabel`.
- Produces:
  - `setHrdcTick(dealId: string, tick: "jd14" | "claimed", on: boolean, ifMatch: number, viewer: Viewer): Promise<UpdateResult>`
  - `POST /api/deals/:id/hrdc`, body `{ tick, on }`, If-Match required, answers like PATCH
  - `hrdcSeatLabel(status: string, stage: Stage): string` in `format.ts`
  - `DealDetail.hrdc: { jd14: Tick | null; claimed: Tick | null; hasQuotation: boolean; emailSentAt: string | null }`, with `Tick = { at: string; by: string | null }`
  - `DealEnrolment` gains `personId`, `personName` and `icNumber: string | null`

- [ ] **Step 1: Write the failing tests**

```ts
test("seat label", () => {
  assert.equal(
    hrdcSeatLabel("payment_pending", "submitted"),
    "Payment pending",
  );
  assert.equal(hrdcSeatLabel("payment_pending", "approved"), "Confirmed");
  assert.equal(hrdcSeatLabel("attended", "approved"), "Attended");
  assert.equal(hrdcSeatLabel("completed", "approved"), "Class finished");
  assert.equal(hrdcSeatLabel("attended", "claim"), "Claim");
  assert.equal(hrdcSeatLabel("cancelled", "claim"), "Cancelled");
  assert.equal(hrdcSeatLabel("no_show", "claim"), "No show");
});
```

DB tests for ticks:

- sales ticks JD14, and when and who are stored with an audit row
- sales ticking the claim is `forbidden`
- an old version is `stale`
- unticking a tick that the current stage needs is `invalid`, with the message "Move the deal back a stage first."
- won → claim keeps both ticks and clears `won_at`

DB tests for seats: a corporate deal takes an enrolment for a second person, and an individual deal still refuses one. The detail read returns the participant's IC number, or null.

- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement the service and route.** In `createEnrolment`, the deal must belong to the same person unless its pipeline is corporate.
- [ ] **Step 4: Build the screens.**
  - `HrdcPanel` shows on corporate deals: three checkboxes with "22 Dec 2026, by <name>". Money in is checked when the stage is `won`, and ticking it posts `{ toStage: "won" }` to the stage route. A tick the user may not change is disabled.
  - "Create enrolment" on a corporate deal reads "Add participant" and starts with a person search. Move the search out of `new-deal.tsx` into a shared `person-search.tsx`, and use it in both.
  - The participants panel shows name (linked to the person page), class, IC number or "IC missing", and `hrdcSeatLabel`. IC access follows the roster's rule on `feat/roster-remark-ic`; do not widen it.
  - Pages pass `canWriteDealIn` per pipeline instead of one `canWrite`. Every visible "Corporate" for a deal becomes `pipelineLabel`.
  - The header badge, stage history and the "This deal is won with no enrolment yet" hint use "Money in" on HRDC deals.
  - The deadline field on corporate deals is labelled "Submit by". The old "deal in Funding" hint is replaced.
- [ ] **Step 5: Run the tests, `npx tsc --noEmit` and `npm run lint`.** Expected: PASS and clean.
- [ ] **Step 6: Check in a browser** on the test DB and a free port: as Finance, move a deal from New to Money in; as sales, Money in is disabled. Stop the server afterwards.
- [ ] **Step 7: Commit** `feat(deals): HRDC ticks, participants and board labels`

---

## PR 2: forms go to the HRDC board

### Task 4: Route HRDC requests

**Files:**

- Modify: `lib/public/leads.ts`, `lib/public/register.ts`, `lib/validation/public.ts`, `lib/sales/crm/leads.ts:310-342`
- Test: `tests/public-api-db.test.ts`, `tests/public-register-db.test.ts`

**Interfaces:**

- Produces: `leadSchema.headcount: number | null` (1 to 1000).

- [ ] **Step 1: Bring over the 9 Dec work** with `git cherry-pick f9ed682`. Resolve against current `leads.ts`.
- [ ] **Step 2: Change the tests to the new decision**
  - `/register` with `hrdcIntended: true` opens a corporate deal with headcount 1 (it was individual)
  - `/register` without HRDC stays individual
  - a person with an open Individual deal for the same course who then asks for HRDC has two deals, and the Individual row is unchanged
  - the same HRDC form twice gives one deal
- [ ] **Step 3: Run them.** Expected: the `/register` HRDC test FAILS.
- [ ] **Step 4: Implement.** Remove `LeadContext.registration`. `register()` passes `headcount: input.hrdcIntended ? 1 : null`. Apply the same pipeline choice and same-pipeline reuse in `lib/sales/crm/leads.ts` (Meta lead forms), without headcount.
- [ ] **Step 5: Run both files and `tests/sales/meta-webhook-db.test.ts`.** Expected: PASS.
- [ ] **Step 6: Commit** `feat(public): HRDC requests open on the HRDC board`

---

## PR 3: files and email

### Task 5: Quotation and brochure

**Files:**

- Create: `lib/uploads/pdf.ts`, `app/api/deals/[id]/quotation/route.ts`, `app/api/courses/[id]/brochure/route.ts`, `components/pdf-upload.tsx`, `tests/hrdc-files-db.test.ts`
- Modify: `lib/validation/course.ts`, `lib/courses/service.ts`, `course-form-dialog.tsx`, `courses/[id]/page.tsx`, `hrdc-panel.tsx`

**Interfaces:**

- Consumes: `proofKeyFor(prefix)`, `proofKeyBelongsTo(key, prefix)`, `signUpload`, `signRead`, `readObject`, `verifyProof`.
- Produces:
  - `checkPdf(key: string, prefix: string, read?: typeof readObject): Promise<{ ok: true; bytes: Uint8Array } | { ok: false; message: string }>`
  - both routes: `PUT` returns `{ uploadUrl, key }`, `POST { key }` checks and saves, `GET` redirects to a 60-second link
  - `CourseListItem.hrdcProgrammeCode: string | null` and `hasBrochure: boolean`

- [ ] **Step 1: Write the failing tests** with a fake `read`:
  - PDF bytes pass
  - PNG bytes give "Upload a PDF file."
  - no object gives "The file didn't upload. Try again."
  - over 10 MB names the size and the limit
  - a key made for deal A is refused on deal B
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.** Prefixes are `deal/<id>` and `course/<id>`. The quotation uses `canWriteDealIn`, the brochure `canWriteCourse`. Both saves write an audit row. The programme code is trimmed, up to 50 characters, and blank becomes null.
- [ ] **Step 4: Add the screens:** quotation upload and "View quotation" in the HRDC panel; "HRD Corp course code" in the course form; brochure upload on the course page.
- [ ] **Step 5: Run the tests and `npx tsc --noEmit`.** Expected: PASS.
- [ ] **Step 6: Commit** `feat(hrdc): quotation and brochure files`

### Task 6: Submit-by date and wording

**Files:**

- Create: `lib/deals/hrdc-submit-by.ts`, `lib/deals/hrdc-email.ts`
- Test: `tests/hrdc-email.test.ts`

**Interfaces:**

- Consumes: `isWorkingDay(day: number, holidays: Holidays)` from `lib/enquiries/deadline.ts`.
- Produces:
  - `submitBy(sentOn: string, holidays: Holidays): string` (ISO dates)
  - `tooCloseToClass(submitBy: string, classStart: string | null): boolean`
  - `type HrdcEmailFields = { name: string; programme: string; programmeCode: string; submitBy: string; participants: string; claudeNote: boolean }`
  - `hrdcEmail(f: HrdcEmailFields): { subject: string; text: string; html: string }`

- [ ] **Step 1: Write the failing tests**

```ts
const hol = new Set(["2026-12-25", "2027-01-01"]);
test("submit-by: +2 days, +2 again until a working day", () => {
  assert.equal(submitBy("2026-12-22", hol), "2026-12-24");
  assert.equal(submitBy("2026-12-23", hol), "2026-12-29"); // 25 holiday, 27 Sunday
  assert.equal(submitBy("2026-12-24", hol), "2026-12-28"); // 26 Saturday
  assert.equal(submitBy("2026-12-30", hol), "2027-01-05"); // 1 Jan holiday, 3 Jan Sunday
});
test("too close: under 3 days before the class", () => {
  assert.equal(tooCloseToClass("2026-12-24", "2026-12-27"), false);
  assert.equal(tooCloseToClass("2026-12-24", "2026-12-26"), true);
  assert.equal(tooCloseToClass("2026-12-24", null), false);
});
```

For the email, assert:

- the full `text` for Kim Yeng, `10001793595`, "AI Business Professional" and 22 Dec 2026 equals the spec's wording
- the Claude lines and the participants block are gone when switched off or blank
- a name of `<b>x</b>` is escaped in `html`
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement**, copying the wording from the spec. `submitBy` throws after 366 days, like `nextWorkingDay`.
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(hrdc): submit-by date and grant email wording`

### Task 7: Send the email

**Files:**

- Create: `lib/deals/hrdc-send.ts`, `app/api/deals/[id]/hrdc-email/route.ts`, `hrdc-email-dialog.tsx`, `tests/hrdc-send-db.test.ts`
- Modify: `hrdc-panel.tsx`

**Interfaces:**

- Consumes: `checkPdf`, `hrdcEmail`, `submitBy`, `raiseHrdcDeadlineTask`, `loadHolidays` from `lib/enquiries/routing.ts`.
- Produces:
  - `hrdcEmailDraft(dealId: string, viewer: Viewer)` returns `{ to: string | null; fields: HrdcEmailFields; classStart: string | null; missing: string[] }`, or not_found / forbidden
  - `sendHrdcEmail(dealId, fields, ifMatch, viewer, deps: { fetchImpl?: typeof fetch; read?: typeof readObject; env?: Record<string, string | undefined> })` returns `{ kind: "sent" | "not_found" | "forbidden" | "stale" | "not_configured" | "send_failed" } | { kind: "invalid"; message: string }`
  - route: `GET` is the draft, `POST` sends

- [ ] **Step 1: Write the failing DB tests** with a fake `fetchImpl`:
  - sent: two attachments, `reply_to` is `hi@thelead.io`, `Idempotency-Key` is `hrdc-email-<dealId>-v<version>`, the deadline and `hrdc_email_sent_at` are saved, and one open task is due on the submit-by date
  - two sends with the same version use the same key, and the second returns `stale` or sends nothing new
  - no email address, no quotation or no brochure: `invalid`, `fetchImpl` not called
  - the quotation is a PNG: `invalid`, not called
  - Resend answers 500: `send_failed`, deal unchanged
  - Finance may send; marketing is `forbidden`
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement** in this order: check the version, check both files, call Resend, then update the deal and task in one transaction. Attachments are base64, named `Quotation.pdf` and `Brochure.pdf`. Time out after 20 seconds. Log the status only, never the body. The audit row holds the fields but not the address.
- [ ] **Step 4: Build the dialog:** one input per field, live preview from `hrdcEmail`, missing items listed with Send disabled, and an amber warning from `tooCloseToClass`. The panel shows "Email sent 22 Dec 2026", and the button then reads "Send again".
- [ ] **Step 5: Run the tests, `npx tsc --noEmit` and lint.** Expected: PASS.
- [ ] **Step 6: Send one real email** to Zixuan's own address after asking. Check both attachments open and the wording matches.
- [ ] **Step 7: Commit** `feat(hrdc): send the grant email from the deal`

---

## PR 4: WhatsApp

### Task 8: WhatsApp reminder

**Files:**

- Modify: `lib/deals/hrdc-send.ts`, `hrdc-panel.tsx`
- Create: `app/api/deals/[id]/hrdc-whatsapp/route.ts`
- Test: `tests/hrdc-send-db.test.ts`

**Interfaces:**

- Consumes: `sendInboxTemplate(o, viewer, conversationId, template, params): Promise<ReplyResult>`.
- Produces: `sendHrdcWhatsApp(dealId: string, viewer: Viewer, o: WatiOpts): Promise<ReplyResult | { kind: "forbidden" }>`.

- [ ] **Step 1: Zixuan submits the template in WATI** and waits for Meta's approval. Name `hrdc_grant_reminder`, English:

> Hi {{name}}, we've emailed you the brochure and quotation for your HRD Corp grant application for {{programme}}. Please submit it by {{submit_by}} and send us your Grant ID once done. Thank you. LEAD

- [ ] **Step 2: Write the failing tests:**
  - sends the template with the three params and shows it in the person's inbox thread
  - a person with no thread gets one
  - the number's thread belongs to someone else: `invalid`, nothing sent
  - no phone number, or no submit-by date yet: `invalid`, nothing sent
- [ ] **Step 3: Run.** Expected: FAIL.
- [ ] **Step 4: Implement.** Find or create the thread with the same insert and lock as `claim()` in `lib/sales/wati/sender.ts`, then call `sendInboxTemplate`. The button is enabled only after the email was sent and `watiFromEnv()` is set. A result of `unknown` says: "WhatsApp gave no clear answer. Check WATI before sending again."
- [ ] **Step 5: Run the tests.** Expected: PASS. Then send one real message to Zixuan's own number, after asking.
- [ ] **Step 6: Commit** `feat(hrdc): WhatsApp grant reminder`

---

## Release order

0. Zixuan runs `038_ic_number_remark.sql` on production **before** `feat/roster-remark-ic` merges to main. Without it the roster, person and enrolment pages break. That branch merges first: this one contains it.
1. Shawn hears about migration 039 and the landing-page change before either goes live.
2. Zixuan runs 039 on production, then PR 1 is deployed straight after. In between, only moves on the Corporate board fail, and it has 0 deals.
3. PR 2, PR 3, PR 4 in order.
4. Staff fill in the HRD Corp course code and brochure for each HRDC course before using the email.
5. Shawn updates spec §6, §8.2, §12.5 and §12.6.
