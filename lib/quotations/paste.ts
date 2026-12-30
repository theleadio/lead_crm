// A company's pasted message, sorted into the New quotation form. The same
// fixed rules as the HRDC "Sort details" (no AI, runs in the browser). What
// the message does not clearly say is left empty for staff, never guessed.
import { sortPasted } from "../deals/hrdc-paste.ts";

export type Filled = {
  // Form field name -> value. Every box the message can fill is here, so a
  // second paste leaves nothing of the first behind.
  values: Record<string, string>;
  notes: string[];
};

const STATES =
  "johor|kedah|kelantan|melaka|malacca|negeri sembilan|pahang|perak|perlis|pulau pinang|penang|sabah|sarawak|selangor|terengganu|(?:w\\.? ?p\\.? |wilayah persekutuan )?(?:kuala lumpur|labuan|putrajaya)";
const STATE = new RegExp(`^(?:${STATES})$`, "i");
const STATE_AT_END = new RegExp(`^(.+?)\\s+(${STATES})$`, "i");
// Cities that are their own territory, so the state is not in doubt.
const OWN_STATE = /(?:kuala lumpur|labuan|putrajaya)$/i;

export function splitAddress(address: string) {
  const whole = { street: address, postcode: "", city: "", state: "" };
  const last = [...address.matchAll(/(?<![\d-])\d{5}(?![\d-])/g)].pop();
  if (!last) return whole;
  const street = address.slice(0, last.index).replace(/[\s,.-]+$/, "");
  const parts = address
    .slice(last.index + 5)
    .split(",")
    .map((p) => p.replace(/[\s.]+$/, "").trim())
    .filter((p) => p && !/^malaysia$/i.test(p))
    .flatMap((p) => STATE_AT_END.exec(p)?.slice(1) ?? [p]);
  const [city = "", state = ""] = parts;
  // Anything not understood: keep the address as written.
  if (!street || parts.length > 2 || (state && !STATE.test(state)))
    return { ...whole, postcode: last[0] };
  if (!state && OWN_STATE.test(city))
    return { street, postcode: last[0], city, state: city };
  if (!state && STATE.test(city))
    return { street, postcode: last[0], city: "", state: city };
  return { street, postcode: last[0], city, state };
}

const TIN = /\bTIN\b[^:：=\n]{0,12}[:：=]\s*([A-Z]{1,3}[ -]?\d[\d -]{8,13}\d)/i;
const SST = /\bSST\b[^:：=\n]{0,20}[:：=]\s*([A-Z0-9][A-Z0-9-]{5,30})/i;

// The HRDC sorter looks for "Sdn Bhd" and the like. Government bodies and
// universities pay by quotation too, so a short line naming one counts.
const PUBLIC_BODY =
  /^(?:suruhanjaya|kementerian|jabatan|majlis|lembaga|perbadanan|universiti)\b|\b(?:commission|ministry of|university)\b/i;
const publicBody = (lines: string[]) =>
  lines.find(
    (l) =>
      PUBLIC_BODY.test(l) &&
      !/[:：@?]|\d{3}/.test(l) &&
      l.split(" ").length <= 8,
  ) ?? "";

// An address the sorter passed over (no company line above it): the line with
// the postcode, and the street lines right above it.
const STREET_WORDS =
  /\b(?:jalan|jln|lorong|persiaran|lebuh|lot|level|floor|tingkat|blok|block|menara|wisma|taman|presint|precinct|no\.? ?\d)/i;
function looseAddress(lines: string[]) {
  const end = lines.findIndex(
    (l) =>
      /(?<![\d-])\d{5}(?![\d-])/.test(l) &&
      !l.includes("@") &&
      /,|jalan/i.test(l),
  );
  if (end < 0) return "";
  let start = end;
  while (start > 0 && STREET_WORDS.test(lines[start - 1])) start--;
  return lines
    .slice(start, end + 1)
    .map((l) => l.replace(/[\s,]+$/, ""))
    .join(", ");
}

export function quotationFromPaste(text: string): Filled {
  const tin = TIN.exec(text)?.[1].replace(/[\s-]/g, "") ?? "";
  const sst = SST.exec(text)?.[1] ?? "";
  // Their lines are taken out first: a tax number can read as a phone.
  const rest = text
    .split("\n")
    .filter((l) => !/^\W*(?:company )?(?:TIN|SST)\b/i.test(l))
    .join("\n");
  const s = sortPasted(rest);
  const lines = rest.split("\n").map((l) => l.trim());
  const pic = s.people.find((p) => p.pic);
  const contact = pic ?? s.people[0];
  const others = s.people.filter((p) => !p.pic);

  // Said outright, or a list of people. One person alone may only be asking.
  const said = new Set(
    [...text.matchAll(/(?<![\d.,])(\d{1,3})\s*(?:pax\b|人|位)/gi)].map(
      (m) => m[1],
    ),
  );
  const listed = pic || others.length > 1 ? others.length : 0;
  const pax =
    s.headcount ||
    (said.size === 1 ? [...said][0] : said.size ? "" : String(listed || ""));

  const values: Record<string, string> = {
    companyName: s.company || publicBody(lines),
    registrationNo: s.registrationNo ?? "",
    tin,
    sstNo: sst,
    ...splitAddress(s.address || looseAddress(lines)),
    billingEmail: s.companyEmail ?? "",
    contactName: contact?.fullName ?? "",
    contactEmail: contact?.email ?? "",
    contactPhone: contact?.phone || (s.companyPhone ?? ""),
    pax,
  };

  const notes: string[] = [];
  if (!pax) notes.push("Number of pax is not clear. Type it.");
  // Names go in only when they are complete and match the pax: all or none.
  const complete = others.every((p) => p.fullName && p.email);
  if (others.length && String(others.length) === pax && complete)
    others.forEach((p, i) => {
      values[`fullName_${i}`] = p.fullName;
      values[`email_${i}`] = p.email;
      values[`phone_${i}`] = p.phone;
    });
  else if (others.length > 1 || (pic && others.length))
    notes.push(
      `Attendee names not filled in: ${
        complete
          ? `${others.length} names found, but pax is ${pax || "not clear"}`
          : "someone has no name or email"
      }. Add them by hand or later.`,
    );
  return { values, notes };
}
