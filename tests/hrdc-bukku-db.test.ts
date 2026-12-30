// The HRDC quotation made in Bukku (23 Dec 2026), against a pretend Bukku.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { bukkuFromEnv, quotePdf, type Bukku } from "../lib/bukku/client.ts";
import type { Viewer } from "../lib/auth/permissions.ts";
import { getDealDetail, updateDeal } from "../lib/deals/detail-service.ts";
import { quotationDraft, saveBukkuQuotation } from "../lib/deals/hrdc-bukku.ts";
import { hrdcEmailDraft, sendHrdcEmail } from "../lib/deals/hrdc-send.ts";
import { closeDb, db } from "../lib/sql.ts";
import { it, newClass, newPerson, newUser } from "./seed.ts";

after(closeDb);

const PDF = new TextEncoder().encode("%PDF-1.4 quotation");
const LINK = "https://ucan.bukku.my/l/abc?s=ucan";

type Fake = {
  contacts: { id: number; legal_name: string }[];
  quotes: { id: number; contact_id: number; amount: number; status?: string }[];
  pdf?: boolean;
  needsRegNo?: boolean;
  // Bukku's answer to a new quotation; 0 = none, though it was made.
  answer?: number;
};

// In Malaysia, as the CRM dates a quotation.
const TODAY = new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10);

function fakeBukku(f: Fake) {
  const posts: { path: string; body: any }[] = []; // eslint-disable-line @typescript-eslint/no-explicit-any
  const quote = (q: Fake["quotes"][number]) => ({
    number: `QT-${q.id}`,
    date: TODAY,
    status: "ready",
    short_link: LINK,
    ...q,
  });
  const fetchImpl = (async (input: string | URL, init?: RequestInit) => {
    const url = new URL(input);
    const path = url.pathname;
    const json = (body: object, status = 200) =>
      Response.json(body, { status });
    if (path.startsWith("/l/"))
      return new Response(
        String.raw`self.__next_f.push([1,"{\"hash\":\"0123456789abcd\",\"subdomain\":\"ucan\"}"])`,
      );
    if (path.startsWith("/public/transactions/0123456789abcd/pdf/"))
      return new Response(f.pdf === false ? "<html>" : PDF);
    if (init?.method === "POST") {
      const body = JSON.parse(String(init.body));
      posts.push({ path, body });
      if (path === "/contacts") {
        if (f.needsRegNo && !body.reg_no)
          return json({ errors: { reg_no: ["required"] } }, 400);
        // As Bukku did on 23 Dec 2026 for a number one digit too long.
        if (body.phones?.some((n: string) => /^6012\d{8}$/.test(n)))
          return json({ errors: { "phones.0": ["invalid"] } }, 422);
        const contact = { id: 77, legal_name: body.legal_name };
        f.contacts.push(contact);
        return json({ contact });
      }
      if (f.answer !== undefined && f.answer >= 400)
        return json({ errors: { date: ["bad"] } }, f.answer);
      const [line] = body.form_items;
      const made = {
        id: 900 + f.quotes.length,
        contact_id: body.contact_id,
        amount: line.unit_price * line.quantity,
      };
      f.quotes.push(made);
      if (f.answer === 0) throw new Error("timeout");
      return json({ transaction: quote(made) });
    }
    if (path === "/contacts") {
      const page = Number(url.searchParams.get("page") ?? 1);
      const found = f.contacts.filter((c) =>
        c.legal_name
          .toLowerCase()
          .includes(url.searchParams.get("search")!.toLowerCase()),
      );
      return json({
        paging: { current_page: page, per_page: 100, total: found.length },
        contacts: found.slice((page - 1) * 100, page * 100),
      });
    }
    const product = {
      id: 3,
      name: "AI Business Professional",
      is_archived: false,
      sale_account_id: 20,
      sale_tax_code_id: 22,
      units: [{ id: 5, is_base: true, is_sale_default: true }],
    };
    if (path === "/products") return json({ products: [product] });
    if (path === "/products/3") return json({ product });
    if (path === "/sales/quotes")
      return json({ transactions: f.quotes.map(quote) });
    const one = f.quotes.find((q) => path === `/sales/quotes/${q.id}`);
    return one ? json({ transaction: quote(one) }) : json({}, 404);
  }) as typeof fetch;
  const bukku: Bukku = {
    api: "https://api.bukku.my",
    subdomain: "ucan",
    token: "t",
    remarks: "Pay here",
    fetchImpl,
  };
  return { bukku, posts, f };
}

