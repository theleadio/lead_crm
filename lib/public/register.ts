import { writeAudit } from "../audit.ts";
import {
  MIN_EXPIRY_MS,
  appBase,
  checkoutConfigured,
  embeddedMode,
  publishableKey,
  senFromMyr,
  type CheckoutPort,
  type EmbeddedMode,
} from "../payments/checkout.ts";
import { discountSen, findPromotion, type Promo } from "../payments/promo.ts";
import { db, withTransaction } from "../sql.ts";
import { orderAmountFor, pairPriceFor } from "../sales/sites/model.ts";
import { publishedOrderBlock } from "../sales/sites/order-block.ts";
import { paxOffSen, paxRule } from "../sales/sites/pax-rules.ts";
import type { Billing } from "../validation/billing.ts";
import { leadSchema, type RegisterInput } from "../validation/public.ts";
import { captureLead, type LeadContext } from "./leads.ts";

// Spec §8.3 steps 2-4 (step 1 is §8.2's, run by the shared intake flow).
//
// What this file does and does not do: it reserves the seat and asks for the
// payment page. Nothing here confirms a payment, writes a `payment` row or
// touches the deal's stage — the Stripe webhook owns the first two (§11.2),
// and whether a sent link moves the deal to `checkout_sent` is O44, still
// unanswered, so the stage is left alone.

// A buyer matched to a contact by phone alone keeps that contact's record, and
// the address typed here was dropped: with no address there, the seat's class
// emails had nowhere to go. An empty address is filled, never replaced, and
// never with one another contact already has.
async function fillMissingEmail(personId: string, email: string | null) {
  if (!email) return;
  const [filled] = await db()`
    UPDATE person SET email = ${email}
    WHERE id = ${personId} AND email_norm IS NULL
      AND NOT EXISTS (
        SELECT 1 FROM person o
        WHERE o.email_norm = lower(btrim(${email}))
          AND o.deleted_at IS NULL AND o.merged_into_id IS NULL)
    RETURNING id`;
  if (filled)
    await writeAudit({
      userId: null,
      action: "update",
      entity: "person",
      entityId: personId,
      before: { email: null },
      after: { email, source: "class_registration" },
    });
}

// amountMyr: what the new session charges before any coupon (the class price,
// or the 2-pax price), for the page's InitiateCheckout value. A replayed
// request (same key) answers without it.
export type RegisterResult =
  | {
      kind: "checkout";
      personId: string;
      dealId: string;
      checkoutUrl: string;
      amountMyr?: string;
    }
  // The card form in the visitor's page: the session's client secret instead of
  // a payment URL. Only when the caller asked and a publishable key is set.
  | {
      kind: "embedded";
      personId: string;
      dealId: string;
      clientSecret: string;
      publishableKey: string;
      uiMode: EmbeddedMode;
      amountMyr?: string;
    }
  | { kind: "hrdc"; personId: string; dealId: string }
  | { kind: "class_unavailable" }
  | { kind: "no_seats" }
  | { kind: "already_enrolled" }
  // The second participant of a two-person ticket is already in this class (or
  // is the buyer). Nothing is held and nothing is charged.
  | { kind: "companion_unavailable" }
  | { kind: "not_configured" }
  | { kind: "coupon_invalid" }
  | { kind: "provider_failed" };

// Seat statuses that mean this person is already in this class. `reserved` is
// absent on purpose: an unpaid reservation of theirs is reused below.
const PAST_RESERVED = [
  "payment_pending",
  "confirmed",
  "onboarded",
  "attended",
  "completed",
  "no_show",
  "waitlisted",
];

const SEAT_GUARD_EXEMPT = ["cancelled", "completed"];

export type RegisterDeps = {
  env: Record<string, string | undefined>;
  checkout: CheckoutPort;
  // Looks a coupon code up (default: Stripe). null = no such code.
  promo?: (code: string) => Promise<Promo | null | "error">;
};

