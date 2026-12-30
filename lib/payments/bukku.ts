// Records each paid CRM payment in Bukku as ONE cash invoice (invoice and
// payment together), for the one company whose token is set. Replaces
// SalesProcess's "GHLto bukku" step, which stops on 31 Dec 2026.
//
// API facts are from the vendor docs (copy: /mnt/project-files/bukku-api/):
//  - headers Authorization: Bearer <token>, Company-Subdomain, Accept and
//    Content-Type application/json; staging https://api.staging.bukku.dev,
//    production https://api.bukku.my; 600 requests a minute.
//  - POST /contacts needs entity_type, legal_name, contact_code (<= 15 chars,
//    A-Z 0-9 _ -), types; an individual also needs reg_no with reg_no_type.
//  - POST /sales/invoices with payment_mode "cash" and deposit_items; no
//    defaults are applied, so every id is sent from settings (finance picks
//    them: income account, SST tax code, payment method, deposit account).
//  - No idempotency key exists: payment_bukku is claimed first, number2 holds
//    the CRM payment id, and after an unknown outcome the invoice list is
//    searched for that id before anything is sent again.
//
// Runs from the website after a card or FPX payment (the Stripe webhook), with
// the Bukku connection the website already has; the `bukku` job in
// sales-jobs.yml is a second way, off while GitHub has no Bukku secrets.
//
// OFF unless BUKKU_ACCESS_TOKEN (or BUKKU_TOKEN), BUKKU_SUBDOMAIN, BUKKU_SINCE and the 4 ids are set.
// The production address is refused unless BUKKU_PRODUCTION_OK=yes. Nothing
// here prints a token, a name or an IC number.
//
// A company that paid on the checkout page (enrolment_billing) is billed as a
// MALAYSIAN_COMPANY contact (registration number + TIN), one per TIN. With
// BUKKU_CLASSIFICATION_CODE set (finance picks it) its invoice is submitted to
// MyInvois straight away (myinvois_action VALIDATE); without it, it is recorded
// like any other. The API notes do not say whether Bukku needs more than this to
// accept a VALIDATE: try one on staging first.
//
// A payment is held (not sent, not guessed) when the payer has no IC number
// the docs' NRIC rule accepts: staff fix the person and it is picked up again.
import { db } from "../sql.ts";

export type BukkuEnv = Record<string, string | undefined>;

export type BukkuConfig = {
  base: string;
  token: string;
  subdomain: string;
  since: Date;
  methods: string[];
  incomeAccountId: number;
  taxCodeId: number;
  paymentMethodId: number;
  depositAccountId: number;
  myinvoisAction: "NORMAL" | "VALIDATE" | "EXTERNAL" | null;
  classificationCode: string | null;
};

export const PRODUCTION_BASE = "https://api.bukku.my";

const int = (v: string | undefined): number | null => {
  const n = Number(v);
  return v && Number.isInteger(n) && n > 0 ? n : null;
};

export function bukkuConfig(env: BukkuEnv): BukkuConfig | null {
  // The HRDC quotation code (lib/bukku/client.ts) already uses BUKKU_ACCESS_TOKEN
  // and BUKKU_SUBDOMAIN: one token for both. BUKKU_TOKEN still works.
  const token = (env.BUKKU_ACCESS_TOKEN || env.BUKKU_TOKEN)?.trim();
  const subdomain = env.BUKKU_SUBDOMAIN?.trim();
  const since = env.BUKKU_SINCE ? new Date(env.BUKKU_SINCE) : null;
  const base = (
    env.BUKKU_API_BASE?.trim() ||
    env.BUKKU_API_URL?.trim() || // the website's name for it
    "https://api.staging.bukku.dev"
  ).replace(/\/+$/, "");
  const income = int(env.BUKKU_INCOME_ACCOUNT_ID);
  const tax = int(env.BUKKU_TAX_CODE_ID);
  const pm = int(env.BUKKU_PAYMENT_METHOD_ID);
  const dep = int(env.BUKKU_DEPOSIT_ACCOUNT_ID);
  if (!token || !subdomain || !since || Number.isNaN(since.getTime()))
    return null;
  if (!income || !tax || !pm || !dep) return null;
  // The real company's books only with an explicit yes.
  if (base === PRODUCTION_BASE && env.BUKKU_PRODUCTION_OK !== "yes")
    return null;
  const act = env.BUKKU_MYINVOIS_ACTION?.trim();
  return {
    base,
    token,
    subdomain,
    since,
    methods: (env.BUKKU_METHODS ?? "stripe_card,stripe_fpx")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean),
    incomeAccountId: income,
    taxCodeId: tax,
    paymentMethodId: pm,
    depositAccountId: dep,
    myinvoisAction:
      act === "NORMAL" || act === "VALIDATE" || act === "EXTERNAL" ? act : null,
    classificationCode: /^\d{3}$/.test(
      env.BUKKU_CLASSIFICATION_CODE?.trim() ?? "",
    )
      ? env.BUKKU_CLASSIFICATION_CODE!.trim()
      : null,
  };
}

