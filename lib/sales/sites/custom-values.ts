import { z } from "zod";
import { writeAudit } from "../audit.ts";
import type { Role } from "../auth/roles.ts";
import { db, withTransaction } from "../sql.ts";
import { guard } from "./admin.ts";
import { purge } from "./purge.ts";
import {
  CLASS_TOKEN,
  classTokenCodes,
  loadClassValues,
} from "./class-values.ts";

// Site-wide {{key}} values. Published html keeps the tokens; serve substitutes.
type Viewer = { id: string; role: Role };
export type CustomValue = {
  key: string;
  label: string;
  value: string;
  version: number;
  updatedAt: Date;
};

const valueSchema = z.object({
  key: z
    .string()
    .regex(
      /^[a-z][a-z0-9_]{1,40}$/,
      "Key: lowercase letters, digits and _, 2-41 characters, starting with a letter",
    ),
  label: z.string().trim().min(1).max(120),
  value: z.string().max(2000),
});

const esc = (s: string) =>
  s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

// Unknown keys become empty text; values are HTML-escaped. Inside
// data-settings="..." (JSON in an attribute) the value is JSON-escaped first, so
// quotes, backslashes and newlines cannot break the form settings.
export function applyValues(html: string, values: Map<string, string>): string {
  const re = new RegExp(
    `\\{\\{(${CLASS_TOKEN}|[a-z][a-z0-9_]{1,40})\\}\\}`,
    "g",
  );
  return html
    .split(/(data-settings="[^"]*")/)
    .map((part, i) =>
      part.replace(re, (_, k: string) => {
        const v = values.get(k) ?? "";
        return esc(i % 2 ? JSON.stringify(v).slice(1, -1) : v);
      }),
    )
    .join("");
}

// No permission check: used by serve and preview, which have their own.
// `text` is the page's HTML (or code): class tokens in it ({{class:<code>:date}})
// are filled from the CRM class, next to the site-wide values.
export async function loadValues(text = ""): Promise<Map<string, string>> {
  const rows = await db()`SELECT key, value FROM sales.custom_value`;
  const values = new Map(rows.map((r) => [r.key as string, r.value as string]));
  for (const [k, v] of await loadClassValues(classTokenCodes(text)))
    values.set(k, v);
  return values;
}

export async function listCustomValues(viewer: Viewer): Promise<CustomValue[]> {
  await guard(viewer, "view custom values", false);
  const rows =
    await db()`SELECT key, label, value, version, updated_at FROM sales.custom_value ORDER BY label`;
  return rows.map((r) => ({
    key: r.key as string,
    label: r.label as string,
    value: r.value as string,
    version: r.version as number,
    updatedAt: r.updated_at as Date,
  }));
}

// version null = create (conflict if the key exists); else update at that version.
export async function saveCustomValue(
  viewer: Viewer,
  input: { key: string; label: string; value: string },
  version: number | null,
): Promise<{ kind: "ok"; version: number } | { kind: "conflict" }> {
  await guard(viewer, "edit custom values", true);
  const v = valueSchema.parse(input);
  const r = await withTransaction(async () => {
    const sql = db();
    const [old] =
      await sql`SELECT label, value FROM sales.custom_value WHERE key = ${v.key}`;
    const [row] =
      version === null
        ? await sql`
            INSERT INTO sales.custom_value (key, label, value, updated_by) VALUES (${v.key}, ${v.label}, ${v.value}, ${viewer.id})
            ON CONFLICT (key) DO NOTHING RETURNING version`
        : await sql`
            UPDATE sales.custom_value SET label = ${v.label}, value = ${v.value}, updated_by = ${viewer.id}, updated_at = now(), version = version + 1
            WHERE key = ${v.key} AND version = ${version} RETURNING version`;
    if (!row) return null;
    await writeAudit({
      userId: viewer.id,
      action: old ? "update" : "create",
      entity: "custom_value",
      entityId: null,
      before: old ? { key: v.key, label: old.label, value: old.value } : null,
      after: { key: v.key, label: v.label, value: v.value },
    });
    return row.version as number;
  });
  if (r === null) return { kind: "conflict" };
  // Every live page may use the token: purge them all.
  const live =
    await db()`SELECT id FROM sales.site_page WHERE active_version_id IS NOT NULL`;
  await purge(live.map((p) => p.id as string));
  return { kind: "ok", version: r };
}

// Removes one value. Pages that still use {{key}} show empty text there, so the
// editor asks first. Audited with the old label and value; live pages purged.
export async function deleteCustomValue(
  viewer: Viewer,
  key: string,
): Promise<{ kind: "ok" } | { kind: "not_found" }> {
  await guard(viewer, "edit custom values", true);
  if (!/^[a-z][a-z0-9_]{1,40}$/.test(key)) return { kind: "not_found" };
  const done = await withTransaction(async () => {
    const [old] = await db()`
      DELETE FROM sales.custom_value WHERE key = ${key}
      RETURNING label, value`;
    if (!old) return false;
    await writeAudit({
      userId: viewer.id,
      action: "delete",
      entity: "custom_value",
      entityId: null,
      before: { key, label: old.label, value: old.value },
      after: null,
    });
    return true;
  });
  if (!done) return { kind: "not_found" };
  const live =
    await db()`SELECT id FROM sales.site_page WHERE active_version_id IS NOT NULL`;
  await purge(live.map((p) => p.id as string));
  return { kind: "ok" };
}
