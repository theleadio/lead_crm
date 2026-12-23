// Writes the differences found by the sheet check (scripts/sheet-check/) into
// the CRM, without a browser (22 Dec 2026). The repo and its Actions logs are
// public, so the plan (which holds names, emails, phones) never travels in
// clear and the log shows counts only.
//
// How the plan gets in (no repo secret needed):
//  1. The job makes a one-off RSA key pair and posts its PUBLIC key as a comment
//     on the drop-box issue ("JOBKEY <run id> <base64 PEM>").
//  2. The caller encrypts the plan to that key and posts "PLAN <run id> <base64
//     blob>" on the same issue. The job reads ONLY a PLAN comment written by
//     the account that dispatched the run (GITHUB_ACTOR), so nobody else can
//     feed it a plan.
//  3. The job decrypts it in memory and applies it, then prints the result
//     (what it did, with an undo list) encrypted to the public key given as
//     the first argument.
//
// Plan = JSON array of operations:
//   { op: "enrol", personId?, person?: {fullName,email,phone,language},
//     classId, status: "payment_pending", payerType, hrdc?: boolean, note? }
//   { op: "confirm", enrolmentId }           payment_pending -> confirmed
//   { op: "note", personId, text }           appended to the staff note
//   { op: "label", enrolmentId, label }      sheet payment label
//   { op: "hrdc", enrolmentId }              funding_type hrdc + payer company
//   { op: "remark", enrolmentId, text }      fills an EMPTY enrolment remark only
// Never cancels anyone. More than MAX_PEOPLE people in a plan: nothing is
// written and the job says so.
//
// Usage: node scripts/sheet-apply.ts <base64 RSA public key for the result>
// Env: DATABASE_URL, APPLY=true to write (else a dry run that only checks),
// MAX_PEOPLE (default 10). Handshake: GITHUB_TOKEN, GITHUB_REPOSITORY,
// GITHUB_RUN_ID, GITHUB_ACTOR, DROPBOX_ISSUE. Local test: PLAN_FILE=<json>.
import {
  constants,
  createCipheriv,
  createDecipheriv,
  generateKeyPairSync,
  privateDecrypt,
  publicEncrypt,
  randomBytes,
} from "node:crypto";
import { readFileSync } from "node:fs";
import {
  changeEnrolmentStatus,
  createEnrolment,
  setRemark,
  setSheetPayment,
} from "../lib/enrolments/service.ts";
import { createPerson } from "../lib/people/service.ts";
import { updatePerson } from "../lib/people/detail-service.ts";
import { writeAudit } from "../lib/audit.ts";
import { closeDb, db } from "../lib/sql.ts";

type Person = {
  fullName: string;
  email?: string;
  phone?: string;
  language?: "en" | "zh";
};
type Op =
  | {
      op: "enrol";
      personId?: string;
      person?: Person;
      classId: string;
      status: "payment_pending";
      payerType: "self" | "company";
      hrdc?: boolean;
      note?: string;
    }
  | { op: "confirm"; enrolmentId: string }
  | { op: "note"; personId: string; text: string }
  | { op: "label"; enrolmentId: string; label: string | null }
  | { op: "remark"; enrolmentId: string; text: string }
  | { op: "hrdc"; enrolmentId: string };

const resultKeyArg = process.argv[2];
if (!resultKeyArg) {
  console.error(
    "Pass the base64 public key for the result as the first argument",
  );
  process.exit(2);
}
const resultKey = Buffer.from(resultKeyArg, "base64").toString();
const apply = process.env.APPLY === "true";
const MAX_PEOPLE = Number(process.env.MAX_PEOPLE ?? 10);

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