async function setup(o: { value?: string; headcount?: number } = {}) {
  const name = `Bright ${crypto.randomUUID().slice(0, 8)} Sdn Bhd`;
  const personId = await newPerson("Kim Yeng");
  await db()`UPDATE person SET email = ${`${crypto.randomUUID()}@lead.test`} WHERE id = ${personId}`;
  const [co] = await db()`
    INSERT INTO company (legal_name, billing_address, registration_no)
    VALUES (${name}, '1 Jalan Satu, 50450 Kuala Lumpur, Malaysia', ' 202601000001 ') RETURNING id`;
  const [c] = await db()`
    INSERT INTO course (code, name_en, track, duration_days, hrdc_programme_code)
    VALUES (${`T-${crypto.randomUUID()}`}, 'Any name', 'workshop', 1, '10001793595')
    RETURNING id`;
  const classId = await newClass({ courseId: c.id });
  await db()`UPDATE class SET hrdc_brochure_key = ${`class/${classId}/b`} WHERE id = ${classId}`;
  const [d] = await db()`
    INSERT INTO deal (pipeline, stage, class_id, person_id, company_id, course_id, headcount,
                      funding_type, amount_myr)
    VALUES ('corporate', 'new', ${classId}, ${personId}, ${co.id}, ${c.id}, ${o.headcount ?? 2},
            'hrdc', ${o.value ?? "7560"}) RETURNING id`;
  return { id: d.id as string, name };
}

const version = async (id: string) =>
  Number((await db()`SELECT version FROM deal WHERE id = ${id}`)[0].version);

const files = () => {
  const saved = new Map<string, Uint8Array>();
  return {
    saved,
    store: async (key: string, bytes: Uint8Array) => void saved.set(key, bytes),
  };
};

const save = async (
  id: string,
  quoteId: number | null,
  bukku: Bukku,
  v: Viewer,
  store = files().store,
) => saveBukkuQuotation(id, quoteId, await version(id), v, bukku, store);

it("Create: a new customer, one line with SST inside, nothing emailed; number, link and PDF on the deal", async () => {
  const v = await newUser("finance");
  const { id, name } = await setup();
  const { bukku, posts } = fakeBukku({ contacts: [], quotes: [] });
  const draft = await quotationDraft(id, v, bukku);
  assert.ok(draft.kind === "ok");
  assert.deepEqual(draft.missing, []);
  assert.equal(draft.known, false);
  assert.equal(draft.unitPrice, "3780.00");
  assert.equal(draft.total, "7560.00");

  const { saved, store } = files();
  assert.deepEqual(await save(id, null, bukku, v, store), {
    kind: "ok",
    number: "QT-900",
    pdf: true,
    total: "7560.00",
    differs: false,
  });
  assert.deepEqual(
    posts.map((p) => p.path),
    ["/contacts", "/sales/quotes"],
  );
  assert.equal(posts[0].body.legal_name, name);
  assert.equal(posts[0].body.reg_no, "202601000001");
  assert.equal(posts[0].body.reg_no_type, "BRN");
  assert.ok(posts[0].body.contact_code.length <= 15);
  const q = posts[1].body;
  assert.equal(q.contact_id, 77);
  assert.equal(q.tax_mode, "inclusive");
  assert.equal(q.remarks, "Pay here");
  // Bukku prints the customer's name above it.
  assert.equal(q.billing_party, "1 Jalan Satu,\n50450 Kuala Lumpur\nMalaysia");
  assert.equal("email" in q, false);
  assert.equal(q.form_items.length, 1);
  assert.equal(q.form_items[0].unit_price, 3780);
  assert.equal(q.form_items[0].quantity, 2);

  const detail = await getDealDetail(id, v);
  assert.ok(detail.kind === "ok");
  const { hrdc } = detail.deal;
  assert.deepEqual(hrdc.quote, {
    id: 900,
    number: "QT-900",
    link: LINK,
  });
  assert.equal(hrdc.hasQuotation, true);
  assert.deepEqual([...saved.values()], [PDF]);
  assert.ok([...saved.keys()][0].startsWith(`deal/${id}/`));

  // A second one for the same deal is refused.
  const again = await save(id, null, bukku, v);
  assert.equal(again.kind, "invalid");
  assert.equal(posts.length, 2);
});

