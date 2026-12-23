// The class page's profit and landing page reads against a database. Each test
// rolls back. Skipped without DATABASE_URL; use a local or test database only.
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { PermissionError, type Viewer } from "../lib/auth/permissions.ts";
import { classLandingPages } from "../lib/classes/landing-pages.ts";
import { classProfit } from "../lib/classes/profit.ts";
import { closeDb, db, rollbackAfter } from "../lib/sql.ts";

after(closeDb);

const it = (name: string, fn: () => Promise<void>) =>
  test(name, { skip: !process.env.DATABASE_URL && "no DATABASE_URL" }, () =>
    rollbackAfter(fn),
  );
const uid = () => crypto.randomUUID().slice(0, 12);
const ACCOUNT =
  process.env.META_AD_ACCOUNT_ID?.trim().replace(/^act_/, "") || "test";

async function viewer(role: Viewer["role"] = "management"): Promise<Viewer> {
  const [u] = await db()`
    INSERT INTO app_user (email, full_name, role_code)
    VALUES (${`${uid()}@lead.test`}, 'Money reader', ${role}) RETURNING id`;
  return { id: u.id, role };
}

async function newClass(price = 900): Promise<string> {
  const [co] = await db()`
    INSERT INTO course (code, name_en, track, duration_days, list_price_myr)
    VALUES (${uid()}, 'Money course', 'mastery', 1, ${price}) RETURNING id`;
  const [k] = await db()`
    INSERT INTO class (course_id, code, start_date, end_date, language, mode,
                       online_url, capacity, status)
    VALUES (${co.id}, ${uid()}, current_date + 20, current_date + 20, 'en',
            'online', 'https://lead.test/c', 50, 'open') RETURNING id`;
  return k.id;
}

async function seat(
  cls: string,
  status: string,
  price: number | null,
  movedTo: string | null = null,
  funding: string | null = null,
) {
  const [p] = await db()`
    INSERT INTO person (full_name) VALUES ('Money person') RETURNING id`;
  const [e] = await db()`
    INSERT INTO enrolment (person_id, class_id, status, price_paid_myr,
                           transferred_to_enrolment_id, funding_type)
    VALUES (${p.id}, ${cls}, ${status}, ${price}, ${movedTo},
            ${funding}) RETURNING id`;
  return e.id as string;
}

async function pay(enrolment: string, amount: number, refunded = 0) {
  await db()`
    INSERT INTO payment (enrolment_id, method, status, amount_myr,
                         refunded_amount_myr, paid_at, refunded_at,
                         match_status)
    VALUES (${enrolment}, 'stripe_card', ${refunded ? "partially_refunded" : "succeeded"},
            ${amount}, ${refunded}, now(),
            ${refunded ? new Date() : null}, 'matched')`;
}

async function spend(cls: string, amount: number) {
  const c = String(Date.now()) + String(Math.random()).slice(2, 8);
  await db()`
    INSERT INTO class_meta_campaign (class_id, meta_campaign_id, campaign_name)
    VALUES (${cls}, ${c}, 'Money campaign')`;
  await db()`
    INSERT INTO meta_ad_insight (day, account_id, campaign_id, campaign_name,
                                 adset_id, adset_name, ad_id, ad_name, currency, spend,
                                 impressions, clicks)
    VALUES (current_date, ${ACCOUNT}, ${c}, 'Money campaign', ${uid()}, 's',
            ${uid()}, 'a', 'MYR', ${amount}, 0, 0)`;
  return c;
}

it("refunds come off, and a payment covering two seats counts once", async () => {
  const v = await viewer();
  const k = await newClass();
  await pay(await seat(k, "confirmed", 900), 900, 100); // 800, not 900
  await pay(await seat(k, "confirmed", 700), 1400); // pays for the next seat too
  await seat(k, "confirmed", 700);
  await pay(await seat(k, "confirmed", null), 300); // no price: its payment
  await pay(await seat(k, "cancelled", 900), 50); // money kept
  await seat(k, "confirmed", null); // nothing recorded
  await seat(k, "payment_pending", 900); // waiting, not sold
  const moved = await seat(await newClass(), "confirmed", 900);
  await pay(await seat(k, "transferred", 900, moved), 900); // counted there
  await spend(k, 2000);
  const p = (await classProfit(k, v))!;
  assert.equal(p.salesMyr, "2550.00");
  assert.equal(p.paymentsMyr, "2550.00");
  assert.equal(p.adSpendMyr, "2000.00");
  assert.equal(p.profitMyr, "550.00");
  assert.deepEqual([p.paidSeats, p.unpricedSeats, p.waiting], [5, 1, 1]);
});

it("no price anywhere is unknown, not a loss; a free class is zero", async () => {
  const v = await viewer();
  const k = await newClass();
  await seat(k, "confirmed", null);
  await spend(k, 50);
  const p = (await classProfit(k, v))!;
  assert.equal(p.salesMyr, null);
  assert.equal(p.profitMyr, null);

  const free = await newClass(0);
  await seat(free, "confirmed", null);
  const f = (await classProfit(free, v))!;
  assert.equal(f.salesMyr, "0.00");
  assert.equal(f.unpricedSeats, 0);
  assert.equal(f.adSpendMyr, null);
});

