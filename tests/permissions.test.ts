import { test } from "node:test";
import assert from "node:assert/strict";
import {
  canAddPersonStandalone,
  canReviewFlagged,
  canWriteCompany,
  canEditEnrolmentPrice,
  canConfirmHrdcMoney,
  canWriteBrochure,
  canWriteCourse,
  canWriteDeal,
  canWriteDealIn,
  canWriteEnrolment,
  ROLES,
  canExportClassLists,
  canExportPeople,
  masksContactDetails,
  mergeAccess,
  permissionFor,
  PermissionError,
  requirePermission,
  type Role,
} from "../lib/auth/permissions.ts";
import { navFor } from "../lib/auth/nav.ts";
import { maskEmail, maskPhone } from "../lib/format/mask.ts";
import { findDuplicate } from "../lib/people/dedupe.ts";
import { bulkPeopleSchema } from "../lib/validation/people-query.ts";

const as = (role: Parameters<typeof permissionFor>[0]["role"]) => ({
  id: "me",
  role,
});

// Spec §15.2: permission checks per role are a must-have automated test.
test("person: sales/support/operations edit, management/marketing read only", () => {
  assert.equal(permissionFor(as("sales"), "person", "write").allowed, true);
  assert.equal(permissionFor(as("support"), "person", "write").allowed, true);
  // Operations: people in full and company edits (23 Dec 2026).
  const ops = as("operations");
  assert.equal(permissionFor(ops, "person", "write").allowed, true);
  assert.equal(permissionFor(ops, "person", "delete").allowed, true);
  assert.equal(canAddPersonStandalone(ops), true);
  assert.equal(canReviewFlagged(ops), true);
  assert.equal(canWriteCompany(ops), true);
  assert.equal(
    permissionFor(as("management"), "person", "write").allowed,
    false,
  );
  assert.equal(permissionFor(as("marketing"), "person", "read").allowed, true);
  assert.equal(
    permissionFor(as("marketing"), "person", "write").allowed,
    false,
  );
  assert.equal(permissionFor(as("sales"), "person", "delete").allowed, false);
  assert.equal(
    permissionFor(as("super_admin"), "person", "delete").allowed,
    true,
  );
});

test("part_time only reaches assigned people", () => {
  assert.deepEqual(permissionFor(as("part_time"), "person", "read"), {
    allowed: true,
    assignedOnly: true,
  });
  assert.throws(
    () =>
      requirePermission(as("part_time"), "person", "read", {
        recordOwnerId: "someone-else",
      }),
    PermissionError,
  );
  assert.doesNotThrow(() =>
    requirePermission(as("part_time"), "person", "read", {
      recordOwnerId: "me",
    }),
  );
});

test("no-access cells throw", () => {
  assert.throws(
    () => requirePermission(as("marketing"), "enrolment", "read"),
    PermissionError,
  );
  assert.throws(
    () => requirePermission(as("part_time"), "deal", "read"),
    PermissionError,
  );
  assert.throws(
    () => requirePermission(as("management"), "settings", "read"),
    PermissionError,
  );
});

test("deal: read and write per role (§6 deal row)", () => {
  const expected: Record<string, [boolean, boolean]> = {
    super_admin: [true, true],
    management: [true, false],
    marketing: [true, false],
    sales: [true, true],
    support: [true, true],
    operations: [true, false],
    part_time: [false, false],
  };
  for (const [role, [read, write]] of Object.entries(expected)) {
    const v = as(role as Parameters<typeof as>[0]);
    assert.equal(permissionFor(v, "deal", "read").allowed, read, role);
    assert.equal(canWriteDeal(v), write, role);
  }
});

test("export, masking and merge follow the matrix footnotes", () => {
  assert.equal(canExportPeople("super_admin"), true);
  assert.equal(canExportPeople("management"), false);
  assert.equal(canExportPeople("marketing"), false);
  assert.equal(masksContactDetails("marketing"), true);
  assert.equal(masksContactDetails("sales"), false);
  assert.equal(mergeAccess("super_admin"), "full");
  assert.equal(mergeAccess("operations"), "full");
  assert.equal(mergeAccess("sales"), "propose");
  assert.equal(mergeAccess("marketing"), "none");
});