// Where Stripe sends the visitor back. Server configuration only: a Host,
// Origin or forwarded header could be spoofed, and a payer would land on
// someone else's site. The locale picks the path, which is the only thing the
// body's `locale` is for.
const OWN_RETURN_PREFIXES = [
  "https://ai.thelead.io/",
  "https://thelead.io/",
  "https://www.thelead.io/",
];
export function returnUrls(
  env: RegisterDeps["env"],
  locale: "en" | "zh",
  classCode: string,
  returnUrl?: string | null,
  cancelUrl?: string | null,
): { successUrl: string; cancelUrl: string } | null {
  const base = appBase(env);
  if (!base) return null;
  // A lead_sales page brings its own thank-you address; only ours is believed.
  if (returnUrl && OWN_RETURN_PREFIXES.some((x) => returnUrl.startsWith(x)))
    return {
      successUrl: `${returnUrl}${returnUrl.includes("?") ? "&" : "?"}session_id={CHECKOUT_SESSION_ID}`,
      // A cancelled payment goes back to the order form when the page says
      // where it is (CRM site checkouts); otherwise to the return page.
      cancelUrl:
        cancelUrl && OWN_RETURN_PREFIXES.some((x) => cancelUrl.startsWith(x))
          ? cancelUrl
          : returnUrl,
    };
  const prefix = locale === "zh" ? "/zh" : "";
  return {
    // Stripe fills {CHECKOUT_SESSION_ID} itself; the thank-you page only
    // reads it to tell a visitor who arrived without one that nothing is
    // confirmed yet (§10.4).
    successUrl: `${base}${prefix}/register/thank-you?session_id={CHECKOUT_SESSION_ID}`,
    cancelUrl: `${base}${prefix}/register/${encodeURIComponent(classCode)}`,
  };
}

