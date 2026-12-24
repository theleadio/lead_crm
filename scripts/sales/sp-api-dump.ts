// Read-only. Reads what the SalesProcess (GoHighLevel) API holds about payments,
// orders (with line items) and invoices, and prints it ENCRYPTED with the public
// key given as the first argument (the repo and its Actions logs are public: only
// counts, field names and HTTP codes are ever printed in clear).
// Names, emails, phones and addresses are dropped before encryption; contact and
// order ids stay. Writes nothing.
// Needs SALESPROCESS_API_TOKEN and SALESPROCESS_LOCATION_ID.
import {
  constants,
  createCipheriv,
  publicEncrypt,
  randomBytes,
} from "node:crypto";

const pubArg = process.argv[2];
if (!pubArg) {
  console.error("Pass the base64 public key as the first argument");
  process.exit(2);
}
const token = process.env.SALESPROCESS_API_TOKEN;
const loc = process.env.SALESPROCESS_LOCATION_ID;
if (!token || !loc) {
  console.error(
    "SALESPROCESS_API_TOKEN and SALESPROCESS_LOCATION_ID must be set",
  );
  process.exit(2);
}
const BASE = "https://services.leadconnectorhq.com";
const headers = {
  Authorization: `Bearer ${token}`,
  Version: "2021-07-28",
  Accept: "application/json",
};
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

// Keep ids, amounts, dates, statuses and product lines; drop personal fields.
function scrub(v: unknown, product = false): unknown {
  if (Array.isArray(v)) return v.map((x) => scrub(x, product));
  if (v && typeof v === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
      // A product or line item keeps its name; a contact never does.
      const inProduct =
        product ||
        /^(items?|lineItems?|product|products|price|prices|plan)$/i.test(k);
      if (/email|phone|address|street|postal|city/i.test(k)) continue;
      if (/name|company/i.test(k) && !inProduct) continue;
      if (/^contact(Snapshot|Details)?$/i.test(k) && x && typeof x === "object")
        continue;
      out[k] = scrub(x, inProduct);
    }
    return out;
  }
  return v;
}

type Obj = Record<string, unknown>;

async function get(
  path: string,
): Promise<{ status: number; body: Obj | null }> {
  for (let i = 0; i < 4; i++) {
    const res = await fetch(`${BASE}${path}`, { headers });
    if (res.status === 429) {
      await pause(4000);
      continue;
    }
    let body: Obj | null = null;
    try {
      body = (await res.json()) as Obj;
    } catch {
      /* no body */
    }
    await pause(250);
    return { status: res.status, body };
  }
  return { status: 429, body: null };
}

async function pages(
  path: string,
  key: string[],
): Promise<{ code: number; rows: Obj[] }> {
  const rows: Obj[] = [];
  for (let offset = 0; offset < 20000; offset += 100) {
    const sep = path.includes("?") ? "&" : "?";
    const r = await get(`${path}${sep}limit=100&offset=${offset}`);
    if (r.status !== 200) return { code: rows.length ? 200 : r.status, rows };
    const page =
      key.map((k) => r.body?.[k]).find((x) => Array.isArray(x)) ?? [];
    rows.push(...page);
    if (page.length < 100) break;
  }
  return { code: 200, rows };
}

const out: Record<string, unknown> = {};
const q = `altId=${loc}&altType=location`;

const tx = await pages(`/payments/transactions?${q}`, ["data"]);
console.log(`transactions: HTTP ${tx.code}, ${tx.rows.length} rows`);
out.transactions = tx.rows.map((x) => scrub(x));
if (tx.rows[0])
  console.log("transaction fields:", Object.keys(tx.rows[0]).join(","));

const ol = await pages(`/payments/orders?${q}`, ["data", "orders"]);
console.log(`orders list: HTTP ${ol.code}, ${ol.rows.length} rows`);
out.orders = ol.rows.map((x) => scrub(x));
if (ol.rows[0]) console.log("order fields:", Object.keys(ol.rows[0]).join(","));

// One order with its line items, for each order id seen in the transactions.
const ids = new Set<string>();
for (const t of tx.rows) {
  const id = t.entityId ?? t.orderId ?? t.entitySourceId;
  if (typeof id === "string" && id) ids.add(id);
}
const detail: unknown[] = [];
let ok = 0;
let bad = 0;
const codes: Record<string, number> = {};
for (const id of ids) {
  const r = await get(`/payments/orders/${id}?${q}`);
  codes[r.status] = (codes[r.status] ?? 0) + 1;
  if (r.status === 200) {
    ok++;
    detail.push(scrub(r.body));
  } else bad++;
}
console.log(
  `order details: ${ok} read, ${bad} not read, HTTP codes ${JSON.stringify(codes)}`,
);
out.orderDetails = detail;
if (detail[0])
  console.log(
    "order detail fields:",
    Object.keys(detail[0] as object).join(","),
  );

const inv = await pages(`/invoices/?${q}&status=all`, ["invoices", "data"]);
console.log(`invoices: HTTP ${inv.code}, ${inv.rows.length} rows`);
out.invoices = inv.rows.map((x) => scrub(x));
if (inv.rows[0])
  console.log("invoice fields:", Object.keys(inv.rows[0]).join(","));

const body = Buffer.from(JSON.stringify(out), "utf8");
const aes = randomBytes(32);
const iv = randomBytes(12);
const cipher = createCipheriv("aes-256-gcm", aes, iv);
const enc = Buffer.concat([cipher.update(body), cipher.final()]);
const wrapped = publicEncrypt(
  {
    key: Buffer.from(pubArg, "base64").toString("utf8"),
    padding: constants.RSA_PKCS1_OAEP_PADDING,
    oaepHash: "sha256",
  },
  aes,
);
const blob = Buffer.concat([
  Buffer.from([wrapped.length >> 8, wrapped.length & 255]),
  wrapped,
  iv,
  cipher.getAuthTag(),
  enc,
]).toString("base64");
for (let i = 0; i * 4000 < blob.length; i++)
  console.log(`ENC ${i} ${blob.slice(i * 4000, (i + 1) * 4000)}`);
console.log("ENC END");
