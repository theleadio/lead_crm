// Fills payment records for sold sign-ups from the sign-up Google Sheet, with
// proof from the SalesProcess payment table (23 Dec 2026). Repo and Actions
// logs are PUBLIC: the sheet rows (names, emails, phones) arrive encrypted
// through the drop-box issue, the log shows counts per class only, and the
// per-seat result is printed encrypted to the public key given as argument.
//
// Input (JSON, gzipped, in pieces "BACKFILL <run> <i>/<n> <blob>" from the
// dispatching account): { rows: [{tab, month, day, name, email, phone, colour,
// amount, text, hrdc}], exclude: [lower-case name starts or emails] }.
//
// A sheet row is tied to a sign-up by person (email, else phone) and class
// date (the tab's month and day against the class start). Categories per seat:
//   ALREADY  the seat already shows a payment (own or its payer's)
//   REFRESHER the person has an earlier sold seat of the same course
//   HRDC     grant money: price only, finance enters the payment
//   LINK     proof: the buyer has one SalesProcess payment of exactly the sheet
//            amount (nothing refunded) paid up to 180 days before to 14 days
//            after the class start, not used by another seat
//   DOUBTFUL several payments could fit, or the payment was refunded
//   SHEET_CLEAR  the sheet gives an amount and a receipt/invoice/SP/Stripe
//            reference but no matching payment row: Daphne confirms
//   SHEET_PAID   the sheet only says paid (tick, green, note) or an amount
//   NOTHING  paid-looking is not claimed; nothing found
//   EXCLUDED, NO_PERSON, NO_SEAT
// APPLY=true writes: a blank price from the sheet amount (100 to 20000) and,
// for LINK, one payment row with the ORIGINAL paid date, method stripe_card
// and the note "SalesProcess charge sp:<id>" (Reports counts such a copy once).
// It writes NO event, so no email, Meta, LMS or Bukku message follows. Only
// ONLY_CLASS (a class code) when set. Never cancels, never touches bank/HRDC.
import {
  constants,
  createDecipheriv,
  generateKeyPairSync,
  privateDecrypt,
  publicEncrypt,
  createCipheriv,
  randomBytes,
} from "node:crypto";
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { normalizePhoneE164 } from "../lib/format/phone.ts";
import { writeAudit } from "../lib/audit.ts";
import { closeDb, db } from "../lib/sql.ts";

type Row = {
  tab: string;
  month: number;
  day: number;
  name: string;
  email: string;
  phone: string;
  colour: string;
  amount: number | null;
  text: string;
  hrdc: boolean;
  tick?: unknown;
  year?: number;
};
type Input = {
  rows: Row[];
  exclude: string[];
  onlyClass?: string;
  pair?: string;
  oldTabs?: string[];
};

const resultKeyArg = process.argv[2];
if (!resultKeyArg) throw new Error("Pass the base64 public key for the result");
const resultKey = Buffer.from(resultKeyArg, "base64").toString();
const apply = process.env.APPLY === "true";

