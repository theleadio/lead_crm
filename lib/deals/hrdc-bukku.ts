import type postgres from "postgres";
import { writeAudit } from "../audit.ts";
import { canConfirmHrdcMoney, type Viewer } from "../auth/permissions.ts";
import {
  addContact,
  addQuote,
  BukkuError,
  findContacts,
  findProduct,
  getQuote,
  quotePdf,
  quotesOf,
  type Bukku,
  type BukkuContact,
  type BukkuQuote,
} from "../bukku/client.ts";
import { isUuid } from "../people/service.ts";
import { db, withTransaction } from "../sql.ts";
import { proofKeyFor, putPdf } from "../uploads/signer.ts";
import { addressLines } from "./address-lines.ts";
import { HRDC_TITLES } from "./hrdc-email.ts";
import { NO_QUOTATION, quotationPrefix } from "./hrdc-files.ts";

// The HRDC quotation, made in Bukku from the deal. Finance sees it all first
// and presses Create; nothing here goes to the customer.

// Bukku's own product names, by HRD Corp course code.
export const BUKKU_PRODUCTS: Record<string, string> = {
  "10001793155": "Data Science",
  "10001792454": "AI Agentic Automation",
  "10001793595": "AI Business Professional",
  "10001796260": "Full Stack 360",
  "10001800254": "Professional AI Engineering",
};

export type QuotationDraft = {
  company: string;
  address: string | null;
  // The company is a customer in Bukku already.
  known: boolean;
  // New to Bukku, and we have no registration number to give it.
  noRegNo: boolean;
  title: string;
  headcount: number;
  unitPrice: string;
  total: string;
  // What stops it, in words for the screen.
  missing: string[];
  // The company's quotations there: one may be this deal's already.
  existing: { id: number; number: string; date: string; amount: string }[];
};

export type QuotationResult =
  | {
      kind: "ok";
      number: string;
      pdf: boolean;
      total: string;
      differs: boolean;
    }
  | { kind: "not_found" }
  | { kind: "forbidden" }
  | { kind: "stale" }
  | { kind: "not_configured" }
  | { kind: "invalid"; message: string }
  // Bukku said no, or gave no answer (then it may have been made).
  | { kind: "refused" }
  | { kind: "no_answer" };

export type QuotationFailure = Exclude<QuotationResult, { kind: "ok" }>;

const sen = (myr: string | number) => Math.round(Number(myr) * 100);
const myr = (s: number) => (s / 100).toFixed(2);

async function loadDeal(id: string): Promise<postgres.Row | undefined> {
  if (!isUuid(id)) return undefined;
  const [deal] = await db()`
    SELECT d.id, d.stage, d.version::int AS version, d.funding_type,
           d.headcount, d.amount_myr::text AS amount_myr,
           d.hrdc_quote_id::float8 AS quote_id, d.hrdc_quote_number,
           d.course_id, co.hrdc_programme_code,
           comp.id AS company_id, comp.legal_name AS company,
           comp.billing_address AS address,
           nullif(btrim(comp.registration_no), '') AS reg_no, p.email, p.phone_e164,
           (now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date::text AS today
    FROM deal d
    JOIN person p ON p.id = d.person_id
    LEFT JOIN company comp ON comp.id = d.company_id
    LEFT JOIN course co ON co.id = d.course_id
    WHERE d.id = ${id} AND d.deleted_at IS NULL AND d.pipeline = 'corporate'`;
  return deal;
}

const NO_REG_NO =
  "Bukku wants this company's registration number (SSM). Add it on the company's page: press Edit there.";

function missingFor(deal: postgres.Row): string[] {
  const { headcount, amount_myr: value } = deal;
  return [
    ["won", "lost"].includes(deal.stage) && "This deal is closed.",
    deal.funding_type !== "hrdc" && "Set the funding type to HRDC.",
    !deal.company && "Add the company in step 1.",
    !headcount && "Add the headcount in step 1.",
    !deal.course_id && "Set the course: press Edit.",
    deal.course_id &&
      !BUKKU_PRODUCTS[deal.hrdc_programme_code] &&
      "This course isn't matched to a Bukku product yet. Make the quotation in Bukku and upload its PDF.",
    !(sen(value ?? 0) > 0) && "Set the Value: press Edit.",
    headcount &&
      sen(value ?? 0) % headcount !== 0 &&
      `RM${value} doesn't divide evenly between ${headcount} people. Change the Value or the headcount.`,
  ].filter((m): m is string => Boolean(m));
}

