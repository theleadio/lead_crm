# Payments entered without proof (sign-up sheet)

For people the sign-up sheet shows as paid, where no slip or reference exists in the CRM.
`POST /api/payments/manual-no-proof` makes the same payment as `/api/payments/manual`
(same permission: operations, finance, super admin; same status rules; same `PaymentRecorded`
event and audit row), with these differences:

- no proof file; reference defaults to `SHEET-NO-PROOF`;
- `notes` is required and must say where the amount came from;
- the row is marked `payment.entry_source = 'sheet_no_proof'`, its notes start with
  "No proof available. Source: sign-up sheet.", and `recorded_by` is the person who entered it.

Needs migration `037_payment_no_proof.sql` run first (Supabase SQL editor).

## Find the group

```sql
SELECT p.id, pe.full_name, p.method, p.amount_myr, p.paid_at, p.notes, u.email AS entered_by
FROM payment p
JOIN enrolment e ON e.id = p.enrolment_id
JOIN person pe ON pe.id = e.person_id
LEFT JOIN app_user u ON u.id = p.recorded_by
WHERE p.entry_source = 'sheet_no_proof'
ORDER BY p.created_at;
```

## Undo the whole group (or add `AND p.id IN (...)` for some)

Removes the payments and their queued `PaymentRecorded` events. Enrolment status is left as it is
(these enrolments were already confirmed). If a finance proof turns up later, undo that one row,
then record it normally.

```sql
BEGIN;
DELETE FROM event_outbox
 WHERE type = 'PaymentRecorded'
   AND aggregate_id IN (SELECT id FROM payment WHERE entry_source = 'sheet_no_proof');
DELETE FROM payment WHERE entry_source = 'sheet_no_proof';
COMMIT;
```
