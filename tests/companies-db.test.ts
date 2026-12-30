// Integration tests for spec §9.4 Companies against the seeded dev database.
// Each test rolls back. Skipped when DATABASE_URL isn't set.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import type { Viewer } from "../lib/auth/permissions.ts";
import {
  attachMember,
  createCompany,
  getCompanyDetail,
  listCompanies,
  updateCompany,
  updateMembership,
} from "../lib/companies/service.ts";
import { companyListQuerySchema } from "../lib/validation/company.ts";
import { closeDb, db, rollbackAfter } from "../lib/sql.ts";
import { SEED_USERS } from "../scripts/seed-ids.ts";

after(closeDb);

// §7 (v1.7): the version to send back as If-Match.
const companyVersion = async (id: string): Promise<number> => {
  const [row] =
    await db()`SELECT version::int AS version FROM company WHERE id = ${id}`;
  return row.version as number;
};

const it = (name: string, fn: () => Promise<void>) =>
  test(name, { skip: !process.env.DATABASE_URL && "no DATABASE_URL" }, () =>
    rollbackAfter(fn),
  );

const admin: Viewer = { id: SEED_USERS.admin, role: "super_admin" };
const marketing: Viewer = { id: SEED_USERS.daphne, role: "marketing" };
const partTimer: Viewer = { id: SEED_USERS.leeYee, role: "part_time" };

const page = { page: 1, limit: 100 };

it("list: counts people, searches by name, hides deleted (§9.4)", async () => {
  const { data, page: p } = await listCompanies(page, admin);
  assert.ok(data.length > 0 && p.total === data.length);

  const [first] = data;
  const found = await listCompanies(
    { ...page, q: first.legalName.slice(0, 4) },
    admin,
  );
  assert.ok(found.data.some((c) => c.id === first.id));

  await db()`UPDATE company SET deleted_at = now() WHERE id = ${first.id}`;
  const after = await listCompanies(page, admin);
  assert.ok(!after.data.some((c) => c.id === first.id));
});

it("detail: members with flags; deals and revenue follow the role matrix (§6)", async () => {
  const [{ id }] = await db()`
    SELECT company_id AS id FROM company_membership WHERE end_date IS NULL LIMIT 1`;
  const asAdmin = await getCompanyDetail(id, admin);
  assert.ok(asAdmin.kind === "ok");
  assert.ok(asAdmin.detail.members.length > 0);
  assert.notEqual(asAdmin.detail.totalRevenueMyr, null);
  assert.ok(asAdmin.detail.deals && asAdmin.detail.enrolments);

  // Marketing: reads companies and deals, but not payments or enrolments.
  const asMarketing = await getCompanyDetail(id, marketing);
  assert.ok(asMarketing.kind === "ok");
  assert.equal(asMarketing.detail.totalRevenueMyr, null);
  assert.equal(asMarketing.detail.enrolments, null);
});

it("detail: missing id is 404; part-timer sees only their companies", async () => {
  const gone = await getCompanyDetail(
    "00000000-0000-4000-8000-000000000000",
    admin,
  );
  assert.equal(gone.kind, "not_found");
  assert.equal((await getCompanyDetail("nope", admin)).kind, "not_found");

  const mine = await listCompanies(page, partTimer);
  const everyone = await listCompanies(page, admin);
  assert.ok(mine.data.length <= everyone.data.length);
  for (const c of everyone.data.filter(
    (c) => !mine.data.some((m) => m.id === c.id),
  ))
    assert.equal((await getCompanyDetail(c.id, partTimer)).kind, "forbidden");
});

