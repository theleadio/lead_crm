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
    if (path.startsWith("/sales/payments?"))
      body = { transactions: [{ id: 7 }] };
    else if (path === "/sales/payments/7")
      body = {
        transaction: {
          date: "2026-12-21",
          status: "ready",
          contact_name: "Secret Customer",
          deposit_items: [{ payment_method_id: 3, account_id: 4 }],
        },
      };
    else if (path.startsWith("/sales/invoices?"))
      body = {
        transactions: path.includes("cash") ? [{ id: 1 }, { id: 2 }] : [],
      };
    else if (path === "/v2/lists")
      body = {
        payment_methods: { items: [{ id: 3, name: "Stripe" }] },
        accounts: {
          items: [
            {
              id: 9,
              name: "Assets",
              children: [{ id: 4, name: "Maybank", system_type: "bank_cash" }],
            },
          ],
        },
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
          deposit_items: [{ payment_method_id: 3, account_id: 4, amount: 1 }],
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
  assert.equal(r.latestCashDate, "2026-12-20");
  assert.deepEqual(r.setups, [
    {
      mode: "cash",
      hrd: false,
      lines: [
        {
          account: { id: 20, name: "Sales" },
          tax: { id: 5, name: "SV-8" },
          classification: "008 e-Commerce",
        },
      ],
      payments: [
        {
          method: { id: 3, name: "Stripe" },
          account: { id: 4, name: "Maybank" },
        },
      ],
      count: 2,
      latestDate: "2026-12-20",
      latestNumber: "IV-2",
    },
  ]);
  assert.deepEqual(r.receipts, [
    {
      method: { id: 3, name: "Stripe" },
      account: { id: 4, name: "Maybank" },
      count: 1,
      latestDate: "2026-12-21",
    },
  ]);
  assert.deepEqual(r.methods, [{ id: 3, name: "Stripe" }]);
  assert.deepEqual(r.banks, [{ id: 4, name: "Maybank" }]);
  assert.doesNotMatch(JSON.stringify(r), /Secret/);
  // The one POST reads lists; nothing else is anything but a GET.
  assert.deepEqual(
    seen.filter((s) => s.startsWith("POST")),
    ["POST /v2/lists"],
  );
});

test("says so when the key may not read invoices, or there is none", async () => {
  assert.deepEqual(await readInvoiceSetups(env, fake([], 403)), {
    kind: "not_allowed",
  });
  assert.deepEqual(await readInvoiceSetups({}), { kind: "not_connected" });
});
