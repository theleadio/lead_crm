// "Add several people": seat, price and payment for one person, with answers
// that get lost on the way back. A fake CRM keeps what was really saved.
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { type SeatState, seatAndPay } from "../lib/classes/seat-and-pay.ts";

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

// `lose`: the call that is saved, but whose answer never arrives.
function fakeCrm(classPrice: string | null, lose?: string) {
  const crm = {
    seats: 0,
    payments: [] as { status: string; amountMyr: string }[],
    price: classPrice,
    version: 1,
    status: "payment_pending",
    prices: 0,
  };
  let lost = false;
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    const body = init?.body ? JSON.parse(String(init.body)) : null;
    const version = Number(new Headers(init?.headers).get("If-Match"));
    const stale = () =>
      Response.json(
        { error: { code: "stale_edit", message: "stale" } },
        { status: 409 },
      );
    let res: Response;
    if (method === "GET") {
      return Response.json({
        id: "e1",
        version: crm.version,
        status: crm.status,
        payerType: "company",
        pricePaidMyr: crm.price,
        payments: crm.payments,
      });
    } else if (url === "/api/enrolments") {
      if (crm.seats)
        res = Response.json(
          {
            error: {
              code: "already_enrolled",
              message: "Already in this class.",
              existing: { id: "e1" },
            },
          },
          { status: 409 },
        );
      else {
        crm.seats++;
        res = Response.json({ id: "e1", version: 1 }, { status: 201 });
      }
    } else if (method === "PATCH") {
      if (version !== crm.version) res = stale();
      else {
        crm.price = body.price.pricePaidMyr;
        crm.prices++;
        res = Response.json({ id: "e1", version: ++crm.version });
      }
    } else if (version !== crm.version) res = stale();
    else {
      crm.payments.push({ status: "succeeded", amountMyr: body.amountMyr });
      crm.status = "confirmed";
      crm.version++;
      res = Response.json({}, { status: 201 });
    }
    if (!lost && lose === `${method} ${url}`) {
      lost = true;
      throw new TypeError("Failed to fetch");
    }
    return res;
  }) as typeof fetch;
  return crm;
}

const input = {
  personId: "p1",
  classId: "c1",
  payer: "company" as const,
  amount: "190",
  payment: { paidOn: "2026-12-01", referenceNo: "QT-TEST" },
};

// Press Save, and once more after a failure, as staff would.
async function saveTwice(over: Partial<typeof input> = {}) {
  let state: SeatState = {};
  const keep = (p: SeatState) => (state = { ...state, ...p });
  const go = () =>
    seatAndPay({ ...input, ...over }, state, keep).catch(() => ({
      error: "lost",
    }));
  const first = await go();
  return { first, second: "error" in first ? await go() : null };
}

for (const lose of [
  "POST /api/enrolments",
  "PATCH /api/enrolments/e1",
  "POST /api/payments/manual",
])
  test(`answer lost (${lose}): the next Save finishes, nothing twice`, async () => {
    const crm = fakeCrm("240", lose);
    const { first, second } = await saveTwice();
    assert.ok("error" in first);
    assert.deepEqual(second, { added: true });
    assert.equal(crm.seats, 1);
    assert.equal(crm.price, "190");
    assert.equal(crm.prices, 1);
    assert.equal(crm.payments.length, 1);
  });

test("a seat somebody else added before is not taken over", async () => {
  const crm = fakeCrm("240");
  crm.seats = 1;
  const { first } = await saveTwice();
  assert.deepEqual(first, { error: "Already in this class." });
  assert.equal(crm.price, "240");
  assert.equal(crm.payments.length, 0);
});

test("a class without its own price still gets the price on the seat", async () => {
  const crm = fakeCrm(null);
  assert.deepEqual((await saveTwice({ amount: "780" })).first, { added: true });
  assert.equal(crm.price, "780");
  const free = fakeCrm(null);
  await saveTwice({ amount: "0", payment: undefined });
  assert.equal(free.price, "0");
  const same = fakeCrm("240.00");
  await saveTwice({ amount: "240" });
  assert.equal(same.prices, 0);
});
