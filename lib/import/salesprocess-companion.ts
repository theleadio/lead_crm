// The second person of a 2-person ticket (JB workshop), read from the buyer's
// SalesProcess contact: the sign-up form stores the companion's name, phone and
// email in custom fields. Pure: no network, no database.
// The importer seats the companion only when everything is clear; otherwise the
// "second person missing" alert stays and a person decides.
import { normalizePhoneE164 } from "../format/phone.ts";

export type FieldDef = { id?: string; name?: string };
export type ContactField = { id?: string; value?: unknown };
export type Companion = {
  name: string;
  email: string | null;
  phone: string | null; // E.164
  phone9: string | null; // last 9 digits
};

const text = (v: unknown): string =>
  typeof v === "string" ? v.trim() : typeof v === "number" ? String(v) : "";

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// A field by words in its name, case and language insensitive.
function valueOf(
  defs: FieldDef[],
  fields: ContactField[],
  pattern: RegExp,
): string {
  const ids = new Set(
    defs.filter((d) => d.id && pattern.test(d.name ?? "")).map((d) => d.id),
  );
  for (const f of fields)
    if (f.id && ids.has(f.id) && text(f.value)) return text(f.value);
  return "";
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