export async function register(
  input: RegisterInput,
  ctx: LeadContext,
  deps: RegisterDeps,
): Promise<RegisterResult> {
  // Step 1: §8.2, whole. A refused class below still leaves the lead, its
  // attribution, its consent and its deal behind — a visitor who clicked a
  // stale link is still worth having.
  // A registration always has a deal: createDeal is not the register route's.
  const lead = (await captureLead(
    // An HRDC choice here is one person's seat; the company form asks for more.
    { ...input, createDeal: true, headcount: input.hrdcIntended ? 1 : null },
    ctx,
  )) as {
    personId: string;
    dealId: string;
  };
  await fillMissingEmail(lead.personId, input.email);

  const sql = db();
  // Step 2: the class. Seats are not judged here (§8.3): a stored `full` can
  // lag an expired reservation by up to 15 minutes, so step 4 decides.
  // "Today" is the Malaysian date, as the §8.1 feed's cut-off is.
  const [cls] = await sql`
    SELECT c.id, c.code, c.status, c.capacity, c.start_date,
           coalesce(c.price_myr, co.list_price_myr) AS price_myr,
           co.name_en, co.name_zh, co.track, c.language
    FROM class c JOIN course co ON co.id = c.course_id
    WHERE lower(c.code) = lower(${input.classCode})
      AND c.is_public
      AND c.status IN ('open', 'few_seats', 'full')
      AND c.start_date > (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date`;
  if (!cls) return { kind: "class_unavailable" };

  // Step 3: HRDC is invoiced, not card-paid (§10.4, §12.6). No reservation,
  // no payment page, and the provider is never called — so this path works
  // even with no Stripe key configured.
  if (input.hrdcIntended)
    return { kind: "hrdc", personId: lead.personId, dealId: lead.dealId };

  if (!checkoutConfigured(deps.env)) return { kind: "not_configured" };
  const urls = returnUrls(
    deps.env,
    input.locale,
    cls.code as string,
    input.returnUrl,
    input.cancelUrl,
  );
  if (!urls) return { kind: "not_configured" };

  // Step 4: the amount, before anything is held. A class with no price and a
  // course with no list price cannot be charged for: the provider refuses it
  // as a bad amount, and holding the seat first would take it out of the
  // class for the length of the hold, for a payment nobody could have made.
  //
  // Our data is wrong, not the visitor's input, so it is logged and answered
  // as unconfigured rather than as something they did (§13).
  let amountMyr = String(cls.price_myr ?? "");
  // Everyone after the buyer. `companion` is the older one-person form.
  const companions =
    input.companions ?? (input.companion ? [input.companion] : []);
  // A company's contact person may pay without coming: then every seat is
  // one of the others.
  const attending = !input.billing || input.attending;
  if (!attending && !companions.length) return { kind: "class_unavailable" };
  const people = companions.length + (attending ? 1 : 0);
  // A stated head count must match the people sent.
  if (input.pax > 1 && input.pax !== people)
    return { kind: "class_unavailable" };
  // Charged once per person on a many-people order (a quantity on Stripe's
  // page); 1 for a single price, the 2-pax price included.
  let quantity = 1;
  // The group discount on the whole order, in sen (pax-rules.ts).
  let groupOffSen = 0;
  // A 2-pax or many-people ticket: what it costs is read from the published
  // order block that offers it for this class. The caller only says where to
  // look. Not offered there (the page changed, or never offered it), or no
  // other participant: nothing is held and nothing is charged.
  if (input.pairTicket) {
    const block = await publishedOrderBlock(
      input.pairTicket.pageId,
      input.pairTicket.formId,
    );
    if (!block || people < 2) return { kind: "class_unavailable" };
    const pair =
      people === 2 ? pairPriceFor(block.order, cls.code as string) : null;
    const amount =
      pair ??
      orderAmountFor(block.order, cls.code as string, people, amountMyr);
    if (!amount) return { kind: "class_unavailable" };
    if (!pair) {
      const rule = paxRule({
        track: cls.track as string,
        nameEn: cls.name_en as string,
      });
      if (rule && people > rule.maxPax) return { kind: "class_unavailable" };
      groupOffSen = paxOffSen(rule, people, senFromMyr(amountMyr) ?? 0);
      quantity = people;
    }
    amountMyr = amount;
  } else if (companions.length > 1) {
    // Only a page that offers several people can sell them.
    return { kind: "class_unavailable" };
  }
  if (senFromMyr(amountMyr) === null) {
    console.error("class has no usable price; registration refused", cls.code);
    return { kind: "not_configured" };
  }

  // A coupon is checked before the seat is held, so a bad code holds nothing.
  let promotionCodeId: string | undefined;
  const couponCode = (input.couponCode ?? "").trim();
  if (couponCode) {
    const found = await (deps.promo ?? ((c) => findPromotion(deps.env, c)))(
      couponCode,
    );
    if (found === "error") return { kind: "provider_failed" };
    if (!found) return { kind: "coupon_invalid" };
    // Never both (Shawn, 29 Dec): the bigger of the code and the group
    // discount is what the buyer gets.
    const full = senFromMyr(amountMyr) ?? 0;
    if (!groupOffSen || discountSen(full, found) > groupOffSen) {
      promotionCodeId = found.id;
      groupOffSen = 0;
    }
  }
  if (groupOffSen)
    amountMyr = (((senFromMyr(amountMyr) ?? 0) - groupOffSen) / 100).toFixed(2);

  // Step 5: the seat. One transaction under the class row lock, as every
  // other seat claim is (§7 Transactions); the database's trigger is the
  // authority and raises `no_seats` on an oversell (§12.1).
  // A two-person ticket: the second participant becomes a person now, so the
  // seat for them is held with the buyer's and both die together if unpaid.
  // Every other person on the order becomes a person now, so their seats are
  // held with the buyer's and all die together if unpaid. Two of them (or
  // one and the buyer) being the same person is refused: one seat each.
  const companionPersonIds: string[] = [];
  for (const one of companions) {
    const c = (await captureLead(
      leadSchema.parse({
        fullName: one.fullName,
        email: one.email,
        phone: one.phone,
        createDeal: false,
        preferredLanguage: input.preferredLanguage,
      }),
      ctx,
    )) as { personId: string };
    if (c.personId === lead.personId || companionPersonIds.includes(c.personId))
      return { kind: "companion_unavailable" };
    await fillMissingEmail(c.personId, one.email);
    companionPersonIds.push(c.personId);
  }

  const held = await holdSeat(
    lead,
    cls,
    companionPersonIds,
    input.pairTicket ? amountMyr : null,
    { attending, billing: input.billing },
  );
  if (held.kind === "companion_enrolled")
    return { kind: "companion_unavailable" };
  if (held.kind !== "ok") return held;
  const mode = embeddedMode(deps.env);
  const embeddedKey = input.embedded && mode ? publishableKey(deps.env) : null;

  const session = await deps.checkout({
    dealId: lead.dealId,
    enrolmentId: held.enrolmentId,
    classId: cls.id as string,
    amountMyr,
    productName: `${courseName(cls)} (${cls.code})`,
    expiresAt: held.expiresAt,
    ...(held.companionEnrolmentIds.length
      ? { companionEnrolmentIds: held.companionEnrolmentIds }
      : {}),
    ...(quantity > 1 ? { quantity } : {}),
    ...(promotionCodeId ? { promotionCodeId } : {}),
    ...(embeddedKey && mode ? { embedded: mode } : {}),
    ...urls,
  });
  if (session.kind === "not_configured") return { kind: "not_configured" };
  if (session.kind === "failed") {
    // The reservation stands and expires on its own (§12.1); a retry reuses
    // the same per-enrolment idempotency key and gets the same session.
    console.error("checkout session failed", session.detail);
    return { kind: "provider_failed" };
  }

  // Outside the seat transaction on purpose: an external call inside it would
  // hold the class row's lock for as long as Stripe takes. If this write
  // fails the session is orphaned, and both it and the hold expire together.
  await sql`
    UPDATE deal
    SET checkout_url = ${session.url}, checkout_session_id = ${session.id},
        checkout_sent_at = now()
    WHERE id = ${lead.dealId}`;

  // An embedded session has no URL, only the secret for the card form.
  if (session.url === null) {
    if (!session.clientSecret || !embeddedKey)
      return { kind: "provider_failed" };
    return {
      kind: "embedded",
      personId: lead.personId,
      dealId: lead.dealId,
      clientSecret: session.clientSecret,
      publishableKey: embeddedKey,
      uiMode: mode ?? "embedded_page",
      amountMyr,
    };
  }

  return {
    kind: "checkout",
    personId: lead.personId,
    dealId: lead.dealId,
    checkoutUrl: session.url,
    amountMyr,
  };
}

