// The second person of a 2-person ticket (JB workshop), read from the buyer's
// SalesProcess contact: the sign-up form stores the companion's name, phone and
// email in custom fields. Pure: no network, no database.
// The importer seats the companion only when everything is clear; otherwise the
// "second person missing" alert stays and a person decides.
import { normalizePhoneE164 } from "../format/phone.ts";

export type FieldDef = {
  id?: string;
  name?: string;
  fieldKey?: string;
  label?: string;
};
// A contact's answer, found by field id (the usual shape) or, when the API
// names the field instead, by its key or name. Order in the list does not matter.
export type ContactField = {
  id?: string;
  key?: string;
  fieldKey?: string;
  name?: string;
  value?: unknown;
};
export type Companion = {
  name: string;
  email: string | null;
  phone: string | null; // E.164
  phone9: string | null; // last 9 digits
};

const text = (v: unknown): string =>
  typeof v === "string"
    ? v.trim()
    : typeof v === "number"
      ? String(v)
      : Array.isArray(v)
        ? text(v.find((x) => text(x)))
        : "";

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// A field by words in its name (or key), case and language insensitive.
function valueOf(
  defs: FieldDef[],
  fields: ContactField[],
  pattern: RegExp,
): string {
  const ids = new Set(
    defs
      .filter(
        (d) =>
          d.id &&
          pattern.test(`${d.name ?? ""} ${d.fieldKey ?? ""} ${d.label ?? ""}`),
      )
      .map((d) => d.id),
  );
  for (const f of fields) {
    const byId = f.id && ids.has(f.id);
    const byName = pattern.test(
      `${f.name ?? ""} ${f.key ?? ""} ${f.fieldKey ?? ""}`,
    );
    if ((byId || byName) && text(f.value)) return text(f.value);
  }
  return "";
}

// File 103's strict name rule: same letters ignoring spaces and case, or one
// inside the other (4+ letters), or two shared words of 3+ letters.
const nm = (a: string): string =>
  a
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fff]+/g, " ")
    .trim();
export function namesAgree(a: string, b: string): boolean {
  const x = nm(a);
  const y = nm(b);
  if (!x || !y) return false;
  const xs = x.replace(/ /g, "");
  const ys = y.replace(/ /g, "");
  if (xs === ys) return true;
  if (xs.length >= 4 && ys.includes(xs)) return true;
  if (ys.length >= 4 && xs.includes(ys)) return true;
  const yw = new Set(y.split(" "));
  return (
    new Set(x.split(" ").filter((w) => w.length >= 3 && yw.has(w))).size >= 2
  );
}

/**
 * The companion from the contact's custom fields, or a reason it cannot be used.
 * `pax` must read 2 when the form recorded it. Needs a name and a valid email
 * or phone; a malformed email or phone is treated as missing, never repaired.
 */
export function companionOf(
  defs: FieldDef[],
  fields: ContactField[],
): { ok: true; companion: Companion } | { ok: false; reason: string } {
  const name = valueOf(defs, fields, /companion name|同行者姓名/i);
  const emailRaw = valueOf(defs, fields, /companion email|同行者电邮/i);
  const phoneRaw = valueOf(defs, fields, /companion phone|同行者电话/i);
  const pax = valueOf(defs, fields, /number of pax|报名人数/i);
  if (!name) return { ok: false, reason: "no companion name on the form" };
  if (pax && !/\b2\b/.test(pax))
    return { ok: false, reason: "form pax is not 2" };
  const email = EMAIL.test(emailRaw) ? emailRaw.toLowerCase() : null;
  const phone = phoneRaw ? normalizePhoneE164(phoneRaw) : null;
  if (!email && !phone)
    return { ok: false, reason: "no usable companion email or phone" };
  const digits = (phone ?? "").replace(/\D/g, "");
  return {
    ok: true,
    companion: {
      name: name.replace(/\s+/g, " "),
      email,
      phone,
      phone9: digits.length >= 9 ? digits.slice(-9) : null,
    },
  };
}