function encrypt(text: string, pub: string): string {
  const aes = randomBytes(32);
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", aes, iv);
  const body = Buffer.concat([c.update(text, "utf8"), c.final()]);
  const wrapped = publicEncrypt(
    { key: pub, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: "sha256" },
    aes,
  );
  return Buffer.concat([
    Buffer.from([wrapped.length >> 8, wrapped.length & 255]),
    wrapped,
    iv,
    c.getAuthTag(),
    body,
  ]).toString("base64");
}
function decryptBlob(blobB64: string, priv: string): string {
  const b = Buffer.from(blobB64, "base64");
  const wl = (b[0] << 8) | b[1];
  const aes = privateDecrypt(
    {
      key: priv,
      padding: constants.RSA_PKCS1_OAEP_PADDING,
      oaepHash: "sha256",
    },
    b.subarray(2, 2 + wl),
  );
  const d = createDecipheriv("aes-256-gcm", aes, b.subarray(2 + wl, 14 + wl));
  d.setAuthTag(b.subarray(14 + wl, 30 + wl));
  return Buffer.concat([d.update(b.subarray(30 + wl)), d.final()]).toString(
    "utf8",
  );
}
async function gh(path: string, init?: RequestInit) {
  const r = await fetch(
    `https://api.github.com/repos/${process.env.GITHUB_REPOSITORY}${path}`,
    {
      ...init,
      headers: {
        Authorization: `Bearer ${process.env.GITHUB_TOKEN}`,
        Accept: "application/vnd.github+json",
        "Content-Type": "application/json",
      },
    },
  );
  if (!r.ok) throw new Error(`GitHub ${path} -> ${r.status}`);
  return r.json();
}
async function readInput(): Promise<Input> {
  if (process.env.INPUT_FILE)
    return JSON.parse(readFileSync(process.env.INPUT_FILE, "utf8")) as Input;
  const run = process.env.GITHUB_RUN_ID;
  const issue = process.env.DROPBOX_ISSUE;
  const actor = process.env.GITHUB_ACTOR;
  if (!run || !issue || !actor) throw new Error("Handshake env is missing");
  const { publicKey, privateKey } = generateKeyPairSync("rsa", {
    modulusLength: 3072,
    publicKeyEncoding: { type: "spki", format: "pem" },
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
  });
  await gh(`/issues/${issue}/comments`, {
    method: "POST",
    body: JSON.stringify({
      body: `JOBKEY ${run} ${Buffer.from(publicKey).toString("base64")}`,
    }),
  });
  const prefix = `BACKFILL ${run} `;
  for (let i = 0; i < 120; i++) {
    await new Promise((r) => setTimeout(r, 10_000));
    const pieces = new Map<number, string>();
    let total = 0;
    for (let page = 1; page <= 10; page++) {
      const comments = (await gh(
        `/issues/${issue}/comments?per_page=100&page=${page}`,
      )) as { user: { login: string }; body: string }[];
      for (const c of comments) {
        if (c.user.login !== actor || !c.body.startsWith(prefix)) continue;
        const [pos, blob] = c.body.slice(prefix.length).trim().split(/\s+/);
        const m = /^(\d+)\/(\d+)$/.exec(pos ?? "");
        if (!m || !blob) continue;
        pieces.set(Number(m[1]), blob);
        total = Number(m[2]);
      }
      if (comments.length < 100) break;
    }
    if (total > 0 && pieces.size === total) {
      const chunks: Buffer[] = [];
      for (let k = 1; k <= total; k++)
        chunks.push(
          Buffer.from(
            decryptBlob(pieces.get(k) as string, privateKey),
            "base64",
          ),
        );
      return JSON.parse(
        gunzipSync(Buffer.concat(chunks)).toString("utf8"),
      ) as Input;
    }
  }
  throw new Error("The sheet rows did not arrive in time");
}

const input = await readInput();
const onlyClass = input.onlyClass ?? process.env.ONLY_CLASS?.trim() ?? null;
const sql = db();

type Seat = {
  id: string;
  person_id: string;
  class_id: string;
  code: string;
  start: string; // yyyy-mm-dd
  course_id: string;
  price: string | null;
  funding: string | null;
  booker: string | null;
  paid: boolean;
  refresher: boolean;
  name: string;
  sheetPayment: string | null;
};
const seats = (await sql`
  SELECT e.id, e.person_id, e.class_id, c.code, c.start_date::text AS start,
         c.course_id, e.price_paid_myr::text AS price, e.funding_type AS funding,
         e.booker_person_id AS booker, p.full_name AS name,
         e.sheet_payment AS "sheetPayment",
         (EXISTS (SELECT 1 FROM payment x WHERE x.enrolment_id = e.id
                    AND x.status IN ('succeeded', 'partially_refunded'))
          OR (e.booker_person_id IS NOT NULL AND EXISTS (
               SELECT 1 FROM enrolment b JOIN payment x ON x.enrolment_id = b.id
                WHERE b.person_id = e.booker_person_id AND b.class_id = e.class_id
                  AND x.status IN ('succeeded', 'partially_refunded')))) AS paid,
         EXISTS (SELECT 1 FROM enrolment e2 JOIN class c2 ON c2.id = e2.class_id
                  WHERE e2.person_id = e.person_id AND c2.course_id = c.course_id
                    AND e2.id <> e.id AND e2.status IN ('confirmed','onboarded','completed')
                    AND c2.start_date < c.start_date) AS refresher
  FROM enrolment e
  JOIN class c ON c.id = e.class_id
  JOIN person p ON p.id = e.person_id
  WHERE e.status IN ('confirmed', 'onboarded', 'completed')
    AND coalesce(c.code, '') NOT LIKE 'TEST-%'`) as unknown as Seat[];

