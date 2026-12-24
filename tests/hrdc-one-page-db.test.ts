// An HRDC deal worked from its own page (22 Dec 2026): what is filled in moves
// the stage, and the page has the contact, brochure and IC numbers it needs.
import { after } from "node:test";
import assert from "node:assert/strict";
import { getDealDetail, updateDeal } from "../lib/deals/detail-service.ts";
import { setHrdcTick } from "../lib/deals/hrdc-ticks.ts";
import { moveDealStage } from "../lib/deals/stage-service.ts";
import { createPerson } from "../lib/people/service.ts";
import type { DealUpdate } from "../lib/deals/types.ts";
import type { Viewer } from "../lib/auth/permissions.ts";
import { closeDb, db } from "../lib/sql.ts";
import { createEnrolment } from "../lib/enrolments/service.ts";
import { it, newClass, newPerson, newUser } from "./seed.ts";

after(closeDb);

async function company(): Promise<string> {
  const [c] = await db()`
    INSERT INTO company (legal_name) VALUES (${`Co ${crypto.randomUUID()}`}) RETURNING id`;
  return c.id;
}

async function newDeal(companyId: string | null): Promise<string> {
  const [d] = await db()`
    INSERT INTO deal (pipeline, stage, person_id, company_id, headcount, funding_type)
    VALUES ('corporate', 'new', ${await newPerson("Kim Yeng")}, ${companyId}, 1, 'hrdc')
    RETURNING id`;
  return d.id;
}

const read = async (id: string, viewer: Viewer) => {
  const r = await getDealDetail(id, viewer);
  assert.ok(r.kind === "ok");
  return r.deal;
};

const save = async (id: string, body: DealUpdate, viewer: Viewer) => {
  const r = await updateDeal(
    id,
    body,
    (await read(id, viewer)).version,
    viewer,
  );
  assert.ok(r.kind === "ok", JSON.stringify(r));
  return r.deal;
};

it("Grant ID, approval date and JD14 each move the deal on", async () => {
  const finance = await newUser("finance");
  const id = await newDeal(await company());
  assert.equal(
    (await save(id, { hrdcGrantRef: "G-1" }, finance)).stage,
    "quotation_sent",
  );
  const approved = await save(id, { hrdcApprovalDate: "2026-12-28" }, finance);
  assert.equal(approved.stage, "approved");
  assert.equal(approved.stageHistory.length, 2);
  const jd14 = await setHrdcTick(id, "jd14", true, approved.version, finance);
  assert.ok(jd14.kind === "ok");
  assert.equal(jd14.deal.stage, "claim");
  const claimed = await setHrdcTick(
    id,
    "claimed",
    true,
    jd14.deal.version,
    finance,
  );
  assert.ok(claimed.kind === "ok");
  assert.equal(claimed.deal.stage, "claim");
});

it("without a company it waits in Quotation sent, and moves once the company is added", async () => {
  const finance = await newUser("finance");
  const id = await newDeal(null);
  assert.equal(
    (await save(id, { hrdcApprovalDate: "2026-12-28" }, finance)).stage,
    "quotation_sent",
  );
  assert.equal(
    (await save(id, { companyId: await company() }, finance)).stage,
    "approved",
  );
});

it("a deal staff moved back stays there when something else is edited", async () => {
  const finance = await newUser("finance");
  const id = await newDeal(await company());
  await save(id, { hrdcGrantRef: "G-1" }, finance);
  assert.equal(
    (await moveDealStage(id, { toStage: "new" }, finance)).kind,
    "ok",
  );
  assert.equal((await save(id, { amountMyr: "100.00" }, finance)).stage, "new");
  assert.equal((await save(id, { hrdcGrantRef: "G-2" }, finance)).stage, "new");
});