test("masking matches the spec examples", () => {
  assert.equal(maskPhone("012-345 6789"), "012-•••• 6789");
  assert.equal(maskPhone("+60123456789"), "012-•••• 6789");
  assert.equal(maskPhone("12345"), "••••");
  assert.equal(maskPhone(null), null);
  assert.equal(maskEmail("siti@gmail.com"), "s••••@gmail.com");
  assert.equal(maskEmail(null), null);
});

// Spec §15.2: duplicate detection is a must-have automated test.
const existing = [
  {
    id: "a",
    fullName: "Tan Wei Ming",
    emailNorm: "wm@example.com",
    phoneE164: "+60123456789",
    companyNorms: ["acme"],
  },
  {
    id: "b",
    fullName: "Tan Wei Ming",
    emailNorm: null,
    phoneE164: null,
    companyNorms: [],
  },
];

test("dedupe: same email or phone is a hard match", () => {
  const byEmail = findDuplicate(
    {
      fullName: "Someone",
      emailNorm: "wm@example.com",
      phoneE164: null,
      companyNorm: null,
    },
    existing,
  );
  assert.equal(byEmail.kind, "hard");
  const byPhone = findDuplicate(
    {
      fullName: "Someone",
      emailNorm: null,
      phoneE164: "+60123456789",
      companyNorm: null,
    },
    existing,
  );
  assert.deepEqual(byPhone.kind === "hard" && [byPhone.match.id, byPhone.on], [
    "a",
    "phone",
  ]);
});

test("dedupe: same name + same company is a soft match", () => {
  const r = findDuplicate(
    {
      fullName: "tan  wei ming",
      emailNorm: null,
      phoneE164: null,
      companyNorm: "acme",
    },
    existing,
  );
  assert.equal(r.kind === "soft" && r.match.id, "a");
});

test("dedupe: never matches on name alone", () => {
  const r = findDuplicate(
    {
      fullName: "Tan Wei Ming",
      emailNorm: null,
      phoneE164: null,
      companyNorm: null,
    },
    existing,
  );
  assert.equal(r.kind, "none");
});

// Spec §12.2 v1.2: normalised name AND (company | email username | last 7 digits).
const person = (over: Partial<Parameters<typeof findDuplicate>[0]>) => ({
  id: "x",
  fullName: "Tan Mei Ling",
  emailNorm: "tan.ml@gmail.com",
  phoneE164: "+60123456789",
  companyNorms: [],
  ...over,
});

test("dedupe: spelling variants of a name normalise equal", () => {
  const r = findDuplicate(
    {
      fullName: "TAN MEI-LING",
      emailNorm: "tan.ml@acme.com",
      phoneE164: null,
      companyNorm: null,
    },
    [person({})],
  );
  assert.equal(r.kind === "soft" && r.on, "email");
  const r2 = findDuplicate(
    {
      fullName: "Tan Meiling",
      emailNorm: "tan.ml@acme.com",
      phoneE164: null,
      companyNorm: null,
    },
    [person({})],
  );
  assert.equal(r2.kind, "soft");
});

test("dedupe: same name + last 7 phone digits is a soft match", () => {
  const r = findDuplicate(
    {
      fullName: "Tan Mei Ling",
      emailNorm: null,
      phoneE164: "+60193456789",
      companyNorm: null,
    },
    [person({})],
  );
  assert.equal(r.kind === "soft" && r.on, "phone");
});

test("dedupe: signals without a matching name never flag", () => {
  const r = findDuplicate(
    {
      fullName: "Lim Wei Jie",
      emailNorm: "tan.ml@acme.com",
      phoneE164: "+60193456789",
      companyNorm: null,
    },
    [person({})],
  );
  assert.equal(r.kind, "none");
});

test("dedupe: an empty name never soft-matches", () => {
  const r = findDuplicate(
    {
      fullName: "",
      emailNorm: "tan.ml@acme.com",
      phoneE164: null,
      companyNorm: null,
    },
    [person({ fullName: "" })],
  );
  assert.equal(r.kind, "none");
});

test("part_time: no standalone Add person (§6 v1.2)", () => {
  assert.equal(canAddPersonStandalone({ id: "p", role: "part_time" }), false);
  assert.equal(canAddPersonStandalone({ id: "s", role: "sales" }), true);
  assert.equal(canAddPersonStandalone({ id: "m", role: "marketing" }), false);
});