function failed(e: unknown): QuotationFailure {
  if (!(e instanceof BukkuError)) throw e;
  console.error(e.message);
  if (e.refused && e.fields.includes("reg_no"))
    return { kind: "invalid", message: NO_REG_NO };
  return { kind: e.refused ? "refused" : "no_answer" };
}

// The company's quotations that no other deal has.
async function freeQuotes(
  bukku: Bukku,
  contact: BukkuContact,
  dealId: string,
): Promise<BukkuQuote[]> {
  const quotes = await quotesOf(bukku, contact);
  const taken = await takenBy(
    dealId,
    quotes.map((q) => q.id),
  );
  return quotes.filter((q) => !taken.has(q.id));
}

async function takenBy(dealId: string, ids: number[]): Promise<Set<number>> {
  if (!ids.length) return new Set();
  const rows = await db()`
    SELECT hrdc_quote_id::float8 AS id FROM deal
    WHERE hrdc_quote_id IN ${db()(ids)} AND id <> ${dealId}
      AND deleted_at IS NULL`;
  return new Set(rows.map((r) => r.id as number));
}

const several = (company: string): QuotationFailure => ({
  kind: "invalid",
  message: `Bukku has more than one customer called ${company}. Merge them there first, or upload the PDF by hand.`,
});

export async function quotationDraft(
  dealId: string,
  viewer: Viewer,
  bukku: Bukku | null,
): Promise<({ kind: "ok" } & QuotationDraft) | QuotationFailure> {
  if (!canConfirmHrdcMoney(viewer)) return { kind: "forbidden" };
  const deal = await loadDeal(dealId);
  if (!deal) return { kind: "not_found" };
  if (!bukku) return { kind: "not_configured" };
  const missing = missingFor(deal);
  const total = sen(deal.amount_myr ?? 0);
  const draft = {
    kind: "ok" as const,
    company: deal.company ?? "",
    address: deal.address && addressLines(deal.address),
    known: false,
    noRegNo: false,
    title: HRDC_TITLES[deal.hrdc_programme_code] ?? "",
    headcount: deal.headcount ?? 0,
    unitPrice: myr(total / (deal.headcount || 1)),
    total: myr(total),
    missing,
    existing: [],
  };
  if (!deal.company) return draft;
  try {
    const contacts = await findContacts(bukku, deal.company);
    if (contacts.length > 1) return several(deal.company);
    if (!contacts.length) return { ...draft, noRegNo: !deal.reg_no };
    return {
      ...draft,
      known: true,
      company: contacts[0].legal_name,
      address: contacts[0].billing_party
        ? addressLines(contacts[0].billing_party)
        : draft.address,
      existing: (await freeQuotes(bukku, contacts[0], dealId)).map((q) => ({
        id: q.id,
        number: q.number,
        date: q.date,
        amount: myr(sen(q.amount)),
      })),
    };
  } catch (e) {
    return failed(e);
  }
}

