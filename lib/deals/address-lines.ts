// An address for a quotation, on the lines the team uses in Bukku: street,
// area, postcode with town and state, country (Mischa, 24 Dec 2026). Lines
// already typed are kept, and without ", 47301 Town" in it nothing is split.
export function addressLines(address: string): string {
  const typed = address
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (typed.length > 1) return typed.join("\n");
  const m = /^(.+?),[\s,]*(\d{5}),?\s+(.+)$/.exec(address.trim());
  if (!m || /\d{5}$/.test(m[1])) return address;
  const parts = (s: string) =>
    s
      .split(",")
      .map((p) => p.trim())
      .filter(Boolean);
  const street = parts(m[1]);
  const area = street.length > 2 ? street.pop() : null;
  const town = parts(m[3]);
  const country = /^malaysia\.?$/i.test(town.at(-1) ?? "") ? town.pop() : null;
  return [
    `${street.join(", ")},`,
    area && `${area},`,
    `${m[2]} ${town.join(", ")}`,
    country,
  ]
    .filter(Boolean)
    .join("\n");
}
