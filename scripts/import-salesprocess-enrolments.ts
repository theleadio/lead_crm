// Paid SalesProcess orders → confirmed CRM enrolments, creating the class when
// none matches. See docs/superpowers/specs/2026-11-03-salesprocess-enrolment-import-design.md.
//
//   npm run ghl:enrolments                 dry run: counts, rolled back
//   npm run ghl:enrolments -- --apply      write
//
// Only touches rows it made: enrolment id = enrolmentIdFor(order), class
// notes start "Imported from SalesProcess.". The log is public: counts,
// product names and class codes only, never a buyer or an order id.
import postgres from "postgres";
import { fetchOrder } from "../lib/import/salesprocess-api.ts";
import { ROOM_SEATS } from "../lib/classes/types.ts";
import { parseClassSlot, type ClassSlot } from "../lib/import/class-slot.ts";
import {
  IMPORT_CLASS_NOTE,
  ONLINE_COURSES,
  PRODUCT_COURSE,
  SYNC_LOCK_KEY,
  classCodeFor,
  classIdFor,
  enrolmentIdFor,
  isNoSeats,
  orderState,
  pickClass,
  type Txn,
} from "../lib/import/salesprocess-enrolments.ts";
import {
  JANUARY_FROM,
  JANUARY_PRODUCTS,
  isPairOrder,
  pickJanuary,
} from "../lib/import/salesprocess-january.ts";

type Order = {
  items?: {
    name?: string;
    price?: { name?: string };
    product?: { name?: string; description?: string };
  }[];
};

const apply = process.argv.includes("--apply");
if (!process.env.DATABASE_URL) {
  console.error("DATABASE_URL is not set (run with --env-file=.env.local).");
  process.exit(1);
}

const started = Date.now();
let fetched = 0;
const stats: Record<string, number | string> = {};
const bump = (k: string, n = 1) => (stats[k] = ((stats[k] as number) ?? 0) + n);
// List name → label → count. Labels are product names or class codes only.
const lists: Record<string, Map<string, number>> = {};
const note = (list: string, label: string) => {
  const m = (lists[list] ??= new Map());
  m.set(label, (m.get(label) ?? 0) + 1);
};

const sql = postgres(process.env.DATABASE_URL, {
  ssl: process.env.DATABASE_URL.includes("sslmode=disable") ? false : "require",
  max: 1,
  onnotice: () => {},
});

type Cls = { id: string; code: string; language: "en" | "zh" };

// Paid orders the job could not turn into a seat. Printed with the order id only
// (the log is public); a non-empty list ends the run red so job-watch alerts.
const attention: string[] = [];
const RECENT_MS = 14 * 86400_000;
type Cand = {
  orderId: string;
  why: string;
  paidAt: Date;
  contact: string;
  classCode?: string;
  pair?: boolean; // second person of a pair ticket missing
};
const PAIR_KEY = "salesprocess_pair_orders"; // {order id: class code if pair, "" if not}
const HANDLED_KEY = "salesprocess_orders_handled"; // [order id], set by a person
const cands: Cand[] = [];
// Only orders paid in the last 14 days. Each one is dropped again before it is
// printed only if a seat belongs to that order (linked to its payment, or the
// buyer's seat in the class it points at; for a pair ticket a second seat in
// that class) or a person put its order id in app_setting HANDLED_KEY.
const flag = (c: Cand) => {
  if (Date.now() - c.paidAt.getTime() < RECENT_MS) cands.push(c);
};

type Plan = {
  fixedClass?: string; // January rule: exact class code, never created
  pair?: boolean;
  orderId: string;
  state: "paid" | "refunded";
  priceMyr: number;
  courseCode: string;
  label: string;
  contact: string;
  paidAt: Date;
  slot: ClassSlot;
};
let writeMs = 0;

