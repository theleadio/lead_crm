// SalesProcess (GoHighLevel) Facebook, Widget and LinkedIn form entries ->
// one history touchpoint each, on people already in the CRM (23 Dec 2026).
// The API import never reads these forms, so the CRM kept the person but not
// the date, form or campaign of the entry.
//
//   node --env-file=.env.local scripts/import-ghl-form-entries.ts \
//     --all-forms <csv> --facebook <csv> --widget <csv> --linkedin <csv>   dry run
//   ... --apply                                                    write
//   ... --people-csv <crm People export>   dry run without a database
//   ... --dropbox <issue>   (CI) the entries arrive encrypted, see below
//
// The CSVs are SalesProcess exports with personal data: keep them in the
// private folder, never in the repo, and this script prints counts only.
//
// --dropbox <issue>: the repo and its Actions logs are public, so in CI the
// entries (names, emails, phones) arrive encrypted through a drop-box issue,
// like scripts/sheet-apply.ts: the job posts "JOBKEY <run> <base64 PEM>"; the
// caller posts "IMPORT <run> <i>/<n> <blob>" comments (only the account that
// dispatched the run is read), each blob an RSA-OAEP + AES-GCM encryption of a
// base64 piece of the gzipped JSON array of entries. Env: GITHUB_TOKEN,
// GITHUB_REPOSITORY, GITHUB_RUN_ID, GITHUB_ACTOR. The log shows counts only.
//
// Rules:
//  - matched by email, else by phone when the name agrees and one person holds
//    the number. A phone match with a different name is left out. Nobody is
//    created and no person is changed.
//  - channel 'import', no UTM, click id or landing page, never a first touch:
//    reports, the ad-lead sweep and source rules read these rows as old
//    history, not as new Meta leads. The campaign is part of form_name.
//  - append-only and idempotent by external_ref (ghl-fb:/ghl-widget:/ghl-li:).
//  - imports never fire events: touchpoint has no event trigger.
//  - --apply refuses when under half of the entries find a person (wrong
//    database?).
import { readFileSync } from "node:fs";
import {
  constants,
  createDecipheriv,
  generateKeyPairSync,
  privateDecrypt,
} from "node:crypto";
import { gunzipSync } from "node:zlib";
import postgres from "postgres";
import { normalizePhoneE164 } from "../lib/format/phone.ts";
import {
  entriesFromAllForms,
  entriesFromFacebook,
  entriesFromLinkedin,
  entriesFromWidget,
  parseCsv,
  planEntryTouchpoints,
  type FormEntry,
  type PersonKey,
} from "../lib/import/ghl-form-entries.ts";

const arg = (name: string) => {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const apply = process.argv.includes("--apply");
const peopleCsv = arg("--people-csv");
const url = process.env.DATABASE_URL;

const dropbox = arg("--dropbox");
const entries: FormEntry[] = [];
const read = (f?: string) => (f ? parseCsv(readFileSync(f, "utf8")) : []);
entries.push(...entriesFromAllForms(read(arg("--all-forms"))));
entries.push(...entriesFromFacebook(read(arg("--facebook"))));
entries.push(...entriesFromWidget(read(arg("--widget"))));
entries.push(...entriesFromLinkedin(read(arg("--linkedin"))));

function report(
  rows: { length: number },
  stats: Record<string, number>,
  note: string,
) {
  console.log(note);
  console.table(stats);
  console.log(`ghl form entries: ${note} ${JSON.stringify(stats)}`);
  void rows;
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

// Posts a one-off public key, waits for all pieces from the dispatching
// account and returns the decrypted entries.
async function entriesFromDropbox(issue: string): Promise<FormEntry[]> {
  const run = process.env.GITHUB_RUN_ID;
  const actor = process.env.GITHUB_ACTOR;
  if (!run || !actor) throw new Error("Handshake env is missing");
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
  const prefix = `IMPORT ${run} `;
  // Up to 20 minutes for the pieces.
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
      // Each piece is base64 of its own slice: decode one by one.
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
      ) as FormEntry[];
    }
  }
  throw new Error("The entries did not arrive in time");
}