export type HttpFetch = (
  url: string,
  init: { method: string; headers: Record<string, string>; body?: string },
) => Promise<{ status: number; json: () => Promise<unknown> }>;

class Unknown extends Error {} // the request may or may not have been applied

async function call(
  cfg: BukkuConfig,
  f: HttpFetch,
  method: "GET" | "POST",
  path: string,
  body?: unknown,
): Promise<{ status: number; data: Record<string, unknown> }> {
  let res;
  try {
    res = await f(cfg.base + path, {
      method,
      headers: {
        Authorization: `Bearer ${cfg.token}`,
        "Company-Subdomain": cfg.subdomain,
        Accept: "application/json",
        "Content-Type": "application/json",
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new Unknown("no answer");
  }
  let data: Record<string, unknown> = {};
  try {
    data = (await res.json()) as Record<string, unknown>;
  } catch {
    data = {};
  }
  return { status: res.status, data };
}

// "CRM-" + 11 hex digits of the person id, upper case: 15 characters, A-Z 0-9 -.
export const contactCodeOf = (personId: string): string =>
  "CRM-" + personId.replace(/-/g, "").slice(0, 11).toUpperCase();

// Malaysian NRIC: 12 digits, with or without dashes. Anything else (a
// passport, a typo) is held, not guessed.
export function nricOf(ic: string | null): string | null {
  const t = (ic ?? "").trim();
  return /^\d{6}-?\d{2}-?\d{4}$/.test(t) ? t.replace(/-/g, "") : null;
}

type Company = {
  name: string;
  registrationNo: string;
  tin: string;
  sstNo: string | null;
  street: string;
  postcode: string;
  city: string;
  state: string;
  email: string;
};

type Pending = {
  id: string;
  amountMyr: string;
  paidOn: string; // YYYY-MM-DD, Kuala Lumpur
  personId: string | null;
  fullName: string | null;
  email: string | null;
  phone: string | null;
  ic: string | null;
  courseName: string | null;
  classStart: string | null;
  company: Company | null; // set when a company paid on the checkout page
  // A company order (staff quotation) still without its TIN: held, so it is
  // never invoiced to the attendee as a person.
  companyWithoutTin: boolean;
  priorStatus: string | null; // an existing payment_bukku row
  priorAttempts: number;
};

const BASE_WHERE = (cfg: BukkuConfig) => db()`
  p.status = 'succeeded' AND p.match_status = 'matched'
  AND p.created_at >= ${cfg.since}
  AND p.method = ANY(${cfg.methods})
  AND COALESCE(p.notes, '') NOT LIKE 'SalesProcess charge%'
  AND COALESCE(c.code, '') NOT ILIKE 'test-%'`;

export async function pendingPayments(
  cfg: BukkuConfig,
  limit = 20,
  onlyPaymentId: string | null = null,
): Promise<Pending[]> {
  const sql = db();
  const rows = await sql`
    SELECT p.id, p.amount_myr::text AS amount,
           to_char(COALESCE(p.paid_at, p.created_at) AT TIME ZONE 'Asia/Kuala_Lumpur', 'YYYY-MM-DD') AS paid_on,
           per.id AS person_id, per.full_name, per.email, per.phone_e164, per.ic_number,
           co.name_en AS course_name, c.start_date::text AS class_start,
           eb.company_name, eb.registration_no, eb.tin, eb.sst_no, eb.street,
           eb.postcode, eb.city, eb.state, eb.billing_email,
           b.status AS prior_status, COALESCE(b.attempts, 0) AS prior_attempts
    FROM payment p
    LEFT JOIN enrolment e ON e.id = p.enrolment_id
    LEFT JOIN person per ON per.id = e.person_id
    LEFT JOIN class c ON c.id = e.class_id
    LEFT JOIN course co ON co.id = c.course_id
    LEFT JOIN payment_bukku b ON b.payment_id = p.id
    LEFT JOIN enrolment_billing eb ON eb.enrolment_id = p.enrolment_id
    WHERE ${BASE_WHERE(cfg)}
      AND (${onlyPaymentId}::uuid IS NULL OR p.id = ${onlyPaymentId}::uuid)
      AND (b.payment_id IS NULL
           OR (b.status = 'held'
               AND (COALESCE(b.held_reason, '') NOT LIKE 'contact_%' OR b.attempts < 3))
           OR (b.status = 'failed' AND b.attempts < 3)
           OR (b.status = 'sending' AND b.updated_at < now() - interval '10 minutes'))
    -- Never-tried payments first: held ones are retried every run and would
    -- otherwise fill the whole batch.
    ORDER BY b.updated_at NULLS FIRST, p.created_at
    LIMIT ${limit}`;
  return rows.map((r) => ({
    id: r.id as string,
    amountMyr: r.amount as string,
    paidOn: r.paid_on as string,
    personId: (r.person_id as string | null) ?? null,
    fullName: (r.full_name as string | null) ?? null,
    email: (r.email as string | null) ?? null,
    phone: (r.phone_e164 as string | null) ?? null,
    ic: (r.ic_number as string | null) ?? null,
    courseName: (r.course_name as string | null) ?? null,
    classStart: (r.class_start as string | null) ?? null,
    companyWithoutTin: Boolean(r.company_name) && !r.tin,
    company: r.tin
      ? {
          name: r.company_name as string,
          registrationNo: r.registration_no as string,
          tin: r.tin as string,
          sstNo: (r.sst_no as string | null) ?? null,
          street: r.street as string,
          postcode: r.postcode as string,
          city: r.city as string,
          state: r.state as string,
          email: r.billing_email as string,
        }
      : null,
    priorStatus: (r.prior_status as string | null) ?? null,
    priorAttempts: Number(r.prior_attempts),
  }));
}

export type BukkuResult = {
  enabled: boolean;
  sent: number;
  failed: number;
  held: number;
  unknown: number;
};

type Invoice = { id: number; number: string | null; link: string | null };

// The number and the customer's link of an invoice, when Bukku sends them.
// Only an https link is kept: it is shown to staff as a link to open.
function invoiceOf(o: unknown): Invoice | null {
  const t = (o ?? {}) as {
    id?: unknown;
    number?: unknown;
    short_link?: unknown;
  };
  if (!Number.isInteger(t.id)) return null;
  return {
    id: t.id as number,
    number: typeof t.number === "string" ? t.number : null,
    link:
      typeof t.short_link === "string" && t.short_link.startsWith("https://")
        ? t.short_link
        : null,
  };
}

const idOf = (
  data: Record<string, unknown>,
  key: "contact" | "transaction",
): number | null => {
  const o = data[key] as { id?: unknown } | undefined;
  return o && Number.isInteger(o.id) ? (o.id as number) : null;
};

async function setStatus(
  id: string,
  status: "sent" | "failed" | "held" | "sending",
  extra: {
    invoice?: Invoice | null;
    reason?: string | null;
    http?: number | null;
  } = {},
) {
  await db()`
    UPDATE payment_bukku
    SET status = ${status}, bukku_invoice_id = COALESCE(${extra.invoice?.id ?? null}, bukku_invoice_id),
        bukku_number = COALESCE(${extra.invoice?.number ?? null}, bukku_number),
        bukku_link = COALESCE(${extra.invoice?.link ?? null}, bukku_link),
        held_reason = ${extra.reason ?? null}, http_status = ${extra.http ?? null}, updated_at = now()
    WHERE payment_id = ${id}`;
}

async function contactFor(
  cfg: BukkuConfig,
  f: HttpFetch,
  p: Pending,
): Promise<
  { id: number } | { held: string } | { failed: number | null } | "unknown"
> {
  const sql = db();
  const [have] = await sql`
    SELECT bukku_contact_id FROM bukku_contact WHERE person_id = ${p.personId}`;
  if (have) return { id: have.bukku_contact_id as number };
  const nric = nricOf(p.ic);
  if (!nric) return { held: p.ic?.trim() ? "ic_not_nric" : "no_ic" };
  if (!p.fullName?.trim()) return { held: "no_name" };
  const code = contactCodeOf(p.personId as string);
  try {
    const r = await call(cfg, f, "POST", "/contacts", {
      entity_type: "MALAYSIAN_INDIVIDUAL",
      legal_name: p.fullName.trim().slice(0, 100),
      contact_code: code,
      types: ["customer"],
      reg_no_type: "NRIC",
      reg_no: nric,
      ...(p.email ? { emails: [p.email] } : {}),
      ...(p.phone ? { phones: [p.phone.replace(/\D/g, "")] } : {}),
    });
    const id = idOf(r.data, "contact");
    if (r.status >= 200 && r.status < 300 && id) {
      await sql`
        INSERT INTO bukku_contact (person_id, bukku_contact_id, contact_code)
        VALUES (${p.personId}, ${id}, ${code}) ON CONFLICT (person_id) DO NOTHING`;
      return { id };
    }
    // Refused (for example a code that already exists): a person looks.
    return { held: `contact_refused_${r.status}` };
  } catch (e) {
    if (e instanceof Unknown) return "unknown";
    throw e;
  }
}

async function companyContactFor(
  cfg: BukkuConfig,
  f: HttpFetch,
  c: Company,
): Promise<{ id: number } | { held: string } | "unknown"> {
  const sql = db();
  const [have] = await sql`
    SELECT bukku_contact_id FROM bukku_company_contact WHERE tin = ${c.tin}`;
  if (have) return { id: have.bukku_contact_id as number };
  const code = `T${c.tin}`.slice(0, 15);
  try {
    const r = await call(cfg, f, "POST", "/contacts", {
      entity_type: "MALAYSIAN_COMPANY",
      legal_name: c.name.slice(0, 100),
      contact_code: code,
      types: ["customer"],
      reg_no_type: "BRN",
      reg_no: c.registrationNo.slice(0, 30),
      tax_id_no: c.tin,
      ...(c.sstNo ? { sst_reg_no: c.sstNo } : {}),
      emails: [c.email],
      addresses: [
        {
          name: "Billing",
          street: c.street,
          city: c.city,
          state: c.state,
          postcode: c.postcode,
          country_code: "MY",
          is_default_billing: true,
        },
      ],
    });
    const id = idOf(r.data, "contact");
    if (r.status >= 200 && r.status < 300 && id) {
      await sql`
        INSERT INTO bukku_company_contact (tin, bukku_contact_id, contact_code)
        VALUES (${c.tin}, ${id}, ${code}) ON CONFLICT (tin) DO NOTHING`;
      return { id };
    }
    return { held: `contact_refused_${r.status}` };
  } catch (e) {
    if (e instanceof Unknown) return "unknown";
    throw e;
  }
}

// Has an invoice for this payment already been made? (after an unknown outcome)
async function existingInvoice(
  cfg: BukkuConfig,
  f: HttpFetch,
  paymentId: string,
): Promise<Invoice | null> {
  const r = await call(
    cfg,
    f,
    "GET",
    `/sales/invoices?search=${encodeURIComponent(paymentId)}&payment_mode=cash`,
  );
  if (r.status !== 200) throw new Unknown("search failed");
  const list = (r.data.transactions ?? []) as { number2?: string }[];
  return invoiceOf(list.find((t) => t.number2 === paymentId));
}

export async function runBukku(
  env: BukkuEnv,
  f: HttpFetch = (u, i) =>
    fetch(u, { ...i, signal: AbortSignal.timeout(8_000) }),
  // A web request takes a few at a time, so it ends in time.
  { limit = 20 }: { limit?: number } = {},
): Promise<BukkuResult> {
  const cfg = bukkuConfig(env);
  const out: BukkuResult = {
    enabled: cfg !== null,
    sent: 0,
    failed: 0,
    held: 0,
    unknown: 0,
  };
  if (!cfg) return out;
  const sql = db();
  // BUKKU_ONLY_PAYMENT_ID: send exactly this one payment and nothing else
  // (for the first real send, checked by finance).
  const only = env.BUKKU_ONLY_PAYMENT_ID?.trim() || null;
  if (only && !/^[0-9a-f-]{36}$/i.test(only)) return out;
  for (const p of await pendingPayments(cfg, limit, only)) {
    // Take the payment's turn first: one statement decides.
    let taken: readonly unknown[];
    if (p.priorStatus === null) {
      taken = await sql`
        INSERT INTO payment_bukku (payment_id, status) VALUES (${p.id}, 'sending')
        ON CONFLICT (payment_id) DO NOTHING RETURNING payment_id`;
    } else {
      taken = await sql`
        UPDATE payment_bukku SET status = 'sending', attempts = attempts + 1, updated_at = now()
        WHERE payment_id = ${p.id} AND status = ${p.priorStatus}
          -- two runs at once must not both take over a stale 'sending' row
          AND (status <> 'sending' OR updated_at < now() - interval '10 minutes')
        RETURNING payment_id`;
    }
    if (taken.length !== 1) continue;
    try {
      if (!p.personId) {
        await setStatus(p.id, "held", { reason: "no_person" });
        out.held++;
        continue;
      }
      // After a crash or an unknown answer, look first: is it already there?
      if (p.priorStatus === "sending" || p.priorAttempts > 0) {
        const found = await existingInvoice(cfg, f, p.id);
        if (found) {
          await setStatus(p.id, "sent", { invoice: found });
          out.sent++;
          continue;
        }
      }
      if (p.companyWithoutTin) {
        await setStatus(p.id, "held", { reason: "no_company_tin" });
        out.held++;
        continue;
      }
      const c = p.company
        ? await companyContactFor(cfg, f, p.company)
        : await contactFor(cfg, f, p);
      if (c === "unknown") {
        await setStatus(p.id, "held", { reason: "contact_unknown_outcome" });
        out.held++;
        continue;
      }
      if ("held" in c) {
        await setStatus(p.id, "held", { reason: c.held });
        out.held++;
        continue;
      }
      if ("failed" in c) {
        await setStatus(p.id, "failed", { http: c.failed });
        out.failed++;
        continue;
      }
      const amount = Number(p.amountMyr);
      // A company's e-invoice goes to MyInvois at once, when finance has
      // chosen the classification code it needs.
      const action =
        p.company && cfg.classificationCode ? "VALIDATE" : cfg.myinvoisAction;
      const r = await call(cfg, f, "POST", "/sales/invoices", {
        payment_mode: "cash",
        contact_id: c.id,
        number2: p.id,
        date: p.paidOn,
        currency_code: "MYR",
        exchange_rate: 1,
        tax_mode: "inclusive",
        title: (p.courseName ?? "Course").slice(0, 255),
        description:
          `${p.courseName ?? "Course"}${p.classStart ? ` ${p.classStart}` : ""}`.slice(
            0,
            255,
          ),
        form_items: [
          {
            account_id: cfg.incomeAccountId,
            description: `${p.courseName ?? "Course"}${p.classStart ? ` ${p.classStart}` : ""}`,
            unit_price: amount,
            quantity: 1,
            tax_code_id: cfg.taxCodeId,
            ...(cfg.classificationCode
              ? { classification_code: cfg.classificationCode }
              : {}),
          },
        ],
        deposit_items: [
          {
            payment_method_id: cfg.paymentMethodId,
            account_id: cfg.depositAccountId,
            amount,
          },
        ],
        status: "ready",
        ...(action ? { myinvois_action: action } : {}),
      });
      const invoice = invoiceOf(r.data.transaction);
      if (r.status >= 200 && r.status < 300 && invoice) {
        await setStatus(p.id, "sent", { invoice, http: r.status });
        out.sent++;
      } else {
        await setStatus(p.id, "failed", { http: r.status });
        out.failed++;
      }
    } catch (e) {
      if (e instanceof Unknown) {
        // No answer: left as 'sending'; the next run searches before it sends.
        out.unknown++;
      } else {
        throw e;
      }
    }
  }
  return out;
}

// ---- The Payments screen -----------------------------------------------------

export type BukkuState = {
  status: "sent" | "held" | "failed" | "sending";
  number: string | null;
  link: string | null;
  reason: string | null;
};

// What the sender has done with these payments. null until migrations 044 and
// 057 have run, so the screen works before them; it needs no Bukku settings.
export async function bukkuStates(
  paymentIds: string[],
): Promise<Map<string, BukkuState> | null> {
  const sql = db();
  const [ready] = await sql`
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = current_schema() AND table_name = 'payment_bukku'
      AND column_name = 'bukku_link'`;
  if (!ready) return null;
  const rows = paymentIds.length
    ? await sql`
        SELECT payment_id, status, bukku_number, bukku_link, held_reason
        FROM payment_bukku
        WHERE payment_id = ANY(${[...new Set(paymentIds)]})`
    : [];
  return new Map(
    rows.map((r) => [
      r.payment_id as string,
      {
        status: r.status as BukkuState["status"],
        number: (r.bukku_number as string | null) ?? null,
        link: (r.bukku_link as string | null) ?? null,
        reason: (r.held_reason as string | null) ?? null,
      },
    ]),
  );
}
