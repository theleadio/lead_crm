// The quotation on an HRDC deal and the brochure on a class (22 Dec 2026):
// PDF only, read from the stored bytes. Each DB test rolls back.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import type { Viewer } from "../lib/auth/permissions.ts";
import {
  createCourse,
  getCourse,
  updateCourse,
} from "../lib/courses/service.ts";
import { brochureKey, saveBrochure } from "../lib/classes/brochure.ts";
import { saveUserGuide, userGuideKey } from "../lib/courses/user-guide.ts";
import { saveQuotation } from "../lib/deals/hrdc-files.ts";
import { closeDb, db, rollbackAfter } from "../lib/sql.ts";
import { checkPdf } from "../lib/uploads/pdf.ts";
import { courseCreateSchema } from "../lib/validation/course.ts";
import { SEED_USERS } from "../scripts/seed-ids.ts";
import { newClass } from "./seed.ts";

after(closeDb);

const it = (name: string, fn: () => Promise<void>) =>
  test(name, { skip: !process.env.DATABASE_URL && "no DATABASE_URL" }, () =>
    rollbackAfter(fn),
  );

const admin: Viewer = { id: SEED_USERS.admin, role: "super_admin" };
const finance: Viewer = { id: SEED_USERS.daphne, role: "finance" };
const sales: Viewer = { id: SEED_USERS.weiPing, role: "sales" };
const marketing: Viewer = { id: SEED_USERS.daphne, role: "marketing" };

const PDF = new TextEncoder().encode("%PDF-1.7 test");
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const stored = (bytes: Uint8Array | null) => async () => bytes;

test("only a stored PDF of up to 10 MB, made for this record, is accepted", async () => {
  const check = async (bytes: Uint8Array | null, key = "deal/a/1") => {
    const r = await checkPdf(key, "deal/a", stored(bytes));
    return r.ok ? "ok" : r.message;
  };
  assert.equal(await check(PDF), "ok");
  assert.equal(await check(PNG), "Upload a PDF file.");
  assert.equal(await check(null), "The file didn't upload. Try again.");
  assert.equal(
    await check(new Uint8Array(0)),
    "The file didn't upload. Try again.",
  );
  const big = new Uint8Array(14 * 1024 * 1024);
  big.set(PDF);
  assert.equal(await check(big), "That file is 14MB. The limit is 10MB.");
  assert.equal(
    await check(PDF, "deal/b/1"),
    "The file didn't upload. Try again.",
  );
});

async function deal(pipeline = "corporate"): Promise<string> {
  const [p] = await db()`
    INSERT INTO person (full_name, email)
    VALUES ('Tan Mei Ling', ${`${crypto.randomUUID()}@lead.test`}) RETURNING id`;
  const [d] = await db()`
    INSERT INTO deal (pipeline, stage, person_id, funding_type)
    VALUES (${pipeline}, 'new', ${p.id}, 'hrdc') RETURNING id`;
  return d.id;
}

it("quotation: Finance saves one, it is audited, and another deal's file is refused", async () => {
  const id = await deal();
  const other = await deal();
  const key = `deal/${id}/${crypto.randomUUID()}`;
  assert.deepEqual(await saveQuotation(id, key, finance, stored(PDF)), {
    kind: "ok",
  });
  const [d] = await db()`SELECT hrdc_document_key FROM deal WHERE id = ${id}`;
  assert.equal(d.hrdc_document_key, key);
  const audit = await db()`
    SELECT user_id FROM audit_log WHERE entity = 'deal' AND entity_id = ${id}
      AND after ? 'hrdc_document_key'`;
  assert.equal(audit.length, 1);

  assert.equal(
    (await saveQuotation(other, key, finance, stored(PDF))).kind,
    "invalid",
  );
  assert.equal(
    (await saveQuotation(id, key, finance, stored(PNG))).kind,
    "invalid",
  );
  assert.equal(
    (await saveQuotation(id, key, marketing, stored(PDF))).kind,
    "forbidden",
  );
  const ind = await deal("individual");
  assert.equal(
    (await saveQuotation(ind, `deal/${ind}/x`, admin, stored(PDF))).kind,
    "not_found",
  );
});

it("course: HRD Corp code is trimmed, blank clears it", async () => {
  const made = await createCourse(
    courseCreateSchema.parse({
      code: `T-${crypto.randomUUID()}`,
      nameEn: "AI Business Professional",
      track: "certification",
      durationDays: 2,
      hrdcProgrammeCode: " 10001793595 ",
    }),
    admin,
  );
  assert.ok(made.kind === "ok");
  const c = await getCourse(made.id);
  assert.equal(c?.hrdcProgrammeCode, "10001793595");

  assert.equal(
    (await updateCourse(made.id, { hrdcProgrammeCode: " " }, c!.version, admin))
      .kind,
    "ok",
  );
  assert.equal((await getCourse(made.id))?.hrdcProgrammeCode, null);
});

it("course: Finance saves its user guide, Sales can't, and another course's file is refused", async () => {
  const course = async () =>
    (
      await db()`
        INSERT INTO course (code, name_en, track, duration_days)
        VALUES (${`T-${crypto.randomUUID()}`}, 'Test', 'workshop', 1) RETURNING id`
    )[0].id as string;
  const id = await course();
  const key = `course/${id}/${crypto.randomUUID()}`;
  const kind = async (k: string, v: Viewer, bytes = PDF) =>
    (await saveUserGuide(id, k, "HRDC User Guide - Test.pdf", v, stored(bytes)))
      .kind;
  assert.equal(await kind(key, sales), "forbidden");
  assert.equal(await kind(`course/${await course()}/x`, finance), "invalid");
  assert.equal(await kind(key, finance, PNG), "invalid");
  assert.equal(await userGuideKey(id), null);
  assert.equal(await kind(key, finance), "ok");
  assert.equal(await userGuideKey(id), key);
  const [c] =
    await db()`SELECT hrdc_user_guide_name AS n FROM course WHERE id = ${id}`;
  assert.equal(c.n, "HRDC User Guide - Test.pdf");
});

it("class: Finance saves its brochure, Sales can't, and another class's file is refused", async () => {
  const id = await newClass();
  const key = `class/${id}/${crypto.randomUUID()}`;
  const kind = async (k: string, v: Viewer) =>
    (await saveBrochure(id, k, v, stored(PDF))).kind;
  assert.equal(await kind(key, sales), "forbidden");
  assert.equal(await kind(`class/${await newClass()}/x`, finance), "invalid");
  assert.equal(await brochureKey(id), null);
  assert.equal(await kind(key, finance), "ok");
  assert.equal(await brochureKey(id), key);
});