it("the page has the contact's details, hidden from marketing", async () => {
  const id = await newDeal(null);
  const finance = await newUser("finance");
  const { person } = await read(id, finance);
  await db()`UPDATE person SET email = ${`${id}@lead.test`}, phone = '012-345 6789' WHERE id = ${person.id}`;
  const d = await read(id, finance);
  assert.equal(d.contact.email, `${id}@lead.test`);
  assert.equal(d.contact.phone, "012-345 6789");
  assert.equal(typeof d.contact.version, "number");
  assert.equal(d.hrdc.hasBrochure, false);
  assert.equal(d.hrdc.hasUserGuide, false);
  const m = await read(id, await newUser("marketing"));
  assert.ok(!m.contact.email?.includes(id));
  assert.ok(!m.contact.phone?.includes("345"));
});

it("a new participant is saved with the IC number, which the audit log never holds", async () => {
  const r = await createPerson(
    {
      fullName: "Tan Mei Ling",
      preferredLanguage: "en",
      icNumber: "900101-14-5678",
    },
    await newUser("finance"),
  );
  assert.ok(r.kind === "created");
  const [p] =
    await db()`SELECT ic_number FROM person WHERE id = ${r.person.id}`;
  assert.equal(p.ic_number, "900101-14-5678");
  const audit =
    await db()`SELECT after::text AS a FROM audit_log WHERE entity_id = ${r.person.id}`;
  assert.ok(audit.length > 0);
  assert.ok(audit.every((a) => !a.a.includes("900101")));
});

it("Grant approved needs no Grant ID or date, and company details alone don't move a deal", async () => {
  const finance = await newUser("finance");
  const id = await newDeal(null);
  assert.equal(
    (await save(id, { companyId: await company() }, finance)).stage,
    "new",
  );
  assert.equal(
    (await moveDealStage(id, { toStage: "approved" }, finance)).kind,
    "ok",
  );
});

const seat = async (dealId: string, personId: string, viewer: Viewer) => {
  const r = await createEnrolment(
    {
      personId,
      classId: await newClass(),
      dealId,
      status: "payment_pending",
      payerType: "company",
    },
    viewer,
  );
  assert.equal(r.kind, "created", JSON.stringify(r));
};

const worksAt = async (personId: string) =>
  (
    await db()`
      SELECT company_id FROM company_membership
      WHERE person_id = ${personId} AND end_date IS NULL`
  ).map((r) => r.company_id as string);

it("a participant is linked to the deal's company, whichever is saved first", async () => {
  const finance = await newUser("finance");
  const [a, b] = [await company(), await company()];
  const first = await newPerson("First Participant");
  const id = await newDeal(null);
  await seat(id, first, finance);
  assert.deepEqual(await worksAt(first), []);
  await save(id, { companyId: a }, finance);
  assert.deepEqual(await worksAt(first), [a]);
  const second = await newPerson("Second Participant");
  await seat(id, second, finance);
  assert.deepEqual(await worksAt(second), [a]);
  const [audit] = await db()`
    SELECT count(*)::int AS n FROM audit_log l
    JOIN company_membership m ON m.id = l.entity_id
    WHERE l.entity = 'company_membership' AND m.company_id = ${a}`;
  assert.equal(audit.n, 2);
  // The wrong company was picked: its links made for this deal move too.
  await save(id, { companyId: b }, finance);
  assert.deepEqual(await worksAt(first), [b]);
  assert.deepEqual(await worksAt(second), [b]);
});

it("someone who already has a company keeps it", async () => {
  const finance = await newUser("finance");
  const [own, other, third] = [
    await company(),
    await company(),
    await company(),
  ];
  const personId = await newPerson("Has Company");
  await db()`
    INSERT INTO company_membership (person_id, company_id, start_date, created_at)
    VALUES (${personId}, ${own}, '2026-01-01', '2026-01-01')`;
  const id = await newDeal(other);
  await seat(id, personId, finance);
  assert.deepEqual(await worksAt(personId), [own]);
  // Not even when the deal was for their own company and is changed.
  await save(id, { companyId: own }, finance);
  await save(id, { companyId: third }, finance);
  assert.deepEqual(await worksAt(personId), [own]);
});
