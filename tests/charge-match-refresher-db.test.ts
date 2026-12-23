// A refresher (someone who already took the course) is never matched to an
// older charge (Shawn, 22 Dec 2026). A first-timer with the same charge is.
import { after } from "node:test";
import assert from "node:assert/strict";
import {
  planCharge,
  type SpCharge,
} from "../lib/sales/payments/charge-match.ts";
import { closeDb, db } from "../lib/sql.ts";
import { enrol, it, newCourse, newPerson } from "./seed.ts";

after(closeDb);

async function classWithCode(courseId: string, code: string, start: string) {
  const [c] = await db()`
    INSERT INTO class (course_id, code, start_date, end_date, language, mode,
                       venue_name, venue_address, city, capacity, price_myr,
                       status, is_public)
    VALUES (${courseId}, ${code}, ${start}::date, ${start}::date, 'en', 'in_person',
            'Hub', '1 Jalan Test', 'Kuala Lumpur', 10, '3456', 'open', true)
    RETURNING id`;
  return c.id as string;
}

const charge = (phone: string): SpCharge => ({
  id: `ch_${crypto.randomUUID()}`,
  created: Math.floor(Date.now() / 1000),
  amount: 345600,
  amount_refunded: 0,
  currency: "myr",
  status: "succeeded",
  paid: true,
  payment_intent: null,
  description: "AI Full-Stack Building Certification",
  receipt_email: null,
  receipt_url: null,
  billing_details: { phone },
});

it("a refresher is not matched to an older charge, a first-timer is", async () => {
  const course = await newCourse();
  const tag = crypto.randomUUID().slice(0, 8);
  const earlier = await classWithCode(
    course,
    `ai-full-stack-building-certification-2026-11-20-${tag}`,
    "2026-11-20",
  );
  const later = await classWithCode(
    course,
    `ai-full-stack-building-certification-2027-01-16-${tag}`,
    "2027-01-16",
  );

  const n = () => String(Math.floor(10_000_000 + Math.random() * 89_999_999));
  const refresherPhone = `+6012${n().slice(0, 7)}`;
  const firstPhone = `+6013${n().slice(0, 7)}`;
  const refresher = await newPerson("Refresher Person", refresherPhone);
  const first = await newPerson("First Timer", firstPhone);
  await enrol(earlier, "completed", { personId: refresher });
  const refresherSeat = await enrol(later, "confirmed", {
    personId: refresher,
  });
  const firstSeat = await enrol(later, "confirmed", { personId: first });

  const a = await planCharge(charge(refresherPhone), new Map());
  assert.equal(a?.verdict, "doubtful-refresher");
  assert.equal(a?.enrolmentId, undefined);
  const b = await planCharge(charge(firstPhone), new Map());
  assert.equal(b?.verdict, "exact-match");
  assert.equal(b?.enrolmentId, firstSeat);
  assert.notEqual(b?.enrolmentId, refresherSeat);
});
