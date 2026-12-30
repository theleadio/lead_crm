import { isValidPhoneNumber } from "libphonenumber-js/max";
import { verifyProof } from "../uploads/verify.ts";

// Bukku, the accounting system (developers.bukku.my). Only what a
// quotation needs: find or add the company, make the quotation, get its PDF.

export type Bukku = {
  api: string;
  subdomain: string;
  token: string;
  // The bank details printed under every quotation.
  remarks: string;
  fetchImpl: typeof fetch;
};

export function bukkuFromEnv(
  env: Record<string, string | undefined> = process.env,
): Bukku | null {
  const subdomain = env.BUKKU_SUBDOMAIN?.trim();
  const token = env.BUKKU_ACCESS_TOKEN?.trim();
  // One line in the settings page: "\n" stands for a new line. The email, the
  // company's page and Bukku all get it as plain text, so "**bold**" marks
  // typed there would reach customers as asterisks.
  const remarks = env.BUKKU_QUOTATION_REMARKS?.replace(/\\n/g, "\n")
    .replace(/\*+|__/g, "")
    .trim();
  if (!subdomain || !token || !remarks) return null;
  return {
    api: env.BUKKU_API_URL?.trim() || "https://api.bukku.my",
    subdomain,
    token,
    remarks,
    fetchImpl: fetch,
  };
}

// `refused`: Bukku said no, so nothing was made. Otherwise nobody knows.
export class BukkuError extends Error {
  readonly refused: boolean;
  readonly status: number | null;
  // The fields it named.
  readonly fields: string[];
  constructor(
    message: string,
    refused: boolean,
    status: number | null = null,
    fields: string[] = [],
  ) {
    super(message);
    this.status = status;
    this.fields = fields;
    this.name = "BukkuError";
    this.refused = refused;
  }
}

async function call<T>(b: Bukku, path: string, body?: object): Promise<T> {
  const what = `bukku: ${body ? "POST" : "GET"} ${path.split("?")[0]}`;
  let res: Response;
  try {
    res = await b.fetchImpl(b.api + path, {
      method: body ? "POST" : "GET",
      headers: {
        Authorization: `Bearer ${b.token}`,
        "Company-Subdomain": b.subdomain,
        Accept: "application/json",
        ...(body && { "Content-Type": "application/json" }),
      },
      body: body && JSON.stringify(body),
      signal: AbortSignal.timeout(10_000),
    });
  } catch (e) {
    throw new BukkuError(
      `${what}: no answer (${e instanceof Error ? e.name : "error"})`,
      false,
    );
  }
  const json = await res.json().catch(() => null);
  if (!res.ok) {
    // Field names only: the answer can repeat the company's details.
    const fields = Object.keys(json?.errors ?? {});
    throw new BukkuError(
      `${what}: ${res.status} ${fields.join(", ")}`.trim(),
      res.status < 500,
      res.status,
      fields,
    );
  }
  if (!json) throw new BukkuError(`${what}: not JSON`, false);
  return json as T;
}

export type BukkuContact = {
  id: number;
  legal_name: string;
  billing_party: string | null;
  is_archived: boolean;
};
export type BukkuQuote = {
  id: number;
  number: string;
  date: string;
  amount: number;
  status: string;
  contact_id: number;
  short_link: string | null;
};
type BukkuProduct = {
  id: number;
  name: string;
  is_archived: boolean;
  sale_account_id: number | null;
  sale_tax_code_id: number | null;
  units: { id: number; is_base: boolean; is_sale_default: boolean }[];
};

// "Abc Sdn. Bhd." and "ABC SDN BHD" are one company; "Abc Berhad" is another.
const words = (name: string) =>
  name
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
const company = (name: string) =>
  words(name)
    .replace(/\bsendirian\b/g, "sdn")
    .replace(/\bberhad\b/g, "bhd");

export async function findContacts(
  b: Bukku,
  name: string,
): Promise<BukkuContact[]> {
  // The longest word: Bukku may write the rest another way.
  const [longest] = company(name)
    .split(" ")
    .sort((x, y) => y.length - x.length);
  const search = encodeURIComponent(longest);
  const found: BukkuContact[] = [];
  for (let page = 1, more = true; more; page++) {
    const { contacts, paging } = await call<{
      contacts: BukkuContact[];
      paging: { total: number };
    }>(b, `/contacts?search=${search}&page_size=100&page=${page}`);
    found.push(...contacts);
    more = contacts.length > 0 && page * 100 < paging.total;
  }
  return found.filter(
    (c) => !c.is_archived && company(c.legal_name) === company(name),
  );
}