try {
  // Pass 1: reads and API fetches only, no transaction. The seat trigger locks
  // the class row until commit, so nothing may be written while we wait on HTTP.
  const [{ today }] = await sql`
    SELECT (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date::text AS today`;
  const orders = new Map<
    string,
    { txns: Txn[]; product: string | null; contact: string; ids: string[] }
  >();
  for (const r of await sql`
    SELECT id, order_id, ghl_contact_id, status, amount_myr, refunded_myr, product, paid_at
    FROM salesprocess_payment
    WHERE live_mode AND order_id IS NOT NULL
      AND paid_at > now() - interval '120 days'`) {
    const o = orders.get(r.order_id) ?? {
      txns: [] as Txn[],
      product: null as string | null,
      contact: r.ghl_contact_id as string,
      ids: [] as string[],
    };
    o.ids.push(r.id as string);
    o.product ??= r.product;
    o.txns.push({
      status: r.status,
      paid_at: r.paid_at,
      amount_myr: Number(r.amount_myr),
      refunded_myr: Number(r.refunded_myr),
    });
    orders.set(r.order_id, o);
  }
  bump("orders (live, 120 days)", orders.size);

  const seen = new Map<string, string>(
    (
      await sql`SELECT id, status FROM enrolment WHERE id = ANY(${[...orders.keys()].map(enrolmentIdFor)})`
    ).map((r) => [r.id as string, r.status as string]),
  );
  const refunds: string[] = []; // enrolment ids to refund, no fetch needed
  const plans: Plan[] = [];
  const settingOf = async (key: string) =>
    (await sql`SELECT value FROM app_setting WHERE key = ${key}`)[0]?.value;
  const pairReg: Record<string, string> = { ...(await settingOf(PAIR_KEY)) };
  const marked = new Set<string>(
    ((await settingOf(HANDLED_KEY)) as string[] | undefined) ?? [],
  );
  const pairRegBefore = JSON.stringify(pairReg);

  for (const [orderId, o] of orders) {
    const { state, priceMyr } = orderState(o.txns);
    if (state === "ignore") {
      bump("skip: not paid or refunded");
      continue;
    }
    const courseCode = o.product ? PRODUCT_COURSE[o.product] : undefined;
    const janProduct = o.product ? JANUARY_PRODUCTS.has(o.product) : false;
    if (!courseCode && !janProduct) {
      bump("skip: unknown product");
      note("unknown product", o.product ?? "(none)");
      const at = new Date(Math.min(...o.txns.map((t) => t.paid_at.getTime())));
      if (state === "paid")
        flag({
          orderId,
          why: `paid, product not in any list (${o.product ?? "none"})`,
          paidAt: at,
          contact: o.contact,
        });
      continue;
    }
    const label = o.product!;
    const mine = seen.get(enrolmentIdFor(orderId));
    const recentJan =
      state === "paid" &&
      janProduct &&
      !(orderId in pairReg) &&
      Date.now() - Math.min(...o.txns.map((t) => t.paid_at.getTime())) <
        RECENT_MS;
    if (state === "paid" ? mine && !recentJan : mine && mine !== "confirmed") {
      bump("skip: already settled");
      continue;
    }
    if (state === "refunded" && mine === "confirmed") {
      refunds.push(enrolmentIdFor(orderId));
      continue;
    }

    let order: Order;
    try {
      order = await fetchOrder<Order>(orderId);
      fetched++;
    } catch {
      bump("skip: order fetch failed"); // message may carry order data
      note("order fetch failed", label);
      continue;
    }
    const paidAt = new Date(
      Math.min(...o.txns.map((t) => t.paid_at.getTime())),
    );
    // The first item that names a date.
    const slot =
      (order.items ?? [])
        .map((item) =>
          parseClassSlot(
            [item.price?.name, item.name, item.product?.description],
            paidAt,
          ),
        )
        .find(Boolean) ?? null;
    if (!slot) {
      bump("skip: no date");
      note("no date", label);
      if (state === "paid")
        flag({
          orderId,
          why: "paid, no class date in the order",
          paidAt,
          contact: o.contact,
        });
      continue;
    }
    // shortcut: orders for ended classes are re-fetched every run (~300 calls, ~140s/day); cache settled order ids if the window or volume grows.
    if (slot.end < today) {
      bump("skip: class ended");
      continue;
    }
    let fixedClass: string | undefined;
    let pair = false;
    if (janProduct && slot.start >= JANUARY_FROM) {
      const rule = pickJanuary(o.product, slot.start);
      if (!rule) {
        bump("skip: date not in the January list");
        if (state === "paid")
          flag({
            orderId,
            why: `paid, class date ${slot.start} not in the January list`,
            paidAt,
            contact: o.contact,
          });
        continue;
      }
      fixedClass = rule.classCode;
      pair = isPairOrder(
        (order.items ?? []).flatMap((i) => [
          i.price?.name,
          i.name,
          i.product?.description,
        ]),
      );
    } else if (!courseCode) {
      bump("skip: unknown product");
      continue;
    }
    plans.push({
      fixedClass,
      pair,
      orderId,
      state,
      priceMyr,
      courseCode: courseCode ?? "",
      label,
      contact: o.contact,
      paidAt,
      slot,
    });
  }
  stats["orders fetched from API"] = fetched;

  // Pass 2: one short transaction. Re-reads classes and enrolments, so a class
  // or seat made since pass 1 (LMS sync, checkout) is seen.
  const wStart = Date.now();
  await sql.begin(async (tx) => {
    await tx`SELECT pg_advisory_xact_lock(${SYNC_LOCK_KEY})`;

    const courseIds = new Map<string, string>(
      (
        await tx`SELECT id, code FROM course WHERE code = ANY(${[...new Set(Object.values(PRODUCT_COURSE))]})`
      ).map((r) => [r.code as string, r.id as string]),
    );
    const courseCodeById = new Map([...courseIds].map(([c, id]) => [id, c]));
    const classesByKey = new Map<string, Cls[]>(); // course code|start
    const classIds: string[] = [];
    for (const r of await tx`
      SELECT id, code, course_id, start_date::text AS start, language FROM class
      WHERE course_id = ANY(${[...courseIds.values()]}) AND status <> 'cancelled'`) {
      const k = `${courseCodeById.get(r.course_id)}|${r.start}`;
      classesByKey.set(k, [
        ...(classesByKey.get(k) ?? []),
        { id: r.id, code: r.code, language: r.language },
      ]);
      classIds.push(r.id);
    }
    const fixedCodes = [
      ...new Set(plans.flatMap((p) => (p.fixedClass ? [p.fixedClass] : []))),
    ];
    const fixedId = new Map<string, string>(); // class code -> id (never created here)
    if (fixedCodes.length)
      for (const r of await tx`SELECT id, code FROM class WHERE code = ANY(${fixedCodes}) AND status <> 'cancelled'`) {
        fixedId.set(r.code as string, r.id as string);
        classIds.push(r.id as string);
      }
    const enrolById = new Set<string>();
    const active = new Map<string, string>(); // person|class → enrolment id
    // person|class with a row the import did not make, in any status: staff
    // cancelled, transferred or refunded that buyer, so the import stays out.
    const handled = new Set<string>();
    const importIds = new Set(
      (
        await tx`SELECT DISTINCT order_id FROM salesprocess_payment WHERE order_id IS NOT NULL`
      ).map((r) => enrolmentIdFor(r.order_id)),
    );
    for (const r of await tx`
      SELECT id, person_id, class_id, status FROM enrolment
      WHERE class_id = ANY(${classIds})
         OR id = ANY(${plans.map((p) => enrolmentIdFor(p.orderId))})`) {
      enrolById.add(r.id);
      if (!["cancelled", "refunded", "transferred"].includes(r.status))
        active.set(`${r.person_id}|${r.class_id}`, r.id);
      if (!importIds.has(r.id)) handled.add(`${r.person_id}|${r.class_id}`);
    }
    const person = new Map<string, string>(
      (
        await tx`
          SELECT external_ref, person_id FROM touchpoint
          WHERE external_ref = ANY(${plans.map((p) => `ghl:${p.contact}`)})`
      ).map((r) => [r.external_ref as string, r.person_id as string]),
    );

    for (const id of refunds) {
      const res = await tx`
        UPDATE enrolment SET status = 'refunded' WHERE id = ${id} AND status = 'confirmed'`;
      bump(res.count ? "refunded" : "refund: nothing to change");
    }

    for (const {
      orderId,
      state,
      priceMyr,
      courseCode,
      label,
      contact,
      paidAt,
      slot,
      fixedClass,
      pair,
    } of plans) {
      const enrolId = enrolmentIdFor(orderId);
      if (fixedClass) pairReg[orderId] = pair ? fixedClass : "";
      if (enrolById.has(enrolId)) {
        bump("skip: already settled");
        continue;
      }
      const key = `${courseCode}|${slot.start}`;
      const found = fixedClass
        ? (fixedId.get(fixedClass) ?? null)
        : pickClass(classesByKey.get(key) ?? [], slot.language);
      if (fixedClass && !found) {
        bump("skip: January class missing");
        if (state === "paid")
          flag({
            orderId,
            why: `paid, class ${fixedClass} not found or cancelled`,
            paidAt,
            contact,
            classCode: fixedClass,
          });
        continue;
      }
      if (found === "ambiguous") {
        bump("skip: ambiguous class");
        note("ambiguous class", `${label} ${slot.start}`);
        continue;
      }
      const online = !fixedClass && ONLINE_COURSES.has(courseCode);
      const lang = slot.language ?? "en";
      let classId = found;
      let classCode =
        classesByKey.get(key)?.find((c) => c.id === found)?.code ?? "";
      // A refund never creates a class.
      if (!classId && state === "paid" && !fixedClass) {
        classId = classIdFor(courseCode, slot.start, lang);
        classCode = classCodeFor(courseCode, slot.start, lang);
        const made = await tx`
          INSERT INTO class ${tx({
            id: classId,
            course_id: courseIds.get(courseCode)!,
            code: classCode,
            start_date: slot.start,
            end_date: slot.end,
            language: lang,
            mode: online ? "online" : "in_person",
            venue_name: online ? null : "AI365 Hub",
            venue_address: online ? null : "TBC",
            city: online ? null : (slot.city ?? "TBC"),
            online_url: online ? "https://thelead.io" : null,
            capacity: ROOM_SEATS,
            status: "open",
            notes: online
              ? IMPORT_CLASS_NOTE
              : `${IMPORT_CLASS_NOTE} Venue address and city still TBC.`,
          })}
          ON CONFLICT (id) DO NOTHING RETURNING id`;
        // The id exists but not under this key: the LMS adopted and moved it, or staff cancelled it.
        if (!made.length) {
          bump("skip: class unavailable");
          continue;
        }
        classesByKey.set(key, [
          { id: classId, code: classCode, language: lang },
        ]);
        bump("insert class");
        note("new class", classCode);
      }
      if (!classId) {
        bump("skip: refund, no class");
        continue;
      }

      const p = person.get(`ghl:${contact}`);
      if (!p) {
        bump("skip: buyer not in CRM");
        if (fixedClass && state === "paid")
          flag({
            orderId,
            why: `paid, buyer not in the CRM yet (${fixedClass})`,
            paidAt,
            contact,
            classCode: fixedClass,
          });
        continue;
      }
      const holder = active.get(`${p}|${classId}`);

      if (state === "paid") {
        if (holder) {
          bump("already enrolled");
          continue;
        }
        if (handled.has(`${p}|${classId}`)) {
          bump("skip: handled in CRM");
          note("handled in CRM", classCode);
          continue;
        }
        try {
          await tx.savepoint(
            (s) => s`
              INSERT INTO enrolment ${s({
                id: enrolId,
                person_id: p,
                class_id: classId,
                status: "confirmed",
                payer_type: "self",
                price_paid_myr: priceMyr,
                created_at: paidAt,
              })}`,
          );
        } catch (e) {
          if (isNoSeats(e)) {
            bump("skip: class full");
            note("class full", classCode);
            continue;
          }
          throw e;
        }
        active.set(`${p}|${classId}`, enrolId);
        bump(`insert enrolment: ${classCode}`);
      } else if (holder) {
        // No import enrolment exists (else it was refunded above): another row holds the seat.
        bump("refund held by another row");
        note("refund held by another row", `${label} ${classCode}`);
      } else bump("refund: nothing to change");
    }

    // Remember which January orders are pair tickets (checked once, kept).
    if (JSON.stringify(pairReg) !== pairRegBefore)
      await tx`
        INSERT INTO app_setting (key, value) VALUES (${PAIR_KEY}, ${tx.json(pairReg)})
        ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`;

    // A pair ticket stays reported until its class has the second person's
    // seat (see below) or a person marks the order handled.
    for (const [orderId, classCode] of Object.entries(pairReg)) {
      const o = orders.get(orderId);
      if (!classCode || !o) continue;
      const [{ n }] = await tx`
        SELECT count(*)::int AS n FROM enrolment WHERE id = ${enrolmentIdFor(orderId)}`;
      if (!n) continue; // the buyer has no seat yet: reported on its own line
      flag({
        orderId,
        why: `pair ticket, only the buyer was seated: second person missing (${classCode})`,
        paidAt: new Date(Math.min(...o.txns.map((t) => t.paid_at.getTime()))),
        contact: o.contact,
        classCode,
        pair: true,
      });
    }

    // A flagged order is dropped from the report only when a seat belongs to
    // it: a seat paid by that order's payment, the buyer's seat in the class it
    // points at (any status: a person cancelled it), for a pair ticket a second
    // live seat in that class (paid by the order, or booked by the buyer), or
    // the order id is in app_setting HANDLED_KEY. No other seat hides it.
    if (cands.length) {
      const pmap = new Map<string, string>(
        (
          await tx`SELECT external_ref, person_id FROM touchpoint
                   WHERE external_ref = ANY(${cands.map((c) => `ghl:${c.contact}`)})`
        ).map((r) => [r.external_ref as string, r.person_id as string]),
      );
      for (const c of cands) {
        if (marked.has(c.orderId)) continue;
        const o = orders.get(c.orderId);
        const patterns = [c.orderId, ...(o?.ids ?? [])].map(
          (id) => `SalesProcess charge sp:${id}%`,
        );
        const linked = await tx`
          SELECT enrolment_id FROM payment
          WHERE enrolment_id IS NOT NULL AND notes LIKE ANY(${patterns})`;
        const buyerSeat = enrolmentIdFor(c.orderId);
        const who = pmap.get(`ghl:${c.contact}`);
        let handledBySeat: boolean;
        if (c.pair) {
          const [{ n }] = await tx`
            SELECT count(*)::int AS n FROM enrolment e JOIN class cl ON cl.id = e.class_id
            WHERE cl.code = ${c.classCode ?? null} AND e.id <> ${buyerSeat}
              AND e.status NOT IN ('cancelled', 'refunded', 'transferred')
              AND (e.id = ANY(${linked.map((r) => r.enrolment_id as string)}::uuid[])
                   OR (${who ?? null}::uuid IS NOT NULL AND e.booker_person_id = ${who ?? null}::uuid))`;
          handledBySeat = n > 0;
        } else {
          let inClass = false;
          if (who && c.classCode) {
            const [{ n }] = await tx`
              SELECT count(*)::int AS n FROM enrolment e JOIN class cl ON cl.id = e.class_id
              WHERE e.person_id = ${who} AND cl.code = ${c.classCode}`;
            inClass = n > 0;
          }
          handledBySeat = linked.length > 0 || inClass;
        }
        if (!handledBySeat) attention.push(`order ${c.orderId}: ${c.why}`);
      }
    }
    writeMs = Date.now() - wStart;
    if (!apply) throw new Error("dry-run");
  });
} catch (e) {
  if (!(e instanceof Error && e.message === "dry-run")) {
    console.error(e instanceof Error ? e.message : e);
    process.exitCode = 1;
  }
} finally {
  await sql.end();
}
console.log(apply ? "APPLIED" : "DRY RUN (rolled back)");
console.table(stats);
for (const [name, m] of Object.entries(lists)) {
  console.log(name);
  console.table(Object.fromEntries(m));
}
if (attention.length) {
  console.log(
    `ATTENTION: ${attention.length} paid order(s) need a person (order ids only)`,
  );
  for (const a of attention) console.log(a);
  if (apply) process.exitCode = 1; // the red run is what job-watch alerts on
}
console.log(
  `orders fetched: ${fetched}, wall time: ${((Date.now() - started) / 1000).toFixed(1)}s, write phase: ${(writeMs / 1000).toFixed(2)}s`,
);