const people = (await sql`
  SELECT id, email_norm, phone_e164, whatsapp_e164, full_name FROM person
  WHERE deleted_at IS NULL AND merged_into_id IS NULL`) as unknown as {
  id: string;
  email_norm: string | null;
  phone_e164: string | null;
  whatsapp_e164: string | null;
  full_name: string;
}[];
const byEmail = new Map<string, string[]>();
const byPhone = new Map<string, string[]>();
const add = (m: Map<string, string[]>, k: string | null, id: string) => {
  if (!k) return;
  const a = m.get(k) ?? [];
  if (!a.includes(id)) a.push(id);
  m.set(k, a);
};
for (const p of people) {
  add(byEmail, p.email_norm, p.id);
  add(byPhone, p.phone_e164, p.id);
  add(byPhone, p.whatsapp_e164, p.id);
}

type Sp = {
  id: string;
  person_id: string;
  paid_at: Date;
  net: number;
  gross: string;
  refunded: number;
  product: string;
};
const sps = (await sql`
  SELECT s.id, t.person_id, s.paid_at, (s.amount_myr - s.refunded_myr)::float AS net,
         s.amount_myr::text AS gross, s.refunded_myr::float AS refunded,
         coalesce(s.product, '') AS product
  FROM salesprocess_payment s
  JOIN touchpoint t ON t.channel = 'import' AND t.external_ref = 'ghl:' || s.ghl_contact_id
  WHERE s.live_mode AND s.currency = 'MYR'
    AND s.status IN ('succeeded', 'partially_refunded')`) as unknown as Sp[];
// Payments the CRM already holds as a copy of a SalesProcess payment.
const usedNotes = new Set(
  (
    await sql`SELECT notes FROM payment WHERE notes LIKE 'SalesProcess charge sp:%'`
  ).map((r) => r.notes as string),
);
const spByPerson = new Map<string, Sp[]>();
for (const s of sps) {
  const a = spByPerson.get(s.person_id) ?? [];
  a.push(s);
  spByPerson.set(s.person_id, a);
}

// The product text of a SalesProcess payment must agree with the class: a buyer
// with two classes at one price is never guessed. null = no rule, any product.
function courseRe(code: string): RegExp | null {
  const c = code.toLowerCase();
  if (/video/.test(c)) return /视频|video/i;
  if (/youth/.test(c)) return /youth|vibe/i;
  if (/vibe/.test(c)) return /vibe/i;
  if (/full-stack|fullstack/.test(c)) return /full.?stack/i;
  if (/professional-ai-eng|ai-engineering/.test(c)) return /engineering/i;
  if (/data-science/.test(c)) return /data science/i;
  if (/agentic|automation|n8n/.test(c)) return /automation|n8n|agentic/i;
  if (/agent/.test(c)) return /agent/i;
  if (/mastery|claude/.test(c)) return /claude/i;
  return null;
}
const labelOf = (
  r: Row,
): "card" | "paid" | "hrdc_approved" | "hrdc_quoted" | null => {
  const t = r.text;
  if (r.hrdc || /hrdc/i.test(t)) {
    if (/grant\s*appro|grand\s*appro/i.test(t)) return "hrdc_approved";
    if (/quotation/i.test(t)) return "hrdc_quoted";
  }
  if (/stripe|\bsp:|fpx|card/i.test(t)) return "card";
  if (r.colour === "G" || /\bpaid\b|payment received|banked|transfer/i.test(t))
    return "paid";
  return null;
};
const labels: { seat: Seat; label: string }[] = [];