it("no registration number: the quotation is still made; if Bukku wants one, it says so", async () => {
  const v = await newUser("finance");
  for (const needsRegNo of [false, true]) {
    const { id, name } = await setup();
    await db()`UPDATE company SET registration_no = NULL WHERE legal_name = ${name}`;
    const { bukku, posts } = fakeBukku({
      contacts: [],
      quotes: [],
      needsRegNo,
    });
    const draft = await quotationDraft(id, v, bukku);
    assert.ok(draft.kind === "ok");
    assert.deepEqual(draft.missing, []);
    assert.equal(draft.noRegNo, true);
    const r = await save(id, null, bukku, v);
    assert.equal("reg_no" in posts[0].body, false);
    assert.equal("reg_no_type" in posts[0].body, false);
    if (!needsRegNo) assert.equal(r.kind, "ok");
    else {
      assert.ok(r.kind === "invalid");
      assert.match(r.message, /registration number/);
    }
  }
});

it("a mistyped phone number is left out; a good one is sent", async () => {
  const v = await newUser("finance");
  const good = `6012${String(crypto.getRandomValues(new Uint32Array(1))[0])
    .padStart(10, "2")
    .slice(-7)}`;
  for (const [phone, sent] of [
    [`+${good}0`, undefined],
    [`+${good}`, [good]],
  ] as const) {
    const { id } = await setup();
    await db()`UPDATE person SET phone_e164 = ${phone}
               WHERE id = (SELECT person_id FROM deal WHERE id = ${id})`;
    const { bukku, posts } = fakeBukku({ contacts: [], quotes: [] });
    assert.equal((await save(id, null, bukku, v)).kind, "ok");
    assert.deepEqual(posts[0].body.phones, sent);
  }
});

it("a company Bukku writes another way is reused; two presses make one quotation", async () => {
  const v = await newUser("super_admin");
  const { id, name } = await setup();
  const { bukku, posts } = fakeBukku({
    contacts: [
      { id: 5, legal_name: name.toUpperCase().replace("SDN BHD", "SDN. BHD.") },
      { id: 6, legal_name: `${name.replace(" Sdn Bhd", "")} Two Sdn Bhd` },
    ],
    quotes: [],
  });
  const at = await version(id);
  const press = () => saveBukkuQuotation(id, null, at, v, bukku, files().store);
  const kinds = (await Promise.all([press(), press()])).map((r) => r.kind);
  assert.deepEqual(kinds.sort(), ["ok", "stale"]);
  assert.deepEqual(
    posts.map((p) => p.path),
    ["/sales/quotes"],
  );
  assert.equal(posts[0].body.contact_id, 5);
});

it("no answer: the one that was made is listed and can be picked; another company's can't", async () => {
  const v = await newUser("finance");
  const { id, name } = await setup();
  const { bukku, posts, f } = fakeBukku({
    contacts: [{ id: 5, legal_name: name }],
    quotes: [{ id: 800, contact_id: 6, amount: 1 }],
    answer: 0,
  });
  assert.deepEqual(await save(id, null, bukku, v), { kind: "no_answer" });
  const draft = await quotationDraft(id, v, bukku);
  assert.ok(draft.kind === "ok");
  assert.deepEqual(
    draft.existing.map((q) => q.id),
    [901],
  );
  assert.equal((await save(id, 800, bukku, v)).kind, "invalid");
  f.quotes[1].amount = 5000;
  const picked = await save(id, 901, bukku, v);
  assert.ok(picked.kind === "ok");
  assert.equal(picked.differs, true);
  assert.equal(posts.length, 1);

  f.answer = 422;
  const other = await setup();
  f.contacts.push({ id: 9, legal_name: other.name });
  assert.deepEqual(await save(other.id, null, bukku, v), { kind: "refused" });
});