test("bulk body matches §7.1 shape", () => {
  const ok = (b: unknown) => bulkPeopleSchema.safeParse(b).success;
  assert.equal(ok({ personIds: ["a"], action: "add_tag", tagId: "t" }), true);
  assert.equal(
    ok({ personIds: ["a"], action: "assign_owner", ownerId: null }),
    true,
  );
  assert.equal(ok({ personIds: ["a"], action: "add_tag" }), false);
  assert.equal(
    ok({ personIds: Array(501).fill("a"), action: "add_tag", tagId: "t" }),
    false,
  );
});

test("dedupe: a null company never matches; same name alone is not a match", () => {
  const same = { fullName: "Tan Wei Ming", emailNorm: null, phoneE164: null };
  // "N/A" and friends normalise to null in the database, so nothing matches.
  assert.equal(
    findDuplicate({ ...same, companyNorm: null }, existing).kind,
    "none",
  );
  assert.equal(
    findDuplicate({ ...same, companyNorm: "other" }, existing).kind,
    "none",
  );
});

const nav = (role: Parameters<typeof as>[0]) =>
  navFor(as(role)).map((i) => i.label);

test("nav: sidebar shows only areas the role can read (§9 Shell)", () => {
  assert.deepEqual(nav("marketing"), [
    "Dashboard",
    "People",
    "Companies",
    "Deals",
    "Classes",
    "Courses",
    "Tasks",
    "Website",
    // Merged from lead_sales: sales and marketing screens.
    "Email marketing",
    "Social planner",
    "Reports",
  ]);
  assert.ok(nav("operations").includes("Email marketing"));
  assert.ok(!nav("sales").includes("Email marketing"));
  const partTime = nav("part_time");
  for (const hidden of ["Deals", "Enrolments", "Reports", "Settings"])
    assert.ok(!partTime.includes(hidden), hidden);
  // §9.7: every role reads courses, so the link is never hidden.
  for (const role of ROLES) assert.ok(nav(role).includes("Courses"), role);
  // Inbox joined with migration 019, Website with the CRM sign-in hand-off,
  // Payments came back on 22 Dec 2026.
  assert.equal(nav("super_admin").length, 17);
  assert.ok(!nav("management").includes("Settings"));
});

// §9.18 reserved screen: the §6 matrix has no Reports row, so the link rides
// on person read minus part_time's assigned-only kind (O62). Seven roles in,
// part_time out — the only non-trivial rule the reserved screen has.
test("nav: Reports opens for person read that is not assigned-only", () => {
  const withReports: Role[] = [
    "super_admin",
    "management",
    "marketing",
    "sales",
    "support",
    "operations",
    "finance",
  ];
  for (const role of ROLES)
    assert.equal(
      nav(role).includes("Reports"),
      withReports.includes(role),
      role,
    );
  // It sits in the Marketing menu, after Automations.
  const admin = nav("super_admin");
  assert.equal(admin[admin.indexOf("Reports") - 1], "Automations");
});

test("nav: Inbox shows to the roles that see every conversation", () => {
  const withInbox: Role[] = [
    "super_admin",
    "management",
    "support",
    "sales",
    "operations",
    "finance",
  ];
  for (const role of ROLES)
    assert.equal(nav(role).includes("Inbox"), withInbox.includes(role), role);
});

// Payments (back in the menu 22 Dec 2026): the canSeePayments roles, after
// Enrolments in the Programmes menu.
test("nav: Payments shows to the roles that see payments", () => {
  const withPayments: Role[] = [
    "super_admin",
    "management",
    "operations",
    "finance",
    "sales",
  ];
  for (const role of ROLES)
    assert.equal(
      nav(role).includes("Payments"),
      withPayments.includes(role),
      role,
    );
  const admin = nav("super_admin");
  assert.equal(admin[admin.indexOf("Payments") - 1], "Enrolments");
});

// The page editors (lib/auth/handoff.ts): no §6 row, so a role list decides.
test("nav: Website shows to page-editing roles only, before Settings", () => {
  const withWebsite: Role[] = ["super_admin", "management", "marketing"];
  for (const role of ROLES)
    assert.equal(
      nav(role).includes("Website"),
      withWebsite.includes(role),
      role,
    );
  const admin = nav("super_admin");
  assert.ok(admin.indexOf("Website") < admin.indexOf("Settings"));
});

