// The read-only look at recent invoices, against a fake Bukku: nothing here can
// reach the real service.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readInvoiceSetups } from "../lib/payments/bukku-settings.ts";

const env = { BUKKU_SUBDOMAIN: "sub", BUKKU_ACCESS_TOKEN: "tok" };

function fake(seen: string[], status = 200) {
  return (async (url: string, init: RequestInit) => {
    const path = url.replace("https://api.bukku.my", "");
    seen.push(`${init.method} ${path.split("?")[0]}`);
    let body: unknown;
    if (path.startsWith("/sales/invoices?"))
      body = {
        transactions: path.includes("credit") ? [{ id: 1 }, { id: 2 }] : [],
      };
    else
      body = {
        transaction: {
          number: path.endsWith("1") ? "IV-1" : "IV-2",
          date: path.endsWith("1") ? "2026-12-01" : "2026-12-20",
          status: "ready",
          contact_name: "Secret Customer",
          title: "Course for Secret Customer",
          form_items: [
            {
              account_id: 20,
              account_name: "Sales",
              tax_code_id: 5,
              tax_code: "SV-8",
              classification_code: "008",
              classification_name: "e-Commerce",
              description: "Secret Customer",
            },
          ],
          term_items: [{ term_id: 2, term_name: "NET30", payment_due: "100%" }],
        },
      };
    return new Response(JSON.stringify(body), { status });
  }) as unknown as typeof fetch;
}

test("groups how recent invoices are set up, reading only and naming no one", async () => {
  const seen: string[] = [];
  const r = await readInvoiceSetups(env, fake(seen));
  assert.equal(r.kind, "ok");
  if (r.kind !== "ok") return;
  assert.equal(r.read, 2);
  assert.equal(r.latestCashDate, null);
  assert.deepEqual(r.setups, [
    {
      mode: "credit",
      hrd: false,
      lines: [
        {
          account: { id: 20, name: "Sales" },
          tax: { id: 5, name: "SV-8" },
          classification: "008 e-Commerce",
        },
      ],
      terms: [{ term: { id: 2, name: "NET30" }, days: null, due: "100%" }],
      count: 2,
      latestDate: "2026-12-20",
      latestNumber: "IV-2",
    },
  ]);
  assert.doesNotMatch(JSON.stringify(r), /Secret/);
  // Only reads.
  assert.ok(seen.every((s) => s.startsWith("GET ")));
});

test("says so when the key may not read invoices, or there is none", async () => {
  assert.deepEqual(await readInvoiceSetups(env, fake([], 403)), {
    kind: "not_allowed",
  });
  assert.deepEqual(await readInvoiceSetups({}), { kind: "not_connected" });
});
