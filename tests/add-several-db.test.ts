// "Add several people" on a class: the steps the window takes for one person,
// through the same services as its routes.
import { after } from "node:test";
import assert from "node:assert/strict";
import { listRoster } from "../lib/classes/roster.ts";
import {
  attachMember,
  createCompany,
  getCompanyDetail,
} from "../lib/companies/service.ts";
import {
  createEnrolment,
  getEnrolment,
  updateEnrolmentDetails,
} from "../lib/enrolments/service.ts";
import { recordManualPayment } from "../lib/payments/service.ts";
import { closeDb, db } from "../lib/sql.ts";
import { it, newClass, newPerson, newUser } from "./seed.ts";

after(closeDb);

for (const role of ["super_admin", "operations", "finance"] as const)
  it(`${role}: company-paid seat at its own price, paid by bank transfer`, async () => {
    const viewer = await newUser(role);
    const classId = await newClass();
    const personId = await newPerson("Several Test");
    const co = await createCompany(
      { legalName: "Several Check Sdn Bhd" },
      viewer,
    );
    assert.ok(co.kind === "ok");
    const member = {
      personId,
      isHrContact: false,
      isBillingContact: false,
      replaceCurrent: false,
    };
    assert.equal((await attachMember(co.id, member, viewer)).kind, "attached");

    const seat = await createEnrolment(
      { personId, classId, status: "payment_pending", payerType: "company" },
      viewer,
    );
    assert.ok(seat.kind === "created");
    const priced = await updateEnrolmentDetails(
      seat.id,
      { price: { pricePaidMyr: "190", reason: "Added with several people" } },
      seat.version,
      viewer,
    );
    assert.ok(priced.kind === "ok");
    const payment = {
      enrolmentId: seat.id,
      method: "bank_transfer" as const,
      amountMyr: "190",
      paidOn: "2026-12-01",
      referenceNo: "QT-TEST",
    };
    assert.equal(
      (await recordManualPayment(payment, priced.version, viewer)).kind,
      "ok",
    );
    // Pressed again after a lost answer: not paid twice.
    assert.equal(
      (await recordManualPayment(payment, priced.version, viewer)).kind,
      "stale",
    );
    const [{ n }] =
      await db()`SELECT count(*)::int AS n FROM payment WHERE enrolment_id = ${seat.id}`;
    assert.equal(n, 1);

    const [row] = await listRoster(classId, viewer);
    assert.equal(row.status, "confirmed");
    assert.equal(row.paymentStatus, "paid");
    assert.equal(row.pricePaidMyr, "190.00");
    assert.equal(row.companyName, "Several Check Sdn Bhd");
    assert.equal(row.fundingType, null);

    // The enrolment page links to the company that is paying.
    const detail = await getEnrolment(seat.id, viewer);
    assert.equal(detail?.companyName, "Several Check Sdn Bhd");
    assert.equal(detail?.companyId, co.id);

    // The company's own page counts it, without a deal.
    const page = await getCompanyDetail(co.id, viewer);
    assert.ok(page.kind === "ok");
    assert.equal(page.detail.enrolments?.length, 1);
    assert.equal(page.detail.totalRevenueMyr, "190.00");
  });