// §6 export CSV row: super_admin full, operations "class lists", nobody else.
test("only super_admin and operations export a class roster", () => {
  const allowed: Role[] = ["super_admin", "operations"];
  for (const role of ROLES)
    assert.equal(
      canExportClassLists({ id: "u", role }),
      allowed.includes(role),
      role,
    );
});

// §6 enrolment row: F R - R R F - E. The two with F and finance's E change an
// enrolment (§9.11); management, sales and support read it; marketing and
// part_time see none.
test("only super_admin, operations and finance change an enrolment", () => {
  const allowed: Role[] = ["super_admin", "operations", "finance"];
  for (const role of ROLES)
    assert.equal(
      canWriteEnrolment({ id: "u", role }),
      allowed.includes(role),
      role,
    );
});

test("six roles read an enrolment, two have none", () => {
  const readers: Role[] = [
    "super_admin",
    "management",
    "sales",
    "support",
    "operations",
    "finance",
  ];
  for (const role of ROLES)
    assert.equal(
      permissionFor({ id: "u", role }, "enrolment", "read").allowed,
      readers.includes(role),
      role,
    );
});

test("enrolment price: super_admin, operations and sales; no one else", () => {
  for (const role of ["super_admin", "operations", "sales"] as const)
    assert.equal(canEditEnrolmentPrice(as(role)), true);
  for (const role of [
    "management",
    "marketing",
    "support",
    "part_time",
  ] as const)
    assert.equal(canEditEnrolmentPrice(as(role)), false);
});

// Finance role (22 Dec 2026): reads everything, writes payments and
// enrolments, edits tasks; no export, merge, settings or audit log.
test("finance: edits people, payments and enrolments, nothing admin", () => {
  const fin = as("finance");
  for (const r of ["deal", "enquiry", "class", "consent"] as const) {
    assert.equal(permissionFor(fin, r, "read").allowed, true, r);
    assert.equal(permissionFor(fin, r, "write").allowed, false, r);
  }
  for (const r of ["person", "payment", "enrolment", "task"] as const) {
    assert.equal(permissionFor(fin, r, "write").allowed, true, r);
    assert.equal(permissionFor(fin, r, "delete").allowed, false, r);
  }
  assert.equal(canWriteEnrolment(fin), true);
  assert.equal(canEditEnrolmentPrice(fin), true);
  assert.equal(canWriteDeal(fin), false);
  assert.equal(canWriteDealIn(fin, "corporate"), true);
  // Since 30 Dec 2026 (Shawn), self-payment deals too.
  assert.equal(canWriteDealIn(fin, "individual"), true);
  assert.equal(canConfirmHrdcMoney(fin), true);
  assert.equal(canAddPersonStandalone(fin), true);
  assert.equal(canWriteCompany(fin), true);
  assert.equal(canReviewFlagged(fin), true);
  assert.equal(canWriteCourse(fin), false);
  assert.equal(canWriteBrochure(fin), true);
  assert.equal(canWriteBrochure(as("operations")), true);
  assert.equal(canWriteBrochure(as("sales")), false);
  assert.equal(canExportPeople("finance"), false);
  assert.equal(canExportClassLists(fin), false);
  assert.equal(mergeAccess("finance"), "none");
  assert.equal(permissionFor(fin, "settings", "read").allowed, false);
  assert.equal(permissionFor(fin, "audit_log", "read").allowed, false);
});

test("HRDC board: deal writers keep both boards; only Finance and super admin confirm money", () => {
  const roles = {
    super_admin: [true, true],
    sales: [true, false],
    support: [true, false],
    operations: [false, false],
    management: [false, false],
    marketing: [false, false],
    part_time: [false, false],
  } as const;
  for (const [role, [write, money]] of Object.entries(roles)) {
    const v = as(role as Parameters<typeof as>[0]);
    assert.equal(canWriteDealIn(v, "corporate"), write, role);
    assert.equal(canWriteDealIn(v, "individual"), write, role);
    assert.equal(canConfirmHrdcMoney(v), money, role);
  }
});