const excluded = (r: Row) =>
  input.exclude.some(
    (x) => r.name.toLowerCase().startsWith(x) || r.email.toLowerCase() === x,
  );
const REF =
  /(receipt|invoice|\bIV-?\d+|\binv\b|\bSP:|\bStripe:|ch_[A-Za-z0-9]+|pi_[A-Za-z0-9]+)/i;
const DAY = 86400000;
type Out = {
  seatId: string;
  code: string;
  cat: string;
  tab: string;
  name: string;
  amount: number | null;
  spId?: string;
  note?: string;
};
const out: Out[] = [];
const why: Record<string, number> = {};
const held: Record<string, number> = {};
const search: Record<string, number> = {};
const peopleById = new Map(
  people.map((p) => [
    p.id,
    {
      name: p.full_name.trim().toLowerCase(),
      phones: [p.phone_e164, p.whatsapp_e164].filter(Boolean) as string[],
    },
  ]),
);
const heldRm: Record<string, number> = {};
const claimedSp = new Set<string>();
const claimedSeat = new Set<string>();
const priceFill: { seat: Seat; amount: number }[] = [];
const links: { seat: Seat; sp: Sp; amount: number }[] = [];

for (const r of input.rows) {
  const base = { tab: r.tab, name: r.name, amount: r.amount };
  if (excluded(r)) {
    out.push({ ...base, seatId: "", code: "", cat: "EXCLUDED" });
    continue;
  }
  let pids: string[] = [];
  if (r.email) pids = byEmail.get(r.email.toLowerCase()) ?? [];
  if (!pids.length && r.phone) {
    const e = normalizePhoneE164(r.phone);
    if (e) pids = byPhone.get(e) ?? [];
  }
  if (!pids.length) {
    out.push({ ...base, seatId: "", code: "", cat: "NO_PERSON" });
    continue;
  }
  const cands = seats.filter((s) => {
    if (!pids.includes(s.person_id)) return false;
    const d = new Date(`${s.start}T00:00:00Z`);
    return (
      d.getUTCMonth() + 1 === r.month && Math.abs(d.getUTCDate() - r.day) <= 1
    );
  });
  if (!cands.length) {
    out.push({ ...base, seatId: "", code: "", cat: "NO_SEAT" });
    continue;
  }
  if (cands.length > 1) {
    const narrowed = cands.filter((c) => {
      const re = courseRe(c.code);
      return !re || re.test(r.tab);
    });
    if (narrowed.length >= 1) cands.splice(0, cands.length, ...narrowed);
  }
  if (cands.length > 1) {
    out.push({
      ...base,
      seatId: "",
      code: cands[0].code,
      cat: "DOUBTFUL",
      note: "several seats fit the tab date",
    });
    continue;
  }
  const s = cands[0];
  const o = { ...base, seatId: s.id, code: s.code };
  if (onlyClass && s.code !== onlyClass) {
    out.push({ ...o, cat: "OTHER_CLASS" });
    continue;
  }
  if (claimedSeat.has(s.id)) continue; // a second sheet row for the same seat
  claimedSeat.add(s.id);
  const amount =
    r.amount && r.amount >= 100 && r.amount <= 20000 ? r.amount : null;
  const blankPrice = !s.price || Number(s.price) === 0;
  if (s.refresher) {
    out.push({ ...o, cat: "REFRESHER" });
    continue;
  }
  if (amount && blankPrice) priceFill.push({ seat: s, amount });
  if (s.paid) {
    out.push({ ...o, cat: "ALREADY" });
    continue;
  }
  {
    // counts only: why a buyer's SalesProcess payment is or is not a proven match
    const sps = pids.flatMap((id) => spByPerson.get(id) ?? []);
    const w = amount ?? (s.price ? Number(s.price) : null);
    const st = new Date(`${s.start}T00:00:00Z`).getTime();
    const rx = courseRe(s.code);
    let k: string;
    if (sps.length === 0) k = "no SalesProcess payment for this person";
    else if (w == null) k = "has SP payment, but no sheet amount or price";
    else {
      const a = sps.filter((p) => Math.abs(p.net - w) < 0.01);
      if (a.length === 0) k = "has SP payment, amount differs";
      else {
        const b = a.filter((p) => !rx || rx.test(p.product));
        if (b.length === 0) k = "amount ok, product text differs";
        else {
          const c = b.filter(
            (p) =>
              p.paid_at.getTime() >= st - 180 * DAY &&
              p.paid_at.getTime() <= st + 14 * DAY,
          );
          k = c.length === 0 ? "amount+product ok, outside window" : "fits";
        }
      }
    }
    why[(r.hrdc || s.funding === "hrdc" ? "HRDC row: " : "") + k] =
      (why[(r.hrdc || s.funding === "hrdc" ? "HRDC row: " : "") + k] ?? 0) + 1;
  }
  const lab = labelOf(r);
  if (process.env.LABELS === "true" && lab && !s.sheetPayment)
    labels.push({ seat: s, label: lab });
  const want = amount ?? (s.price ? Number(s.price) : null);
  const start = new Date(`${s.start}T00:00:00Z`).getTime();
  const re = courseRe(s.code);
  const fits = (spRows: Sp[]) =>
    want == null
      ? []
      : spRows.filter(
          (p) =>
            (!re || re.test(p.product)) &&
            Math.abs(p.net - want) < 0.01 &&
            p.refunded === 0 &&
            p.paid_at.getTime() >= start - 180 * DAY &&
            p.paid_at.getTime() <= start + 14 * DAY &&
            !usedNotes.has(`SalesProcess charge sp:${p.id}`) &&
            !claimedSp.has(p.id),
        );
  const cand = fits(pids.flatMap((id) => spByPerson.get(id) ?? []));
  if (cand.length === 0 && r.tick) {
    const hr = r.hrdc || s.funding === "hrdc" ? "HRDC-marked " : "";
    // Counts only: a ticked row with no charge of its own buyer. Look at every
    // unclaimed payment of the same class and amount for the same phone or full name.
    const key = !want
      ? "ticked, no amount to search by"
      : (() => {
          const pool = sps.filter(
            (p) =>
              (!re || re.test(p.product)) &&
              Math.abs(p.net - want) < 0.01 &&
              p.refunded === 0 &&
              p.paid_at.getTime() >= start - 180 * DAY &&
              p.paid_at.getTime() <= start + 14 * DAY &&
              !usedNotes.has(`SalesProcess charge sp:${p.id}`) &&
              !claimedSp.has(p.id),
          );
          const ph = r.phone ? normalizePhoneE164(r.phone) : null;
          const nm = r.name.trim().toLowerCase();
          const owner = (p: Sp) => peopleById.get(p.person_id);
          if (ph && pool.some((p) => owner(p)?.phones.includes(ph)))
            return "ticked, found by phone";
          if (nm && pool.some((p) => owner(p)?.name === nm))
            return "ticked, found by full name";
          return "ticked, not found";
        })();
    search[hr + key] = (search[hr + key] ?? 0) + 1;
  }
  {
    // A grant (HRDC) seat stays "price only". A row the sheet shows as paid
    // (tick) or with an SP:/Stripe remark and no grant remark is self-paid.
    const hrdcRow = r.hrdc || s.funding === "hrdc";
    const ticked = !!r.tick && String(r.tick).trim() !== "";
    const spRemark = /\bSP:|stripe/i.test(r.text);
    const grant = /grant|approv|claim/i.test(r.text);
    if (hrdcRow && !((ticked || spRemark) && !grant)) {
      if (cand.length === 1) {
        const key = `held tick=${ticked ? 1 : 0} sp=${spRemark ? 1 : 0} grant=${grant ? 1 : 0}`;
        held[key] = (held[key] ?? 0) + 1;
        heldRm[key] = (heldRm[key] ?? 0) + cand[0].net;
      }
      out.push({ ...o, cat: "HRDC" });
      continue;
    }
    if (hrdcRow && cand.length === 1) {
      held["linked although marked HRDC (paid)"] =
        (held["linked although marked HRDC (paid)"] ?? 0) + 1;
    }
  }
  if (cand.length === 1) {
    claimedSp.add(cand[0].id);
    links.push({ seat: s, sp: cand[0], amount: want as number });
    out.push({ ...o, cat: "LINK", spId: cand[0].id });
  } else if (cand.length > 1) {
    out.push({ ...o, cat: "DOUBTFUL", note: "several payments fit" });
  } else if (amount && REF.test(r.text)) {
    out.push({ ...o, cat: "SHEET_CLEAR" });
  } else if (
    amount ||
    r.colour === "G" ||
    /\bpaid\b|payment received|banked/i.test(r.text)
  ) {
    out.push({ ...o, cat: "SHEET_PAID" });
  } else {
    out.push({ ...o, cat: "NOTHING" });
  }
}