type ClassRow = Record<string, unknown>;

// §8.1's rule, reused: a Chinese class carries its Chinese name when the
// course has one. The product name is what a payer sees on Stripe's page.
function courseName(cls: ClassRow): string {
  const zh = cls.name_zh as string | null;
  return cls.language === "zh" && zh ? zh : (cls.name_en as string);
}

type HeldSeat =
  | {
      kind: "ok";
      enrolmentId: string;
      expiresAt: Date;
      // The other people's held seats, in the order they were sent.
      companionEnrolmentIds: string[];
    }
  | { kind: "no_seats" }
  | { kind: "already_enrolled" }
  | { kind: "companion_enrolled" };

async function holdSeat(
  lead: { personId: string; dealId: string },
  cls: ClassRow,
  companionPersonIds: string[] = [],
  // A 2-pax or many-people ticket's price: the buyer's seat records what the
  // whole order paid.
  pairPriceMyr: string | null = null,
  order: { attending: boolean; billing: Billing | null } = {
    attending: true,
    billing: null,
  },
): Promise<HeldSeat> {
  const classId = cls.id as string;
  // The seat that carries the order (its price, payment and billing details):
  // the buyer's own, or the first person's when the buyer is not coming.
  const primaryId = order.attending ? lead.personId : companionPersonIds[0];
  const others = order.attending
    ? companionPersonIds
    : companionPersonIds.slice(1);
  // The buyer is "booker" on every seat that is not their own.
  const booker = order.attending ? null : lead.personId;
  const payerType = order.billing ? "company" : "self";
  const price = pairPriceMyr ?? (cls.price_myr as string);
  try {
    return await withTransaction(async (): Promise<HeldSeat> => {
      const sql = db();
      await sql`SELECT id FROM class WHERE id = ${classId} FOR UPDATE`;

      // Another person's seat, held beside the buyer's. The buyer's seat
      // records the whole price, so this row carries none. It is booked by the
      // buyer, holds the same moment, and is confirmed by the payment webhook
      // together with the buyer's (paxMetadata in payments/checkout.ts).
      const holdCompanion = async (
        companionPersonId: string,
        expiresAt: Date,
      ): Promise<{ id: string } | "companion_enrolled" | "no_seats"> => {
        const [theirs] = await sql`
          SELECT id, status, booker_person_id FROM enrolment
          WHERE person_id = ${companionPersonId} AND class_id = ${classId}
            AND status NOT IN ('cancelled', 'refunded', 'transferred')`;
        if (theirs) {
          // Our own earlier hold (the buyer came back to pay): keep it, and
          // move it to the same moment as the buyer's.
          if (
            theirs.status === "reserved" &&
            theirs.booker_person_id === lead.personId
          ) {
            await sql`UPDATE enrolment SET seat_reserved_until = ${expiresAt}, payer_type = ${payerType} WHERE id = ${theirs.id}`;
            return { id: theirs.id as string };
          }
          return "companion_enrolled";
        }
        if (
          !SEAT_GUARD_EXEMPT.includes(cls.status as string) &&
          (await seatsTaken(classId)) >= (cls.capacity as number)
        )
          return "no_seats";
        const [made] = await sql`
          INSERT INTO enrolment (person_id, class_id, deal_id, booker_person_id,
                                 status, payer_type, price_paid_myr,
                                 seat_reserved_until)
          VALUES (${companionPersonId}, ${classId}, ${lead.dealId}, ${lead.personId},
                  'reserved', ${payerType}, 0, ${expiresAt})
          RETURNING id`;
        await sql`
          INSERT INTO event_outbox (type, aggregate_type, aggregate_id, payload)
          VALUES ('EnrolmentCreated', 'enrolment', ${made.id},
                  ${sql.json({
                    enrolmentId: made.id as string,
                    personId: companionPersonId,
                    classId,
                    status: "reserved",
                  })})`;
        await writeAudit({
          userId: null,
          action: "create",
          entity: "enrolment",
          entityId: made.id as string,
          before: null,
          after: {
            source: "public_register",
            status: "reserved",
            booked_by: lead.personId,
          },
        });
        return { id: made.id as string };
      };
      const finish = async (
        enrolmentId: string,
        expiresAt: Date,
      ): Promise<HeldSeat> => {
        const ids: string[] = [];
        if (order.billing)
          await saveBilling(enrolmentId, lead.personId, order.billing);
        else if (mine)
          await sql`DELETE FROM enrolment_billing WHERE enrolment_id = ${enrolmentId}`;
        for (const personId of others) {
          const c = await holdCompanion(personId, expiresAt);
          // Thrown, not returned: the transaction is rolled back, so no seat
          // of this order (the buyer's or an earlier person's) is left held.
          if (c === "no_seats") throw new HoldRefused("no_seats");
          if (c === "companion_enrolled")
            throw new HoldRefused("companion_enrolled");
          ids.push(c.id);
        }
        return {
          kind: "ok",
          enrolmentId,
          expiresAt,
          companionEnrolmentIds: ids,
        };
      };

      // A reservation of their own is reused rather than doubled: §5 refuses
      // a second live row anyway, and a visitor who came back to pay should
      // get their seat, not a constraint name. Anything further along means
      // they are already registered.
      const [mine] = await sql`
        SELECT id, status, seat_reserved_until, booker_person_id,
               price_paid_myr FROM enrolment
        WHERE person_id = ${primaryId} AND class_id = ${classId}
          AND status NOT IN ('cancelled', 'refunded', 'transferred')`;
      if (mine && PAST_RESERVED.includes(mine.status as string))
        return {
          kind: order.attending ? "already_enrolled" : "companion_enrolled",
        };
      // Somebody else's hold on this person is not ours to take over.
      if (mine && booker && mine.booker_person_id !== booker)
        return { kind: "companion_enrolled" };
      // A buyer back with a 2-pax ticket: their held seat records the 2-pax
      // price. A one-person retry leaves the row as it was.
      // A seat that was first held beside someone else's order carries no
      // price (RM0); when its person now buys their own, it takes the price.
      if (mine && (pairPriceMyr || Number(mine.price_paid_myr) === 0))
        await sql`UPDATE enrolment SET price_paid_myr = ${price} WHERE id = ${mine.id}`;
      if (mine)
        await sql`UPDATE enrolment SET booker_person_id = ${booker}, payer_type = ${payerType} WHERE id = ${mine.id}`;
      if (mine) {
        const hold = new Date(mine.seat_reserved_until as string);
        // More than Stripe's minimum left, so the payment page can be given
        // this exact moment and the seat and the page die together.
        if (hold.getTime() > Date.now() + MIN_EXPIRY_MS)
          return finish(mine.id as string, hold);
        // Otherwise the hold is refreshed rather than reused, which covers
        // two cases at once.
        //
        // Under half an hour left: the provider will not accept an expiry
        // nearer than 30 minutes and raises it, which would put the payment
        // page past the seat — a payer could pay for a seat that had already
        // been freed. Refreshing moves the seat instead of the page.
        //
        // Already run out, with `expire_reservations()` not swept yet (up to
        // 15 minutes, §12.1): the row holds no seat while it waits, so the
        // seat guard still applies to this update and an oversell is still
        // refused.
        //
        // shortcut: the per-enrolment idempotency key is unchanged, so Stripe
        // may refuse the new session as a key replayed with different
        // parameters; the visitor's retry then books cleanly against the
        // refreshed hold. Upgrade when a reservation is allowed to outlive
        // its payment page — Shawn is writing that rule into §8.3 (#12).
        const [refreshed] = await sql`
          UPDATE enrolment
          SET seat_reserved_until = now() + make_interval(hours => coalesce((
                SELECT (value #>> '{}')::int FROM app_setting
                WHERE key = 'stripe_reservation_hours'), 24))
          WHERE id = ${mine.id}
          RETURNING id, seat_reserved_until`;
        return finish(
          refreshed.id as string,
          new Date(refreshed.seat_reserved_until as string),
        );
      }

      // The service's own check, for the friendly answer; the trigger is the
      // authority and would refuse an oversell anyway (§12.1). An order of
      // several people needs every seat free before any is held.
      if (
        !SEAT_GUARD_EXEMPT.includes(cls.status as string) &&
        (await seatsTaken(classId)) + others.length >= (cls.capacity as number)
      )
        return { kind: "no_seats" };

      // The hold is the setting's, read on the server: 24 hours
      // (`stripe_reservation_hours`, migration 006). Stripe is given the same
      // moment, so the seat and the payment page die together.
      const [created] = await sql`
        INSERT INTO enrolment (person_id, class_id, deal_id, booker_person_id,
                               status, payer_type, price_paid_myr,
                               seat_reserved_until)
        VALUES (${primaryId}, ${classId}, ${lead.dealId}, ${booker},
                'reserved', ${payerType}, ${price},
                now() + make_interval(hours => coalesce((
                  SELECT (value #>> '{}')::int FROM app_setting
                  WHERE key = 'stripe_reservation_hours'), 24)))
        RETURNING id, seat_reserved_until`;

      await sql`
        INSERT INTO event_outbox (type, aggregate_type, aggregate_id, payload)
        VALUES ('EnrolmentCreated', 'enrolment', ${created.id},
                ${sql.json({
                  enrolmentId: created.id as string,
                  personId: primaryId,
                  classId,
                  status: "reserved",
                })})`;

      // No IP and no personal data, as every public write (§8.2, PDPA).
      await writeAudit({
        userId: null,
        action: "create",
        entity: "enrolment",
        entityId: created.id as string,
        before: null,
        after: { source: "public_register", status: "reserved" },
      });

      return finish(
        created.id as string,
        new Date(created.seat_reserved_until as string),
      );
    });
  } catch (err) {
    if (err instanceof HoldRefused) return { kind: err.kind };
    if (isNoSeats(err)) return { kind: "no_seats" };
    throw err;
  }
}

