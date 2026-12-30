// The "Bill to" lines on a quotation. Staff often paste the whole address into
// the first box, so what is already there is not printed again, and a "-" or
// "N/A" typed to mean none is left out.
const empty = /^\s*(-+|n\.?\s*\/?\s*a\.?|nil|none|tiada)?\s*$/i;

export function billingLines(b: {
  street: string;
  postcode: string;
  city: string;
  state: string;
}): string[] {
  const street = b.street.trim();
  const has = (text: string, part: string) =>
    text.toLowerCase().includes(part.trim().toLowerCase());
  // Only what follows the postcode counts: "Jalan Kuala Lumpur" is a street.
  const at = street.search(new RegExp(`\\b${b.postcode.trim()}\\b`));
  const tail = at < 0 ? "" : street.slice(at);
  const city = empty.test(b.city) || has(tail, b.city) ? "" : b.city.trim();
  const state =
    empty.test(b.state) ||
    has(tail, b.state) ||
    b.state.trim().toLowerCase() === b.city.trim().toLowerCase()
      ? ""
      : b.state.trim();
  return [
    street,
    [at < 0 ? b.postcode.trim() : "", city].filter(Boolean).join(" "),
    state,
  ].filter(Boolean);
}

// "Energy Commission (Suruhanjaya Tenaga" was sent like that once.
export function bracketsOpen(name: string): boolean {
  let depth = 0;
  for (const c of name) {
    if (c === "(") depth++;
    else if (c === ")" && --depth < 0) return true;
  }
  return depth !== 0;
}