it("missing prices never show as a loss, only as at least a profit", async () => {
  const v = await viewer();
  const k = await newClass();
  await seat(k, "confirmed", 900);
  await seat(k, "confirmed", null, null, "refresher"); // stays unknown
  await spend(k, 500);
  const up = (await classProfit(k, v))!;
  assert.deepEqual([up.profitMyr, up.unpricedSeats], ["400.00", 1]);
  await spend(k, 5000);
  const down = (await classProfit(k, v))!;
  assert.deepEqual([down.salesMyr, down.profitMyr], ["900.00", null]);
});

it("one person's refund on a shared payment comes off once", async () => {
  const v = await viewer();
  const k = await newClass();
  await pay(await seat(k, "confirmed", 780), 2340, 780);
  await seat(k, "confirmed", 780);
  await seat(k, "cancelled", 780);
  assert.equal((await classProfit(k, v))!.salesMyr, "1560.00");
});

it("internal, guest and LEADER Club seats are RM0, a recorded price wins", async () => {
  const v = await viewer();
  const k = await newClass();
  for (const f of ["internal", "guest", "leaders_club"])
    await seat(k, "confirmed", null, null, f);
  await seat(k, "confirmed", 100, null, "leaders_club");
  const p = (await classProfit(k, v))!;
  assert.deepEqual(
    [p.salesMyr, p.unpricedSeats, p.leadersClubSeats],
    ["100.00", 0, 1],
  );

  // One free seat among unknown ones is not a class that sold RM0.
  const old = await newClass();
  await seat(old, "confirmed", null, null, "leaders_club");
  await seat(old, "confirmed", null);
  assert.equal((await classProfit(old, v))!.salesMyr, null);
});

it("an HRDC deal's seat with no price counts the deal's fee per person", async () => {
  const v = await viewer();
  const k = await newClass();
  const e = await seat(k, "confirmed", null);
  const [d] = await db()`
    INSERT INTO deal (person_id, pipeline, stage, funding_type, amount_myr, headcount)
    SELECT person_id, 'corporate', 'quotation_sent', 'hrdc', 1960, 2
    FROM enrolment WHERE id = ${e} RETURNING id`;
  await db()`UPDATE enrolment SET deal_id = ${d.id} WHERE id = ${e}`;
  assert.equal((await classProfit(k, v))!.salesMyr, "980.00");
});

it("cost per Meta sign-up counts only the class's own campaigns", async () => {
  const v = await viewer();
  const k = await newClass();
  const own = await spend(k, 100);
  const other = await spend(await newClass(), 100);
  for (const c of [own, other]) {
    const e = await seat(k, "confirmed", 900);
    await db()`
      INSERT INTO touchpoint (person_id, channel, occurred_at, utm_source, utm_campaign_id)
      SELECT person_id, 'ctwa', now() - interval '1 day', 'facebook', ${c}
      FROM enrolment WHERE id = ${e}`;
  }
  assert.equal((await classProfit(k, v))!.costPerMetaSignupMyr, "100.00");
});

it("part-timers are refused the profit", async () => {
  const v = await viewer("part_time");
  await assert.rejects(classProfit(await newClass(), v), PermissionError);
});

it("the link is the funnel's landing step, only while the form is live", async () => {
  const v = await viewer("part_time");
  const code = `K-${uid()}`;
  const base = `/programmes-events/t-${uid().replace(/-/g, "")}`;
  const [s] = await db()`
    INSERT INTO sales.site (kind, name, domain, base_path, language)
    VALUES ('funnel', 'F', 'ai.thelead.io', ${base}, 'en') RETURNING id`;
  const page = async (
    kind: string,
    position: number,
    path: string,
    settings: object | null,
  ) => {
    const [p] = await db()`
      INSERT INTO sales.site_page (site_id, position, name, path, kind)
      VALUES (${s.id}, ${position}, ${kind}, ${path}, ${kind}) RETURNING id`;
    const project = {
      sections: settings
        ? [{ items: [{ type: "order", props: { settings } }] }]
        : [],
    };
    const [ver] = await db()`
      INSERT INTO sales.page_version (page_id, project, status)
      VALUES (${p.id}, ${db().json(project as never)}, 'published') RETURNING id`;
    await db()`UPDATE sales.site_page SET active_version_id = ${ver.id} WHERE id = ${p.id}`;
    await db()`INSERT INTO sales.site_route (domain, path, page_id)
               VALUES ('ai.thelead.io', ${path}, ${p.id})`;
    return p.id as string;
  };
  await page("page", 0, base, null);
  const checkout = await page("checkout", 1, `${base}-payment`, {
    classCode: "OLD",
    classCodes: [code],
  });
  assert.deepEqual(await classLandingPages(code, v), [
    `https://thelead.io${base}/`,
  ]);
  // classCode is ignored while classCodes is filled.
  assert.deepEqual(await classLandingPages("OLD", v), []);
  await db()`UPDATE sales.site_page SET active_version_id = NULL WHERE id = ${checkout}`;
  assert.deepEqual(await classLandingPages(code, v), []);
});