// The company behind an order: its record (found by registration number, else
// made; an existing record is never changed from a public form).
export async function findOrAddCompany(b: Billing): Promise<string> {
  const sql = db();
  const regNo = b.registrationNo.replace(/[^A-Za-z0-9]/g, "").toUpperCase();
  // A quotation saved before the number is known is matched by name instead.
  const [have] = await sql`
    SELECT id FROM company
    WHERE deleted_at IS NULL
      AND CASE WHEN ${regNo} = '' THEN lower(legal_name) = lower(${b.companyName})
          ELSE upper(regexp_replace(registration_no, '[^A-Za-z0-9]', '', 'g')) = ${regNo}
          END
    ORDER BY created_at LIMIT 1`;
  if (have) return have.id as string;
  const [made] = await sql`
    INSERT INTO company (legal_name, registration_no, billing_address, billing_email)
    VALUES (${b.companyName}, ${b.registrationNo || null},
            ${`${b.street}, ${b.postcode} ${b.city}, ${b.state}`},
            ${b.billingEmail})
    RETURNING id`;
  await writeAudit({
    userId: null,
    action: "create",
    entity: "company",
    entityId: made.id as string,
    before: null,
    after: { source: "public_register" },
  });
  return made.id as string;
}

// The order's company, the contact person's link to it, and what the
// e-invoice needs, kept with the order.
export async function saveBilling(
  enrolmentId: string,
  contactId: string,
  b: Billing,
): Promise<void> {
  const sql = db();
  const companyId = await findOrAddCompany(b);
  await sql`
    INSERT INTO company_membership (person_id, company_id, is_hr_contact, is_billing_contact)
    VALUES (${contactId}, ${companyId}, true, true)
    ON CONFLICT (person_id, company_id) WHERE end_date IS NULL DO NOTHING`;
  await sql`
    INSERT INTO enrolment_billing (enrolment_id, company_id, company_name,
      registration_no, tin, sst_no, street, postcode, city, state, billing_email)
    VALUES (${enrolmentId}, ${companyId}, ${b.companyName}, ${b.registrationNo},
      ${b.tin}, ${b.sstNo}, ${b.street}, ${b.postcode}, ${b.city}, ${b.state},
      ${b.billingEmail})
    ON CONFLICT (enrolment_id) DO UPDATE SET
      company_id = excluded.company_id, company_name = excluded.company_name,
      registration_no = excluded.registration_no, tin = excluded.tin,
      sst_no = excluded.sst_no, street = excluded.street,
      postcode = excluded.postcode, city = excluded.city,
      state = excluded.state, billing_email = excluded.billing_email,
      updated_at = now()`;
}

