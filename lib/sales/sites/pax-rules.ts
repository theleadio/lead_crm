// Pax limits and group discount on a many-people checkout (Shawn, 29 Dec):
//  - certification programmes (AI Agents Foundation counted as one): up to 3
//    pax; 2 pax = RM100 off each, 3 pax = RM200 off each.
//  - Mastery classes: up to 7 pax, the class price each.
//  - anything else: the order block's own settings, as before.
// The server decides (register.ts); the order page only shows the same numbers,
// which it gets from /api/site/class/<code>.

export type PaxRule = {
  maxPax: number;
  // Ringgit off EACH pax when the order is for n pax: offMyr[n - 1].
  offMyr: number[];
};

const CERT: PaxRule = { maxPax: 3, offMyr: [0, 100, 200] };
const MASTERY: PaxRule = { maxPax: 7, offMyr: [0, 0, 0, 0, 0, 0, 0] };

// Judged by the course's name as well as its track, so a course filed under
// another track (Gemini Mastery, the Foundation course) still gets its rule.
export function paxRule(course: {
  track?: string | null;
  nameEn?: string | null;
}): PaxRule | null {
  const name = course.nameEn ?? "";
  if (/mastery/i.test(name) || course.track === "mastery") return MASTERY;
  if (course.track === "certification" || /agents foundation/i.test(name))
    return CERT;
  return null;
}

// What the group discount takes off the whole order, in sen. Never applied
// where it would take a price to nothing (a small test class).
export function paxOffSen(
  rule: PaxRule | null,
  pax: number,
  unitSen: number,
): number {
  const off = Math.round((rule?.offMyr[pax - 1] ?? 0) * 100);
  return off > 0 && off < unitSen ? off * pax : 0;
}