export async function addContact(
  b: Bukku,
  c: {
    code: string;
    name: string;
    // Its rules ask for it; on 23 Dec 2026 it didn't complain without.
    regNo: string | null;
    email: string | null;
    phone: string | null;
  },
): Promise<BukkuContact> {
  const { contact } = await call<{ contact: BukkuContact }>(b, "/contacts", {
    entity_type: "MALAYSIAN_COMPANY",
    legal_name: c.name,
    ...(c.regNo && { reg_no_type: "BRN", reg_no: c.regNo }),
    contact_code: c.code,
    types: ["customer"],
    ...(c.email && { emails: [c.email] }),
    // Bukku refuses the customer over a mistyped number, so leave it out.
    ...(c.phone &&
      isValidPhoneNumber(c.phone) && { phones: [c.phone.replace("+", "")] }),
  });
  return contact;
}

export async function findProduct(
  b: Bukku,
  name: string,
): Promise<BukkuProduct | null> {
  const { products } = await call<{
    products: { id: number; name: string; is_archived: boolean }[];
  }>(b, `/products?search=${encodeURIComponent(name)}&page_size=100`);
  const found = products.find(
    (p) => !p.is_archived && words(p.name) === words(name),
  );
  if (!found) return null;
  return (await call<{ product: BukkuProduct }>(b, `/products/${found.id}`))
    .product;
}

// Staff pick the product when a course has no known one.
export async function listProducts(
  b: Bukku,
): Promise<{ id: number; name: string }[]> {
  const { products } = await call<{
    products: { id: number; name: string; is_archived: boolean }[];
  }>(b, "/products?page_size=100");
  return products
    .filter((p) => !p.is_archived)
    .map((p) => ({ id: p.id, name: p.name }));
}

export async function quotesOf(
  b: Bukku,
  contact: BukkuContact,
): Promise<BukkuQuote[]> {
  const search = encodeURIComponent(contact.legal_name);
  const { transactions } = await call<{ transactions: BukkuQuote[] }>(
    b,
    `/sales/quotes?search=${search}&page_size=20&sort_by=date&sort_dir=desc`,
  );
  return transactions.filter(
    (q) => q.contact_id === contact.id && q.status !== "void",
  );
}

export async function getQuote(b: Bukku, id: number): Promise<BukkuQuote> {
  return (await call<{ transaction: BukkuQuote }>(b, `/sales/quotes/${id}`))
    .transaction;
}

export async function addQuote(
  b: Bukku,
  q: {
    contactId: number;
    billingParty: string;
    date: string;
    title: string;
    product: BukkuProduct;
    quantity: number;
    // SST included.
    unitPrice: number;
  },
): Promise<BukkuQuote> {
  const { product } = q;
  const unit =
    product.units.find((u) => u.is_sale_default) ??
    product.units.find((u) => u.is_base);
  const { transaction } = await call<{ transaction: BukkuQuote }>(
    b,
    "/sales/quotes",
    {
      contact_id: q.contactId,
      billing_party: q.billingParty,
      date: q.date,
      currency_code: "MYR",
      exchange_rate: 1,
      // The fee includes SST. Adding tax to a rounded price is some sen out.
      tax_mode: "inclusive",
      description: q.title,
      remarks: b.remarks,
      form_items: [
        {
          account_id: product.sale_account_id,
          description: q.title,
          product_id: product.id,
          product_unit_id: unit?.id,
          unit_price: q.unitPrice,
          quantity: q.quantity,
          tax_code_id: product.sale_tax_code_id,
        },
      ],
      // No `email`: Bukku sends nothing, our grant email carries it.
      status: "ready",
    },
  );
  return transaction;
}

// The PDF behind the customer's link. Bukku's API has no address for it, so
// it is found the way that page finds it. shortcut: undocumented, so callers
// must work without it; use the API once Bukku offers the PDF there.
export async function quotePdf(
  b: Bukku,
  quote: BukkuQuote,
): Promise<Uint8Array | null> {
  try {
    const link = new URL(quote.short_link ?? "");
    const ours =
      link.origin === new URL(b.api).origin ||
      (link.protocol === "https:" && /\.bukku\.(my|dev)$/.test(link.hostname));
    if (!ours) return null;
    const get = (url: string | URL) =>
      b.fetchImpl(url, { signal: AbortSignal.timeout(10_000) });
    const page = await get(link);
    const hash = (await page.text()).match(
      /\\*"hash\\*":\s*\\*"([0-9a-f]{10,64})\\*"/,
    )?.[1];
    if (!page.ok || !hash) {
      console.warn(`bukku pdf: link page gave ${page.status}, no hash`);
      return null;
    }
    const file = encodeURIComponent(`Quotation - ${quote.number}.pdf`);
    const pdf = await get(
      `${b.api}/public/transactions/${hash}/pdf/${file}?subdomain=${encodeURIComponent(b.subdomain)}`,
    );
    if (!pdf.ok) {
      console.warn(`bukku pdf: file gave ${pdf.status}`);
      return null;
    }
    const bytes = new Uint8Array(await pdf.arrayBuffer());
    const checked = verifyProof(bytes);
    return checked.ok && checked.contentType === "application/pdf"
      ? bytes
      : null;
  } catch {
    return null;
  }
}