console.log("WHY", JSON.stringify(why));
{
  // Read-only counts for two classes that look like the same class (env PAIR=codeA,codeB).
  const [ca, cb] = (input.pair ?? "").split(",");
  if (ca && cb) {
    const A = seats.filter((x) => x.code === ca);
    const B = seats.filter((x) => x.code === cb);
    const inB = new Set(B.map((x) => x.person_id));
    const inA = new Set(A.map((x) => x.person_id));
    const date = A[0]?.start ?? "";
    const [, mm, dd] = date.split("-").map(Number);
    const rowsOnDay = input.rows.filter(
      (r) =>
        r.month === mm && Math.abs(r.day - dd) <= 1 && /agent/i.test(r.tab),
    );
    const sheetPeople = new Set<string>();
    let rowsNoPerson = 0;
    for (const r of rowsOnDay) {
      let ids: string[] = [];
      if (r.email) ids = byEmail.get(r.email.toLowerCase()) ?? [];
      if (!ids.length && r.phone) {
        const e = normalizePhoneE164(r.phone);
        if (e) ids = byPhone.get(e) ?? [];
      }
      if (!ids.length) rowsNoPerson++;
      ids.forEach((i) => sheetPeople.add(i));
    }
    const spAgent = (pid: string) =>
      (spByPerson.get(pid) ?? []).some(
        (q) =>
          /agent/i.test(q.product) &&
          q.paid_at.getTime() >
            new Date(`${date}T00:00:00Z`).getTime() - 120 * DAY &&
          q.paid_at.getTime() <
            new Date(`${date}T00:00:00Z`).getTime() + 14 * DAY,
      );
    const otherSeat = (pid: string) =>
      seats.some(
        (x) =>
          x.person_id === pid &&
          x.code !== ca &&
          x.code !== cb &&
          /agent/i.test(x.code),
      );
    const split = (own: Seat[], other: Set<string>) => {
      const c: Record<string, number> = {};
      for (const x of own) {
        if (other.has(x.person_id)) continue;
        const k = sheetPeople.has(x.person_id)
          ? "in sheet 14 Dec tab"
          : spAgent(x.person_id)
            ? "not in sheet, has SalesProcess agent payment"
            : otherSeat(x.person_id)
              ? "not in sheet, seat in another agents class"
              : "nowhere else";
        c[k] = (c[k] ?? 0) + 1;
      }
      return c;
    };
    const sheetNoSeatB = [...sheetPeople].filter((i) => !inB.has(i)).length;
    const sheetNoSeatA = [...sheetPeople].filter((i) => !inA.has(i)).length;
    console.log(
      "PAIR",
      JSON.stringify({
        A: {
          seats: A.length,
          paid: A.filter((x) => x.paid).length,
          priced: A.filter((x) => x.price && Number(x.price) > 0).length,
        },
        B: {
          seats: B.length,
          paid: B.filter((x) => x.paid).length,
          priced: B.filter((x) => x.price && Number(x.price) > 0).length,
        },
        both: [...inA].filter((i) => inB.has(i)).length,
        onlyA: split(A, inB),
        onlyB: split(B, inA),
        sheetRows: rowsOnDay.length,
        sheetPeople: sheetPeople.size,
        sheetRowsNoPerson: rowsNoPerson,
        sheetPeopleNoSeatInB: sheetNoSeatB,
        sheetPeopleNoSeatInA: sheetNoSeatA,
      }),
    );
  }
}
if (input.oldTabs?.length) {
  // Read-only: classes the CRM does not have. Per tab, counts only.
  const SP_START = new Date("2026-02-05T00:00:00Z").getTime();
  const res: Record<string, Record<string, number>> = {};
  const used = new Set<string>();
  for (const r of input.rows) {
    if (!input.oldTabs.includes(r.tab) || excluded(r)) continue;
    const t = (res[r.tab] ??= {});
    const add = (k: string, n = 1) => (t[k] = (t[k] ?? 0) + n);
    if (r.colour === "R") {
      add("not joining");
      continue;
    }
    add("rows");
    let pids: string[] = [];
    if (r.email) pids = byEmail.get(r.email.toLowerCase()) ?? [];
    if (!pids.length && r.phone) {
      const e = normalizePhoneE164(r.phone);
      if (e) pids = byPhone.get(e) ?? [];
    }
    add(pids.length ? "person in CRM" : "new person");
    const ticked = !!r.tick;
    const t0 = new Date(Date.UTC(r.year ?? 2026, r.month - 1, r.day)).getTime();
    const amount = r.amount && r.amount >= 100 ? r.amount : null;
    if (amount) {
      add("with amount");
      add("amount RM", amount);
    }
    const txt = r.text.toLowerCase();
    const grp = /\bsp:|stripe/.test(txt)
      ? "SP remark"
      : /ucan|bank|transfer|banked|fpx|duitnow|tng/.test(txt)
        ? "bank remark"
        : "no remark";
    if (r.hrdc && /grant|approv|quotation/.test(txt)) add("grant remark");
    if (!ticked && r.colour !== "G") {
      add(
        r.colour === "O" ? "pending (orange)" : "unclear (no tick, no colour)",
      );
      continue;
    }
    add("paid (tick or green)");
    if (ticked) add(`ticked ${grp}`);
    if (t0 < SP_START - 60 * DAY) {
      add("before SalesProcess");
      if (amount) add("before SalesProcess RM", amount);
      continue;
    }
    const rx = courseRe(r.tab.toLowerCase().replace(/\s+/g, "-"));
    const hit = amount
      ? pids
          .flatMap((id) => spByPerson.get(id) ?? [])
          .filter(
            (q) =>
              (!rx || rx.test(q.product)) &&
              Math.abs(q.net - amount) < 0.01 &&
              q.refunded === 0 &&
              q.paid_at.getTime() >= t0 - 180 * DAY &&
              q.paid_at.getTime() <= t0 + 14 * DAY &&
              !used.has(q.id),
          )
      : [];
    {
      const mine = pids.flatMap((id) => spByPerson.get(id) ?? []);
      let why: string;
      if (hit.length >= 1) why = "ok";
      else if (!mine.length) why = "no SalesProcess payment for person";
      else if (!amount) why = "has SP payment, sheet has no amount";
      else {
        const a = mine.filter((q) => Math.abs(q.net - amount) < 0.01);
        if (!a.length) why = "has SP payment, amount differs";
        else {
          const b = a.filter((q) => !rx || rx.test(q.product));
          if (!b.length) why = "amount ok, product differs";
          else why = "amount+product ok, outside window or refunded/used";
        }
      }
      add("why: " + why);
      add(ticked ? "why-ticked" : "why-green-only");
    }
    if (hit.length >= 1) {
      used.add(hit[0].id);
      add("card match");
      add("card match RM", amount ?? 0);
    } else if (ticked) {
      add(amount ? "ticked, no card record" : "ticked, no amount");
      if (amount) add("ticked, no card record RM", amount);
    }
  }
  for (const [tab, v] of Object.entries(res))
    console.log("OLD", tab, JSON.stringify(v));
  const pm: Record<string, [number, number]> = {};
  for (const q of sps) {
    const k = q.paid_at.toISOString().slice(0, 7);
    pm[k] ??= [0, 0];
    pm[k][0]++;
    pm[k][1] += q.net;
  }
  console.log("SPMONTH", JSON.stringify(pm));
}
console.log("SEARCH", JSON.stringify(search));
console.log("HELD", JSON.stringify(held), JSON.stringify(heldRm));
const written = { prices: 0, payments: 0, labels: 0 };
const undo: { priceSeatId?: string; paymentId?: string }[] = [];
if (apply) {
  for (const f of priceFill) {
    const r = await sql`
      UPDATE enrolment SET price_paid_myr = ${f.amount}
      WHERE id = ${f.seat.id} AND (price_paid_myr IS NULL OR price_paid_myr = 0)
      RETURNING id`;
    if (r.length) {
      written.prices++;
      undo.push({ priceSeatId: f.seat.id });
      await writeAudit({
        userId: null,
        action: "update",
        entity: "enrolment",
        entityId: f.seat.id,
        before: { pricePaidMyr: f.seat.price },
        after: { pricePaidMyr: f.amount, by: "payment-backfill" },
      });
    }
  }
  for (const l of links) {
    const done = await sql`
      SELECT 1 FROM payment WHERE enrolment_id = ${l.seat.id}
        AND status IN ('succeeded', 'partially_refunded')`;
    if (done.length) continue;
    const [p] = await sql`
      INSERT INTO payment (enrolment_id, match_status, method, status, amount_myr,
                           paid_at, notes)
      VALUES (${l.seat.id}, 'matched', 'stripe_card', 'succeeded', ${l.sp.gross},
              ${l.sp.paid_at}, ${`SalesProcess charge sp:${l.sp.id}`})
      RETURNING id`;
    written.payments++;
    undo.push({ paymentId: p.id as string });
    await writeAudit({
      userId: null,
      action: "create",
      entity: "payment",
      entityId: p.id as string,
      before: null,
      after: {
        enrolmentId: l.seat.id,
        amountMyr: l.sp.gross,
        by: "payment-backfill",
      },
    });
  }
}