it("list filters: HRDC deal and open deal partition the list (§9)", async () => {
  const all = (await listCompanies(page, admin)).data;
  const yes = (await listCompanies({ ...page, hrdcDeal: true }, admin)).data;
  const no = (await listCompanies({ ...page, hrdcDeal: false }, admin)).data;
  assert.equal(yes.length + no.length, all.length);
  assert.ok(yes.every((c) => c.hrdcDeal) && no.every((c) => !c.hrdcDeal));
  const open = (await listCompanies({ ...page, hasOpenDeal: true }, admin))
    .data;
  const none = (await listCompanies({ ...page, hasOpenDeal: false }, admin))
    .data;
  assert.equal(open.length + none.length, all.length);
  assert.ok(
    open.every((c) => c.openDeals > 0) && none.every((c) => c.openDeals === 0),
  );

  // Worked out from the deals: a new company has none until an HRDC deal is made.
  const [co] = await db()`
    INSERT INTO company (legal_name) VALUES ('Hrdc Flag Check Sdn Bhd') RETURNING id`;
  const flag = async () => {
    const r = await getCompanyDetail(co.id as string, admin);
    return r.kind === "ok" && r.detail.company.hrdcDeal;
  };
  assert.equal(await flag(), false);
  await db()`
    INSERT INTO deal (person_id, pipeline, stage, company_id, headcount, funding_type)
    SELECT id, 'corporate', 'new', ${co.id}, 1, 'hrdc' FROM person LIMIT 1`;
  assert.equal(await flag(), true);
});

it("attach member: adds a current link, audits, refuses duplicates and read-only roles (§7)", async () => {
  const sql = db();
  const [{ id: companyId }] =
    await sql`SELECT id FROM company WHERE deleted_at IS NULL LIMIT 1`;
  const [{ id: personId }] = await sql`
    SELECT p.id FROM person p WHERE p.deleted_at IS NULL AND p.merged_into_id IS NULL
      AND NOT EXISTS (SELECT 1 FROM company_membership m
                      WHERE m.person_id = p.id AND m.company_id = ${companyId} AND m.end_date IS NULL)
    LIMIT 1`;
  const input = {
    personId,
    jobTitle: "HR Manager",
    isHrContact: true,
    isBillingContact: false,
    replaceCurrent: false,
  };

  assert.equal(
    (await attachMember(companyId, input, marketing)).kind,
    "forbidden",
  );
  assert.equal(
    (await attachMember(companyId, { ...input, personId: "nope" }, admin)).kind,
    "person_not_found",
  );
  assert.equal(
    (await attachMember("nope", input, admin)).kind,
    "company_not_found",
  );

  assert.equal((await attachMember(companyId, input, admin)).kind, "attached");
  const [m] = await sql`
    SELECT job_title, is_hr_contact FROM company_membership
    WHERE person_id = ${personId} AND company_id = ${companyId} AND end_date IS NULL`;
  assert.deepEqual({ ...m }, { job_title: "HR Manager", is_hr_contact: true });

  const [audit] =
    await sql`SELECT action, entity FROM audit_log ORDER BY created_at DESC LIMIT 1`;
  assert.deepEqual(
    { ...audit },
    { action: "create", entity: "company_membership" },
  );
  assert.equal((await attachMember(companyId, input, admin)).kind, "duplicate");
});

const sales: Viewer = { id: SEED_USERS.weiPing, role: "sales" };

it("company write: super_admin, sales and support only; audited (§7)", async () => {
  const input = {
    legalName: "  Nova Logistics Sdn Bhd ",
    industry: "",
  };
  assert.equal((await createCompany(input, marketing)).kind, "forbidden");
  assert.equal((await createCompany(input, partTimer)).kind, "forbidden");
  assert.equal(
    (await createCompany({ ...input, ownerId: "nope" }, admin)).kind,
    "invalid",
  );

  const r = await createCompany(input, sales);
  assert.ok(r.kind === "ok");
  const [c] =
    await db()`SELECT legal_name, industry, name_norm FROM company WHERE id = ${r.id}`;
  assert.deepEqual(
    { ...c },
    {
      legal_name: "Nova Logistics Sdn Bhd",
      industry: null,
      name_norm: "novalogistics",
    },
  );

  assert.equal(
    (await updateCompany(r.id, { industry: "Freight" }, 1, marketing)).kind,
    "forbidden",
  );
  assert.equal(
    (
      await updateCompany(
        r.id,
        { industry: "Freight", legalName: "Nova Freight Bhd" },
        await companyVersion(r.id),
        sales,
      )
    ).kind,
    "ok",
  );
  const [u] =
    await db()`SELECT industry, legal_name FROM company WHERE id = ${r.id}`;
  assert.deepEqual(
    { ...u },
    { industry: "Freight", legal_name: "Nova Freight Bhd" },
  );
  const audit =
    await db()`SELECT action, after FROM audit_log WHERE entity = 'company' AND entity_id = ${r.id} ORDER BY created_at`;
  assert.deepEqual(
    audit.map((a) => a.action),
    ["create", "update"],
  );
});