async function run() {
  if (dropbox) entries.push(...(await entriesFromDropbox(dropbox)));
  if (!entries.length) {
    console.error("no entries: pass --facebook, --widget and/or --linkedin");
    process.exitCode = 2;
    return;
  }
  if (peopleCsv) {
    if (apply) {
      console.error("--people-csv is for a dry run only");
      process.exitCode = 2;
      return;
    }
    const people: PersonKey[] = parseCsv(readFileSync(peopleCsv, "utf8")).map(
      (r, i) => ({
        id: `csv-${i}`,
        email_norm: r["Email"]?.trim().toLowerCase() || null,
        phone_e164: r["Phone"] ? normalizePhoneE164(r["Phone"]) : null,
        full_name: r["Name"] ?? "",
      }),
    );
    const { rows, stats } = planEntryTouchpoints(entries, people, new Set());
    report(rows, stats, "DRY RUN against a People export (nothing written)");
    return;
  }
  if (!url) {
    console.error("DATABASE_URL is not set");
    process.exitCode = 2;
    return;
  }
  const sql = postgres(url, {
    ssl: url.includes("sslmode=disable") ? false : "require",
    max: 1,
    prepare: false,
    onnotice: () => {},
  });
  try {
    await sql.begin(async (tx) => {
      const people = (await tx`
        SELECT id, email_norm, phone_e164, full_name FROM person
        WHERE deleted_at IS NULL AND merged_into_id IS NULL`) as unknown as PersonKey[];
      const done = new Set(
        (
          await tx`SELECT external_ref FROM touchpoint
                   WHERE channel = 'import'
                     AND (external_ref LIKE 'ghl-fb:%'
                          OR external_ref LIKE 'ghl-widget:%'
                          OR external_ref LIKE 'ghl-li:%'
                          OR external_ref LIKE 'ghl-sp:%')`
        ).map((r) => r.external_ref as string),
      );
      const datedForms = new Set(
        (
          await tx`SELECT person_id, occurred_at FROM touchpoint
                   WHERE channel = 'import' AND external_ref LIKE 'ghl-form:%'`
        ).map(
          (r) =>
            `${r.person_id}|${Math.floor((r.occurred_at as Date).getTime() / 60000)}`,
        ),
      );
      const { rows, stats } = planEntryTouchpoints(
        entries,
        people,
        done,
        datedForms,
      );
      const already = Object.entries(stats)
        .filter(([k]) => k.endsWith("skip, duplicate or already imported"))
        .reduce((n, [, v]) => n + v, 0);
      // Entries already imported prove the person was found before, so they
      // count as found; a re-run with nothing new is fine.
      if (apply && (rows.length + already) / entries.length < 0.5)
        throw new Error(
          `refusing to apply: only ${rows.length + already} of ${entries.length} entries found a person. Wrong database?`,
        );
      if (apply)
        for (let i = 0; i < rows.length; i += 500)
          await tx`INSERT INTO touchpoint ${tx(rows.slice(i, i + 500) as never)}
                   ON CONFLICT DO NOTHING`;
      report(rows, stats, apply ? "APPLIED" : "DRY RUN (nothing written)");
      // Counts for checking the result: imported history rows by kind.
      const [after] = await tx`
        SELECT count(*)::int AS n,
               count(DISTINCT person_id)::int AS people
        FROM touchpoint
        WHERE channel = 'import'
          AND (external_ref LIKE 'ghl-fb:%' OR external_ref LIKE 'ghl-widget:%'
               OR external_ref LIKE 'ghl-li:%' OR external_ref LIKE 'ghl-form:%'
               OR external_ref LIKE 'ghl-sp:%')`;
      console.log(
        `ghl form entries: history rows in the CRM now ${after.n}, people ${after.people}`,
      );
    });
  } catch (err) {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  } finally {
    await sql.end();
  }
}

await run();
