// Paid SalesProcess orders a person has already looked at. They stay in the
// log but do not turn the import red. `known` is the Actions variable
// SALESPROCESS_KNOWN_ORDERS: order ids or their first 8 characters, separated
// by commas or spaces. Order ids only, never names.
export function splitKnownOrders(
  lines: string[],
  known: string | undefined,
): { known: string[]; unknown: string[] } {
  const ids = (known ?? "").split(/[\s,]+/).filter((k) => k.length >= 8);
  const isKnown = (line: string) =>
    ids.some((k) => line.startsWith(`order ${k}`));
  return {
    known: lines.filter(isKnown),
    unknown: lines.filter((l) => !isKnown(l)),
  };
}