// One person of a several-people order can't be seated: thrown inside the
// seat transaction so every seat it held is rolled back with it.
class HoldRefused extends Error {
  readonly kind: "no_seats" | "companion_enrolled";
  constructor(kind: "no_seats" | "companion_enrolled") {
    super(kind);
    this.kind = kind;
  }
}

// Migration 006 raises `no_seats` (SQLSTATE P0001) on any write that oversells.
const isNoSeats = (e: unknown) =>
  Boolean((e as { message?: string }).message?.includes("no_seats"));

// The database's own count (migration 006), read under the class row lock, as
// the three services do it — the friendly message is judged by the number
// that refuses an oversell.
async function seatsTaken(classId: string): Promise<number> {
  const [row] = await db()`SELECT class_seats_taken(${classId}) AS taken`;
  return row.taken as number;
}

// A repeat `idempotencyKey` (§8.2 step 8) answers with the first call's
// outcome. Nothing new is stored for this: the touchpoint finds the person and
// the deal, the person's `reserved` row for the class is the reservation, and
// the deal holds the payment page. A link whose hold has passed is treated as
// gone, so the caller issues a new session for the same reservation.
export async function findRegisterReplay(
  key: string,
  classCode: string,
): Promise<
  | { kind: "checkout"; personId: string; dealId: string; checkoutUrl: string }
  | { kind: "hrdc"; personId: string; dealId: string }
  | null