if (apply) {
  const linked = new Set(links.map((l) => l.seat.id));
  for (const l of labels) {
    if (linked.has(l.seat.id)) continue;
    const r = await sql`
      UPDATE enrolment SET sheet_payment = ${l.label}
      WHERE id = ${l.seat.id} AND sheet_payment IS NULL RETURNING id`;
    if (r.length) written.labels++;
  }
}

const per = new Map<string, Record<string, number>>();
for (const x of out) {
  const k = x.code || "(no class)";
  const m = per.get(k) ?? {};
  m[x.cat] = (m[x.cat] ?? 0) + 1;
  per.set(k, m);
}
for (const [k, m] of [...per].sort())
  console.log(`class ${k}: ${JSON.stringify(m)}`);
const total: Record<string, number> = {};
for (const x of out) total[x.cat] = (total[x.cat] ?? 0) + 1;
console.log(
  `${apply ? "APPLIED" : "DRY RUN"}: rows ${input.rows.length} ${JSON.stringify(total)}; to fill price ${priceFill.length}; to link ${links.length}; labels to set ${labels.length}; written prices ${written.prices}, payments ${written.payments}, labels ${written.labels}`,
);
const blob = encrypt(
  JSON.stringify({ at: new Date().toISOString(), apply, out, undo }),
  resultKey,
);
for (let i = 0; i * 4000 < blob.length; i++)
  console.log(`ENC ${i} ${blob.slice(i * 4000, (i + 1) * 4000)}`);
console.log("ENC END");
await closeDb();
