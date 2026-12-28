// Every sortable column heading on every list: each allow-listed sort value
// runs against the database (so no heading can 500), an unknown value is
// refused, and a few columns really order the whole list. Fake data only.
import { after } from "node:test";
import assert from "node:assert/strict";
import { listCompanies } from "../lib/companies/service.ts";
import { listCourses } from "../lib/courses/service.ts";
import { listEnquiries } from "../lib/enquiries/list.ts";
import { listEnrolments } from "../lib/enrolments/list.ts";
import { listClasses } from "../lib/classes/service.ts";
import { listPeople } from "../lib/people/service.ts";
import { listTasks } from "../lib/tasks/list.ts";
import { listPayments, PAYMENT_SORTS } from "../lib/sales/payments/list.ts";
import { closeDb } from "../lib/sql.ts";
import {
  PEOPLE_SORTS,
  peopleListQuerySchema,
} from "../lib/validation/people-query.ts";
import {
  CLASS_SORTS,
  classListQuerySchema,
} from "../lib/validation/class-query.ts";
import {
  ENQUIRY_SORTS,
  enquiryListQuerySchema,
} from "../lib/validation/enquiry-query.ts";
import {
  ENROLMENT_SORTS,
  enrolmentListQuerySchema,
} from "../lib/validation/enrolment-query.ts";
import {
  COURSE_SORTS,
  courseListQuerySchema,
} from "../lib/validation/course.ts";
import { companyListQuerySchema } from "../lib/validation/company.ts";
import { TASK_SORTS, taskListQuerySchema } from "../lib/validation/task.ts";
import { enrol, it, newClass, newPerson, newUser } from "./seed.ts";

after(closeDb);

it("every sort value on every list runs and returns a page", async () => {
  const viewer = await newUser("super_admin");
  const classId = await newClass({ capacity: 10 });
  const personId = await newPerson("Sort Test One", "+60120000001");
  await enrol(classId, "confirmed", { personId, pricePaid: "100.00" });
  const run = async (
    name: string,
    values: readonly string[],
    f: (s: string) => Promise<{ page: { total: number } }>,
  ) => {
    for (const s of values) {
      const r = await f(s);
      assert.ok(r.page.total >= 0, `${name} sort=${s}`);
    }
  };
  await run("people", PEOPLE_SORTS, (sort) =>
    listPeople(peopleListQuerySchema.parse({ sort }), viewer),
  );
  await run("classes", CLASS_SORTS, (sort) =>
    listClasses(classListQuerySchema.parse({ sort }), viewer),
  );
  await run("enquiries", ENQUIRY_SORTS, (sort) =>
    listEnquiries(enquiryListQuerySchema.parse({ sort }), viewer),
  );
  await run("enrolments", ENROLMENT_SORTS, (sort) =>
    listEnrolments(enrolmentListQuerySchema.parse({ sort }), viewer),
  );
  await run("courses", COURSE_SORTS, (sort) =>
    listCourses(courseListQuerySchema.parse({ sort })),
  );
  await run(
    "companies",
    [
      "name",
      "-name",
      "hrdc",
      "-hrdc",
      "people",
      "-people",
      "openDeals",
      "-openDeals",
    ],
    (sort) => listCompanies(companyListQuerySchema.parse({ sort }), viewer),
  );
  await run("tasks", TASK_SORTS, (sort) =>
    listTasks(taskListQuerySchema.parse({ sort }), viewer),
  );
  for (const sort of PAYMENT_SORTS) {
    const r = await listPayments(viewer, { view: "all", sort });
    assert.ok(Array.isArray(r.rows), `payments sort=${sort}`);
  }
});

it("unknown sort values are refused, never passed to SQL", async () => {
  for (const schema of [
    peopleListQuerySchema,
    classListQuerySchema,
    enquiryListQuerySchema,
    enrolmentListQuerySchema,
    courseListQuerySchema,
    companyListQuerySchema,
    taskListQuerySchema,
  ] as const)
    assert.equal(
      schema.safeParse({ sort: "name; DROP TABLE person" }).success,
      false,
    );
});

it("enrolments price sort orders the whole list, both ways", async () => {
  const viewer = await newUser("super_admin");
  const classId = await newClass({ capacity: 10 });
  for (const [n, price] of [
    ["A", "300.00"],
    ["B", "100.00"],
    ["C", "200.00"],
  ]) {
    const personId = await newPerson(
      `Sort ${n}`,
      `+6012000${Math.floor(Math.random() * 9000 + 1000)}`,
    );
    await enrol(classId, "confirmed", { personId, pricePaid: price });
  }
  const prices = async (sort: string) =>
    (
      await listEnrolments(
        enrolmentListQuerySchema.parse({ classId, sort }),
        viewer,
      )
    ).data.map((r) => r.pricePaidMyr);
  assert.deepEqual(await prices("price"), ["100.00", "200.00", "300.00"]);
  assert.deepEqual(await prices("-price"), ["300.00", "200.00", "100.00"]);
});