it("similar companies: same normalised name or registration no., never itself (§9.4)", async () => {
  const made = await createCompany(
    { legalName: "Acme (M) Sdn. Bhd.", registrationNo: "2019-01 234-X" },
    admin,
  );
  assert.ok(made.kind === "ok");
  const names = async (q: object) =>
    (await listCompanies({ ...page, ...q }, admin)).data.map((c) => c.id);

  assert.ok((await names({ similarTo: "ACME SDN BHD" })).includes(made.id));
  assert.ok((await names({ similarTo: "acme berhad" })).includes(made.id));
  assert.ok((await names({ registrationNo: "201901234x" })).includes(made.id));
  assert.ok(
    !(await names({ similarTo: "ACME SDN BHD", excludeId: made.id })).includes(
      made.id,
    ),
  );
  assert.deepEqual(await names({ similarTo: "N/A" }), []);
  // No similarity filter: the normal list, so the new company is in it.
  assert.ok((await names({})).includes(made.id));
});

it("members: replaceCurrent switches company; PATCH edits and ends, never deletes (§7)", async () => {
  const sql = db();
  const [a, b] =
    await sql`SELECT id FROM company WHERE deleted_at IS NULL LIMIT 2`;
  const [{ id: personId }] = await sql`
    SELECT id FROM person WHERE deleted_at IS NULL AND merged_into_id IS NULL
      AND NOT EXISTS (SELECT 1 FROM company_membership m WHERE m.person_id = person.id AND m.end_date IS NULL)
    LIMIT 1`;
  const base = {
    personId,
    isHrContact: false,
    isBillingContact: false,
    replaceCurrent: false,
  };
  const current = async () =>
    (
      await sql`SELECT company_id FROM company_membership WHERE person_id = ${personId} AND end_date IS NULL`
    ).map((r) => r.company_id);

  const first = await attachMember(a.id, base, admin);
  assert.ok(first.kind === "attached");
  // Without replaceCurrent, a second company is added next to the first.
  assert.ok((await attachMember(b.id, base, admin)).kind === "attached");
  assert.equal((await current()).length, 2);

  // With it, every other current membership ends.
  const c = await createCompany({ legalName: "Third Co" }, admin);
  assert.ok(c.kind === "ok");
  assert.ok(
    (await attachMember(c.id, { ...base, replaceCurrent: true }, admin))
      .kind === "attached",
  );
  assert.deepEqual(await current(), [c.id]);

  // Already there and at another company too: moving still ends the other.
  assert.ok((await attachMember(a.id, base, admin)).kind === "attached");
  assert.equal((await current()).length, 2);
  const move = { ...base, replaceCurrent: true, jobTitle: "Manager" };
  assert.equal((await attachMember(c.id, move, admin)).kind, "attached");
  assert.deepEqual(await current(), [c.id]);
  assert.equal((await attachMember(c.id, move, admin)).kind, "duplicate");
  const [moved] =
    await sql`SELECT job_title FROM company_membership WHERE person_id = ${personId} AND end_date IS NULL`;
  assert.equal(moved.job_title, "Manager");

  // Edit flags, then end. Ended rows are kept and can't be edited again.
  const [m] =
    await sql`SELECT id FROM company_membership WHERE person_id = ${personId} AND company_id = ${c.id}`;
  assert.equal(
    (
      await updateMembership(
        c.id,
        m.id,
        { jobTitle: "CFO", isBillingContact: true },
        marketing,
      )
    ).kind,
    "forbidden",
  );
  assert.equal(
    (
      await updateMembership(
        c.id,
        m.id,
        { jobTitle: "CFO", isBillingContact: true },
        sales,
      )
    ).kind,
    "ok",
  );
  const bad = await updateMembership(
    c.id,
    m.id,
    { endDate: "1999-01-01" },
    admin,
  );
  assert.ok(bad.kind === "invalid" && bad.fields.endDate);
  assert.equal(
    (await updateMembership(c.id, m.id, { endDate: "2099-01-01" }, admin)).kind,
    "ok",
  );
  assert.equal(
    (await updateMembership(c.id, m.id, { jobTitle: "x" }, admin)).kind,
    "already_ended",
  );
  assert.equal(
    (await updateMembership(a.id, m.id, { jobTitle: "x" }, admin)).kind,
    "not_found",
  );
  const [kept] =
    await sql`SELECT job_title, is_billing_contact, end_date FROM company_membership WHERE id = ${m.id}`;
  assert.equal(kept.job_title, "CFO");
  assert.ok(kept.is_billing_contact && kept.end_date);

  const detail = await getCompanyDetail(c.id, admin);
  assert.ok(detail.kind === "ok");
  assert.ok(detail.detail.pastMembers.some((p) => p.personId === personId));
  assert.ok(!detail.detail.members.some((p) => p.personId === personId));
});

