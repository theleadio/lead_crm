// Display only: an RM0 seat covered by the buyer's payment names the buyer on
// the class roster and the person page. Rolled back; skipped without DATABASE_URL.
import { after } from "node:test";
import assert from "node:assert/strict";
import { listRoster } from "../lib/classes/roster.ts";
import { getPersonDetail } from "../lib/people/detail-service.ts";
import { groupIncludedText } from "../lib/enrolments/payment-status-label.ts";
import { closeDb, db } from "../lib/sql.ts";
import { enrol, it, newClass, newPerson, newUser, pay } from "./seed.ts";

after(closeDb);

it("an RM0 seat covered by the buyer's payment names the buyer; the stored price stays 0", async () => {
  const ops = await newUser("operations");
  const cls = await newClass();
  const buyerId = await newPerson("Group Buyer");
  const buyerEnrol = await enrol(cls, "confirmed", { personId: buyerId });
  await db()`UPDATE enrolment SET price_paid_myr = 760 WHERE id = ${buyerEnrol}`;
  await pay(buyerEnrol, { method: "stripe_card", amount: "760.00" });
  const guestId = await newPerson("Group Guest");
  const [g] = await db()`
    INSERT INTO enrolment (person_id, class_id, status, booker_person_id, price_paid_myr)
    VALUES (${guestId}, ${cls}, 'confirmed', ${buyerId}, 0) RETURNING id`;

  const row = (await listRoster(cls, ops)).find((r) => r.id === g.id);
  assert.equal(Number(row?.pricePaidMyr), 0);
  assert.equal(
    groupIncludedText(row?.pricePaidMyr, row?.paymentStatus, row?.bookerName),
    "Included in group payment (Group Buyer)",
  );
  const detail = await getPersonDetail(guestId, ops);
  assert.equal(detail.kind, "ok");
  assert.equal(
    (detail.kind === "ok" ? detail.detail.enrolments : null)?.find(
      (e) => e.id === g.id,
    )?.groupPayer,
    "Group Buyer",
  );
  const buyerRow = (await listRoster(cls, ops)).find(
    (r) => r.id === buyerEnrol,
  );
  assert.equal(
    groupIncludedText(buyerRow?.pricePaidMyr, buyerRow?.paymentStatus),
    null,
  );
});
