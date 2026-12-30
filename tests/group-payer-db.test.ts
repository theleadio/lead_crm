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

it("a class roster has the newest sign-up on top, and a group payment stays together, buyer first", async () => {
  const ops = await newUser("operations");
  const cls = await newClass();
  const mk = async (name: string, signedUp: string, booker?: string) => {
    const person = await newPerson(name);
    const [e] = await db()`
      INSERT INTO enrolment (person_id, class_id, status, booker_person_id, signed_up_at)
      VALUES (${person}, ${cls}, 'confirmed', ${booker ?? null}, ${signedUp}::timestamptz)
      RETURNING id`;
    return { person, id: e.id as string };
  };
  const oldSolo = await mk("Roster Old Solo", "2026-12-01T10:00:00Z");
  const buyer = await mk("Roster Buyer", "2026-12-10T10:00:00Z");
  const guest = await mk("Roster Guest", "2026-12-29T10:00:00Z", buyer.person);
  const newSolo = await mk("Roster New Solo", "2026-12-20T10:00:00Z");

  const rows = await listRoster(cls, ops);
  const ids = rows.map((r) => r.id);
  // The Enrolled column shows the sign-up date, the date the order follows.
  assert.equal(
    rows.find((r) => r.id === oldSolo.id)?.createdAt,
    "2026-12-01T10:00:00.000Z",
  );
  // The group's newest sign-up (29 Dec) puts it first; buyer before guest;
  // then the 20 Dec solo, then the 1 Dec solo.
  assert.deepEqual(ids, [buyer.id, guest.id, newSolo.id, oldSolo.id]);
});