it("stops before Bukku: missing details, a price that doesn't divide, other roles, not set up", async () => {
  const v = await newUser("finance");
  const { bukku, posts } = fakeBukku({ contacts: [], quotes: [] });
  const uneven = await setup({ value: "1000", headcount: 3 });
  assert.equal((await save(uneven.id, null, bukku, v)).kind, "invalid");
  const { id } = await setup();
  await db()`UPDATE deal SET company_id = NULL, course_id = NULL, amount_myr = NULL WHERE id = ${id}`;
  const draft = await quotationDraft(id, v, bukku);
  assert.ok(draft.kind === "ok");
  assert.equal(draft.missing.length, 3);
  assert.equal((await save(id, null, bukku, v)).kind, "invalid");
  const ok = await setup();
  const sales = await newUser("sales");
  assert.equal((await save(ok.id, null, bukku, sales)).kind, "forbidden");
  assert.equal((await quotationDraft(ok.id, sales, bukku)).kind, "forbidden");
  assert.equal((await quotationDraft(ok.id, v, null)).kind, "not_configured");
  assert.equal(posts.length, 0);
});

it("no PDF: the grant email carries the link, and the brochure alone is attached", async () => {
  const v = await newUser("finance");
  const { id } = await setup();
  const { bukku } = fakeBukku({ contacts: [], quotes: [], pdf: false });
  const r = await save(id, null, bukku, v);
  assert.ok(r.kind === "ok");
  assert.equal(r.pdf, false);
  const draft = await hrdcEmailDraft(id, v);
  assert.ok(draft.kind === "ok");
  assert.deepEqual(draft.missing, []);
  assert.equal(draft.quotationLink, LINK);
  let sent: any; // eslint-disable-line @typescript-eslint/no-explicit-any
  const out = await sendHrdcEmail(
    id,
    { ...draft.fields, submitBy: "2099-01-05" },
    await version(id),
    v,
    {
      fetchImpl: (async (_u: string, init: RequestInit) => {
        sent = JSON.parse(String(init.body));
        return new Response("{}");
      }) as unknown as typeof fetch,
      read: async () => PDF,
      env: { RESEND_API_KEY: "k", EMAIL_FROM: "a@lead.test" },
    },
  );
  assert.equal(out.kind, "sent");
  assert.deepEqual(
    sent.attachments.map((a: { filename: string }) => a.filename),
    ["Brochure.pdf"],
  );
  assert.ok(sent.text.includes(`The quotation is here: ${LINK}`));
  assert.ok(!sent.text.includes("brochure and quotation"));
});

const stored = async (id: string) =>
  (
    await db()`
    SELECT hrdc_quote_id::int AS quote, hrdc_document_key AS pdf FROM deal
    WHERE id = ${id}`
  )[0];

it("another company on the deal takes the old one's quotation off it", async () => {
  const v = await newUser("finance");
  const { id } = await setup();
  const { bukku } = fakeBukku({ contacts: [], quotes: [] });
  assert.equal((await save(id, null, bukku, v)).kind, "ok");
  const [b] = await db()`
    INSERT INTO company (legal_name) VALUES ('Second 043 Sdn Bhd') RETURNING id`;
  const change = async (body: object) => {
    const r = await updateDeal(id, body, await version(id), v);
    assert.equal(r.kind, "ok");
  };
  await change({ hrdcGrantRef: "G-1" });
  assert.notEqual((await stored(id)).pdf, null);
  await change({ companyId: b.id });
  assert.deepEqual({ ...(await stored(id)) }, { quote: null, pdf: null });
});

it("get the PDF again: if that fails, the outdated PDF is not sent", async () => {
  const v = await newUser("finance");
  const { id } = await setup();
  const { bukku, f } = fakeBukku({ contacts: [], quotes: [] });
  assert.equal((await save(id, null, bukku, v)).kind, "ok");
  f.pdf = false;
  assert.equal((await save(id, 900, bukku, v)).kind, "ok");
  assert.deepEqual({ ...(await stored(id)) }, { quote: 900, pdf: null });
});