it("sort: name is A–Z ignoring case, -name reverses, total unchanged; unknown sort is rejected", async () => {
  const [{ n }] =
    await db()`SELECT count(*)::int AS n FROM company WHERE deleted_at IS NULL`;
  const expected = (
    await db()`
    SELECT id FROM company WHERE deleted_at IS NULL
    ORDER BY lower(legal_name), id`
  ).map((r) => r.id);
  const asc = await listCompanies({ ...page, sort: "name" }, admin);
  const desc = await listCompanies({ ...page, sort: "-name" }, admin);
  assert.deepEqual(
    asc.data.map((c) => c.id),
    expected.slice(0, 100),
  );
  assert.equal(asc.page.total, n);
  assert.equal(desc.page.total, n);
  assert.equal(
    desc.data[0].legalName.toLowerCase() >=
      desc.data.at(-1)!.legalName.toLowerCase(),
    true,
  );
  assert.equal(
    companyListQuerySchema.safeParse({ sort: "registration_no" }).success,
    false,
  );
  assert.equal(
    companyListQuerySchema.safeParse({ sort: "-name" }).success,
    true,
  );
});

// §7 (v1.7): company edit had no stale check at all before this — two
// people editing one company silently overwrote each other (record-concurrency).
const aCompany = async (): Promise<string> => {
  const r = await createCompany(
    { legalName: `Vers ${crypto.randomUUID()}` } as never,
    admin,
  );
  assert.equal(r.kind, "ok");
  return r.kind === "ok" ? r.id : "";
};

it("concurrency: two saves from the same version — the second is refused", async () => {
  const id = await aCompany();
  const loaded = await companyVersion(id);

  const first = await updateCompany(id, { industry: "First" }, loaded, admin);
  assert.equal(first.kind, "ok");
  assert.equal(await companyVersion(id), loaded + 1);

  const second = await updateCompany(id, { industry: "Second" }, loaded, admin);
  assert.equal(second.kind, "stale");
  const [row] = await db()`SELECT industry FROM company WHERE id = ${id}`;
  assert.equal(row.industry, "First");
});

it("concurrency: a save that changes nothing still needs the current version", async () => {
  const id = await aCompany();
  const loaded = await companyVersion(id);
  await updateCompany(id, { industry: "Moved" }, loaded, admin);

  // Empty patch on a stale version must not be the one way past the check.
  assert.equal((await updateCompany(id, {}, loaded, admin)).kind, "stale");
  assert.equal((await updateCompany(id, {}, loaded + 1, admin)).kind, "ok");
});

it("concurrency: a save whose row is gone is not_found", async () => {
  const id = await aCompany();
  const loaded = await companyVersion(id);
  await db()`UPDATE company SET deleted_at = now() WHERE id = ${id}`;

  assert.equal(
    (await updateCompany(id, { industry: "x" }, loaded, admin)).kind,
    "not_found",
  );
});

it("no sort lists the newest company first; created and -created are allowed sorts", async () => {
  const { data } = await listCompanies(page, admin);
  const created = await db()`
    SELECT id FROM company WHERE deleted_at IS NULL
    ORDER BY created_at DESC, id LIMIT ${data.length}`;
  assert.deepEqual(
    data.map((c) => c.id),
    created.map((r) => r.id),
  );
  assert.equal(
    companyListQuerySchema.safeParse({ sort: "-created" }).success,
    true,
  );
});