function decrypt(blobB64: string, priv: string): string {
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

async function readPlan(): Promise<Op[]> {
  if (process.env.PLAN_FILE)
    return JSON.parse(readFileSync(process.env.PLAN_FILE, "utf8")) as Op[];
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
  // Wait up to 8 minutes for the plan from the dispatching account.
  for (let i = 0; i < 48; i++) {
    await new Promise((r) => setTimeout(r, 10_000));
    // The comments list is oldest first and capped at 100 a page: read the
    // last two pages, or a busy drop-box issue hides the newest comment.
    const total = ((await gh(`/issues/${issue}`)) as { comments: number })
      .comments;
    const lastPage = Math.max(1, Math.ceil(total / 100));
    const comments = (
      await Promise.all(
        [lastPage - 1, lastPage]
          .filter((n) => n >= 1)
          .map((n) => gh(`/issues/${issue}/comments?per_page=100&page=${n}`)),
      )
    ).flat() as { user: { login: string }; body: string }[];
    const hit = comments.find(
      (c) => c.user.login === actor && c.body.startsWith(`PLAN ${run} `),
    );
    if (hit)
      return JSON.parse(
        // Only the first word: the harness that posts the comment may append a
        // footer line after the blob.
        decrypt(
          hit.body.slice(`PLAN ${run} `.length).trim().split(/\s+/)[0],
          privateKey,
        ),
      ) as Op[];
  }
  throw new Error("No plan arrived in time");
}

const plan = await readPlan();
const sql = db();
const [admin] = await sql`
  SELECT id FROM app_user WHERE role_code = 'super_admin' AND is_active
  ORDER BY created_at LIMIT 1`;
if (!admin) throw new Error("No active super admin to act as");
const viewer = { id: admin.id as string, role: "super_admin" as const };

const people = new Set<string>();
for (const o of plan) {
  if (o.op === "enrol") people.add(o.personId ?? `new:${o.person?.fullName}`);
  else if (o.op === "note") people.add(o.personId);
  else if ("enrolmentId" in o) people.add(`e:${o.enrolmentId}`);
}
const results: { op: string; ok: boolean; info: string; undo?: unknown }[] = [];
let written = 0;

async function version(table: "enrolment" | "person", id: string) {
  const [r] =
    table === "enrolment"
      ? await sql`SELECT version FROM enrolment WHERE id = ${id}`
      : await sql`SELECT version FROM person WHERE id = ${id}`;
  return r ? Number(r.version) : null;
}

if (people.size > MAX_PEOPLE) {
  results.push({
    op: "limit",
    ok: false,
    info: `${people.size} people in the plan, limit ${MAX_PEOPLE}: nothing written`,
  });
} else {
  for (const o of plan) {
    try {
      if (o.op === "enrol") {
        let personId = o.personId;
        let createdPerson = false;
        if (!personId) {
          if (!o.person) throw new Error("no person");
          if (!apply) {
            results.push({ op: o.op, ok: true, info: "dry run" });
            continue;
          }
          const r = await createPerson(
            {
              fullName: o.person.fullName,
              email: o.person.email ?? "",
              phone: o.person.phone ?? "",
              preferredLanguage: o.person.language ?? "en",
            },
            viewer,
          );
          if (r.kind === "duplicate") {
            personId = r.existing.id; // same email or phone: the same person
          } else {
            personId = r.person.id;
            createdPerson = true;
          }
        } else if (!apply) {
          results.push({ op: o.op, ok: true, info: "dry run" });
          continue;
        }
        const e = await createEnrolment(
          {
            personId,
            classId: o.classId,
            status: o.status,
            payerType: o.hrdc ? "company" : o.payerType,
          },
          viewer,
        );
        if (e.kind !== "created") throw new Error(`enrol ${e.kind}`);
        if (o.hrdc)
          await sql`UPDATE enrolment SET funding_type = 'hrdc' WHERE id = ${e.id} AND funding_type IS NULL`;
        if (o.note) {
          const [p] =
            await sql`SELECT version, notes FROM person WHERE id = ${personId}`;
          const old = (p?.notes as string | null) ?? "";
          if (p && !old.includes(o.note))
            await updatePerson(
              personId,
              { notes: old ? `${old}\n${o.note}` : o.note },
              Number(p.version),
              viewer,
            );
        }
        written++;
        results.push({
          op: o.op,
          ok: true,
          info: `enrolment ${e.id.slice(0, 8)}`,
          undo: {
            cancelEnrolment: e.id,
            createdPerson: createdPerson ? personId : null,
          },
        });
      } else if (o.op === "confirm") {
        const v = await version("enrolment", o.enrolmentId);
        if (v === null) throw new Error("not found");
        if (!apply) {
          results.push({ op: o.op, ok: true, info: "dry run" });
          continue;
        }
        const r = await changeEnrolmentStatus(
          o.enrolmentId,
          { toStatus: "confirmed" },
          v,
          viewer,
        );
        if (r.kind !== "ok") throw new Error(`confirm ${r.kind}`);
        written++;
        results.push({
          op: o.op,
          ok: true,
          info: `confirmed ${o.enrolmentId.slice(0, 8)}`,
          undo: {
            note: "confirmed seats cannot go back; cancel only by hand",
            enrolmentId: o.enrolmentId,
          },
        });
      } else if (o.op === "note") {
        const [p] =
          await sql`SELECT version, notes FROM person WHERE id = ${o.personId}`;
        if (!p) throw new Error("not found");
        const old = (p.notes as string | null) ?? "";
        if (old.includes(o.text)) {
          results.push({ op: o.op, ok: true, info: "already there" });
          continue;
        }
        if (!apply) {
          results.push({ op: o.op, ok: true, info: "dry run" });
          continue;
        }
        const r = await updatePerson(
          o.personId,
          { notes: old ? `${old}\n${o.text}` : o.text },
          Number(p.version),
          viewer,
        );
        if (r.kind !== "updated") throw new Error(`note ${r.kind}`);
        written++;
        results.push({
          op: o.op,
          ok: true,
          info: `note ${o.personId.slice(0, 8)}`,
          undo: { personId: o.personId, oldNotes: old },
        });
      } else if (o.op === "remark") {
        // Fills an EMPTY remark only; a remark staff typed is never replaced.
        const v = await version("enrolment", o.enrolmentId);
        if (v === null) throw new Error("not found");
        const [cur] =
          await sql`SELECT remark FROM enrolment WHERE id = ${o.enrolmentId}`;
        if (((cur?.remark as string | null) ?? "").trim() !== "") {
          results.push({ op: o.op, ok: true, info: "already has a remark" });
          continue;
        }
        if (!apply) {
          results.push({ op: o.op, ok: true, info: "dry run" });
          continue;
        }
        const r = await setRemark(
          o.enrolmentId,
          o.text.slice(0, 500),
          v,
          viewer,
        );
        if (r.kind !== "ok") throw new Error(`remark ${r.kind}`);
        written++;
        results.push({
          op: o.op,
          ok: true,
          info: `remark ${o.enrolmentId.slice(0, 8)}`,
          undo: { enrolmentId: o.enrolmentId, oldRemark: null },
        });
      } else if (o.op === "label") {
        const v = await version("enrolment", o.enrolmentId);
        if (v === null) throw new Error("not found");
        const [cur] =
          await sql`SELECT sheet_payment FROM enrolment WHERE id = ${o.enrolmentId}`;
        if ((cur?.sheet_payment ?? null) === o.label) {
          results.push({ op: o.op, ok: true, info: "already right" });
          continue;
        }
        if (!apply) {
          results.push({ op: o.op, ok: true, info: "dry run" });
          continue;
        }
        const r = await setSheetPayment(
          o.enrolmentId,
          o.label as never,
          v,
          viewer,
        );
        if (r.kind !== "ok") throw new Error(`label ${r.kind}`);
        written++;
        results.push({
          op: o.op,
          ok: true,
          info: `label ${o.enrolmentId.slice(0, 8)}`,
          undo: {
            enrolmentId: o.enrolmentId,
            oldLabel: cur?.sheet_payment ?? null,
          },
        });
      } else if (o.op === "hrdc") {
        const [cur] =
          await sql`SELECT funding_type, payer_type FROM enrolment WHERE id = ${o.enrolmentId}`;
        if (!cur) throw new Error("not found");
        if (cur.funding_type === "hrdc" && cur.payer_type === "company") {
          results.push({ op: o.op, ok: true, info: "already right" });
          continue;
        }
        if (cur.funding_type !== null || cur.payer_type !== "self") {
          results.push({
            op: o.op,
            ok: false,
            info: "other values: left alone",
          });
          continue;
        }
        if (!apply) {
          results.push({ op: o.op, ok: true, info: "dry run" });
          continue;
        }
        await sql`UPDATE enrolment SET funding_type = 'hrdc', payer_type = 'company'
                  WHERE id = ${o.enrolmentId} AND funding_type IS NULL AND payer_type = 'self'`;
        await writeAudit({
          userId: viewer.id,
          action: "update",
          entity: "enrolment",
          entityId: o.enrolmentId,
          before: { fundingType: null, payerType: "self" },
          after: { fundingType: "hrdc", payerType: "company" },
        });
        written++;
        results.push({
          op: o.op,
          ok: true,
          info: `hrdc ${o.enrolmentId.slice(0, 8)}`,
          undo: { enrolmentId: o.enrolmentId, funding: null, payer: "self" },
        });
      }
    } catch (e) {
      results.push({ op: o.op, ok: false, info: (e as Error).message });
    }
  }
}

const failed = results.filter((r) => !r.ok).length;
console.log(
  `${apply ? "APPLY" : "DRY RUN"}: ${plan.length} operations, ${people.size} people, ${written} written, ${failed} not done`,
);
const blob = encrypt(
  JSON.stringify({ at: new Date().toISOString(), apply, results }),
  resultKey,
);
for (let i = 0; i * 4000 < blob.length; i++)
  console.log(`ENC ${i} ${blob.slice(i * 4000, (i + 1) * 4000)}`);
console.log("ENC END");
await closeDb();