it("Create stops when Bukku has the same one unused; one on another deal is not offered", async () => {
  const v = await newUser("finance");
  const { id, name } = await setup();
  const { bukku, posts } = fakeBukku({
    contacts: [{ id: 5, legal_name: name }],
    quotes: [],
    answer: 0,
  });
  assert.equal((await save(id, null, bukku, v)).kind, "no_answer");
  const again = await save(id, null, bukku, v);
  assert.ok(again.kind === "invalid");
  assert.match(again.message, /QT-900/);
  assert.equal(posts.length, 1);

  // On another deal already, so it is that deal's.
  const other = await setup();
  await db()`UPDATE deal SET hrdc_quote_id = 900 WHERE id = ${other.id}`;
  const draft = await quotationDraft(id, v, bukku);
  assert.ok(draft.kind === "ok");
  assert.deepEqual(draft.existing, []);
  assert.equal((await save(id, 900, bukku, v)).kind, "invalid");
  assert.equal((await save(id, null, bukku, v)).kind, "no_answer");
  assert.equal(posts.length, 2);
});

it("X Berhad is not X Sdn Bhd; a customer past the first page is found", async () => {
  const v = await newUser("finance");
  const { id, name } = await setup();
  const { bukku, f } = fakeBukku({
    contacts: [{ id: 5, legal_name: name.replace("Sdn Bhd", "Berhad") }],
    quotes: [],
  });
  const known = async () => {
    const d = await quotationDraft(id, v, bukku);
    assert.ok(d.kind === "ok");
    return d.known;
  };
  assert.equal(await known(), false);
  for (let i = 0; i < 100; i++)
    f.contacts.push({ id: 100 + i, legal_name: `${name} ${i}` });
  f.contacts.push({ id: 6, legal_name: name });
  assert.equal(await known(), true);
});

it("a quotation voided in Bukku comes off the deal, and a new one can be made", async () => {
  const v = await newUser("finance");
  const { id } = await setup();
  const { bukku, f } = fakeBukku({ contacts: [], quotes: [] });
  assert.equal((await save(id, null, bukku, v)).kind, "ok");
  f.quotes[0].status = "void";
  assert.equal((await save(id, 900, bukku, v)).kind, "invalid");
  assert.deepEqual({ ...(await stored(id)) }, { quote: null, pdf: null });
  assert.equal((await save(id, null, bukku, v)).kind, "ok");
  assert.equal((await stored(id)).quote, 901);
});

test("the PDF is only fetched from Bukku itself; settings need all three", async () => {
  const { bukku } = fakeBukku({ contacts: [], quotes: [] });
  const quote = {
    id: 1,
    number: "QT-1",
    date: "2026-12-23",
    amount: 1,
    status: "ready",
    contact_id: 1,
  };
  const at = (short_link: string | null) =>
    quotePdf(bukku, { ...quote, short_link });
  assert.deepEqual(await at(LINK), PDF);
  for (const bad of [
    null,
    "http://ucan.bukku.my/l/abc",
    "https://bukku.my.evil.test/l/abc",
    "https://evilbukku.my/l/abc",
  ])
    assert.equal(await at(bad), null);
  const env = {
    BUKKU_SUBDOMAIN: "ucan",
    BUKKU_ACCESS_TOKEN: "t",
    BUKKU_QUOTATION_REMARKS: "One\\nTwo",
  };
  assert.equal(bukkuFromEnv(env)!.remarks, "One\nTwo");
  // Marks typed for bold must not reach a customer.
  assert.equal(
    bukkuFromEnv({
      ...env,
      BUKKU_QUOTATION_REMARKS: "**Bank :** Test\\n*Account* __Name__ : X",
    })!.remarks,
    "Bank : Test\nAccount Name : X",
  );
  assert.equal(bukkuFromEnv({ ...env, BUKKU_QUOTATION_REMARKS: "" }), null);
});
