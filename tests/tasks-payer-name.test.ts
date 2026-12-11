// A match_payment task row names the payer, parsed from the notes the Stripe
// webhook writes (recordUnmatched). Both live in this repo, so a change to the
// webhook's wording fails here instead of silently dropping the name.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { payerName } from "../lib/tasks/list.ts";

test("payerName reads the webhook's Payer line", () => {
  const webhook = readFileSync(
    new URL("../lib/sales/payments/stripe-webhook.ts", import.meta.url),
    "utf8",
  );
  assert.ok(
    webhook.includes(
      '`Payer: ${paid.customer.name ?? "no name"}, ${paid.customer.email ?? "no email"}.`',
    ),
    "the webhook's Payer line changed: update payerName() in lib/tasks/list.ts",
  );

  const notes = (payer: string) =>
    `Why: the enrolment does not exist.\nPaid: RM 1500.00 by card.\n${payer}\nStripe checkout session: cs_1.`;
  assert.equal(payerName(notes("Payer: Tan Ah Kow, tan@example.com.")), "Tan Ah Kow");
  // A comma in the name stays with the name.
  assert.equal(
    payerName(notes("Payer: Tan, Ah Kow, tan@example.com.")),
    "Tan, Ah Kow",
  );
  assert.equal(payerName(notes("Payer: Tan Ah Kow, no email.")), "Tan Ah Kow");
  assert.equal(payerName(notes("Payer: no name, tan@example.com.")), null);
  assert.equal(payerName(null), null);
});