// Makes the quotation, or with `quoteId` takes one Bukku already has (made by
// hand, or by a try that got no answer; the deal's own again fetches its PDF).
export async function saveBukkuQuotation(
  dealId: string,
  quoteId: number | null,
  ifMatch: number,
  viewer: Viewer,
  bukku: Bukku | null,
  store: typeof putPdf = putPdf,
): Promise<QuotationResult> {
  if (!canConfirmHrdcMoney(viewer)) return { kind: "forbidden" };
  const deal = await loadDeal(dealId);
  if (!deal) return { kind: "not_found" };
  if (!bukku) return { kind: "not_configured" };
  const invalid = (message: string): QuotationFailure => ({
    kind: "invalid",
    message,
  });
  if (!deal.company) return invalid("Add the company in step 1.");
  if (!quoteId) {
    if (deal.quote_id)
      return invalid(
        `This deal already has quotation ${deal.hrdc_quote_number}. Change it in Bukku, then get its PDF again.`,
      );
    const [missing] = missingFor(deal);
    if (missing) return invalid(missing);
  }
  // Takes the version first: a second press finds it changed and stops,
  // because Bukku itself would make a second quotation.
  const [mine] = await db()`
    UPDATE deal SET updated_at = now()
    WHERE id = ${dealId} AND version = ${ifMatch} RETURNING id`;
  if (!mine) return { kind: "stale" };

  let quote: BukkuQuote;
  try {
    const contacts = await findContacts(bukku, deal.company);
    if (contacts.length > 1) return several(deal.company);
    if (quoteId) {
      const found = await getQuote(bukku, quoteId).catch((e) => {
        if (e instanceof BukkuError && e.status === 404) return null;
        throw e;
      });
      if (!found || found.status === "void") {
        // Off the deal, so it can't be emailed and a new one can be made.
        if (deal.quote_id === quoteId)
          await saveOnDeal(dealId, viewer, NO_QUOTATION);
        return invalid(
          "That quotation is no longer in use in Bukku. Create a new one.",
        );
      }
      if (
        found.contact_id !== contacts[0]?.id ||
        (await takenBy(dealId, [quoteId])).has(quoteId)
      )
        return invalid(
          "That quotation belongs to another company or another deal.",
        );
      quote = found;
    } else {
      const title = HRDC_TITLES[deal.hrdc_programme_code];
      const name = BUKKU_PRODUCTS[deal.hrdc_programme_code];
      const product = await findProduct(bukku, name);
      if (!product?.sale_account_id || !product.sale_tax_code_id)
        return invalid(
          `Bukku has no product called ${name} with an account and a tax code. Check it there, or upload the PDF by hand.`,
        );
      // Made by an earlier try that got no answer, most likely.
      const same =
        contacts[0] &&
        (await freeQuotes(bukku, contacts[0], dealId)).find(
          (q) =>
            q.date === deal.today && sen(q.amount) === sen(deal.amount_myr),
        );
      if (same)
        return invalid(
          `Bukku already has ${same.number} for this company, with the same total and today's date. Close this, open it again and pick it. If that one is for something else, make this one in Bukku and pick it here.`,
        );
      const contact =
        contacts[0] ??
        (await addContact(bukku, {
          // Unique, and the same on a retry. Bukku allows 15 characters.
          code: `CRM-${deal.company_id.slice(0, 8).toUpperCase()}`,
          name: deal.company,
          regNo: deal.reg_no,
          email: deal.email,
          phone: deal.phone_e164,
        }));
      quote = await addQuote(bukku, {
        contactId: contact.id,
        billingParty:
          // Bukku prints the customer's name above this.
          addressLines(contact.billing_party || deal.address || ""),
        date: deal.today,
        title,
        product,
        quantity: deal.headcount,
        unitPrice: sen(deal.amount_myr) / deal.headcount / 100,
      });
    }
  } catch (e) {
    return failed(e);
  }

  // Saved before the PDF is fetched: the quotation exists either way.
  await saveOnDeal(dealId, viewer, {
    hrdc_quote_id: quote.id,
    hrdc_quote_number: quote.number,
    hrdc_quote_link: quote.short_link,
    // An older PDF must not go out if the new one can't be fetched.
    hrdc_document_key: null,
  });
  const pdf = await quotePdf(bukku, quote);
  let stored = false;
  if (pdf) {
    const key = proofKeyFor(quotationPrefix(dealId));
    try {
      await store(key, pdf);
      await saveOnDeal(dealId, viewer, { hrdc_document_key: key });
      stored = true;
    } catch (e) {
      console.error("bukku: the PDF wasn't stored", e);
    }
  }
  return {
    kind: "ok",
    number: quote.number,
    pdf: stored,
    total: myr(sen(quote.amount)),
    differs: sen(quote.amount) !== sen(deal.amount_myr ?? 0),
  };
}

async function saveOnDeal(
  dealId: string,
  viewer: Viewer,
  set: Record<string, string | number | null>,
): Promise<void> {
  await withTransaction(async () => {
    const sql = db();
    const columns = Object.keys(set);
    const [before] = await sql`
      SELECT ${sql(columns)} FROM deal WHERE id = ${dealId} FOR UPDATE`;
    await sql`UPDATE deal SET ${sql(set, columns)} WHERE id = ${dealId}`;
    await writeAudit({
      userId: viewer.id,
      action: "update",
      entity: "deal",
      entityId: dealId,
      before,
      after: set,
    });
  });
}