> {
  const sql = db();
  const [row] = await sql`
    SELECT t.person_id, d.id AS deal_id, d.checkout_url, d.funding_type,
           e.id AS enrolment_id, e.seat_reserved_until
    FROM touchpoint t
    JOIN deal d ON d.source_touchpoint_id = t.id
    LEFT JOIN class c ON lower(c.code) = lower(${classCode})
    LEFT JOIN enrolment e ON (e.person_id = t.person_id
                              OR e.booker_person_id = t.person_id)
                         AND e.class_id = c.id AND e.status = 'reserved'
    WHERE t.channel = 'web_form' AND t.external_ref = ${key}
    ORDER BY e.seat_reserved_until DESC NULLS LAST
    LIMIT 1`;
  if (!row) return null;
  const personId = row.person_id as string;
  const dealId = row.deal_id as string;
  // An HRDC registration reserves nothing, so there is nothing else to find.
  if (!row.enrolment_id)
    return row.funding_type === "hrdc"
      ? { kind: "hrdc", personId, dealId }
      : null;
  const live =
    row.checkout_url &&
    row.seat_reserved_until &&
    new Date(row.seat_reserved_until as string) > new Date();
  return live
    ? {
        kind: "checkout",
        personId,
        dealId,
        checkoutUrl: row.checkout_url as string,
      }
    : null;
}
