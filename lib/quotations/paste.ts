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

// "Selangor Darul Ehsan" is Selangor.
const HONORIFIC =
  /\s+darul\s+(?:ehsan|takzim|ta'zim|aman|naim|iman|khusus|ridzuan|makmur)$/i;
// "Wilayah Persekutuan" says nothing by itself: the city beside it does.
const TERRITORY = /^(?:wilayah persekutuan|federal territory|w\.? ?p)$/i;
const TERRITORY_PREFIX =
  /^(?:wilayah persekutuan|federal territory(?: of)?|w\.? ?p\.?)\s+(?=kuala lumpur|labuan|putrajaya)/i;
const partsOf = (text: string) =>
  text
    .split(",")
    .map((p) =>
      p
        .replace(/[\s.]+$/, "")
        .trim()
        .replace(HONORIFIC, "")
        // "WP Kuala Lumpur" is Kuala Lumpur.
        .replace(TERRITORY_PREFIX, ""),
    )
    .filter((p) => p && !/^malaysia$/i.test(p) && !TERRITORY.test(p))
    .flatMap((p) => STATE_AT_END.exec(p)?.slice(1) ?? [p]);

// City and state written at the end of the street part, when the state is
// plain. A part that could be a street line is never taken for the city.
function fromEnd(address: string) {
  const parts = partsOf(address);
  const last = parts.at(-1) ?? "";
  if (parts.length < 2 || !STATE.test(last)) return null;
  parts.pop();
  const before = parts.at(-1) ?? "";
  if (parts.length > 1 && !/\d/.test(before) && !STREET_WORDS.test(before)) {
    parts.pop();
    return { street: parts.join(", "), city: before, state: last };
  }
  return {
    street: parts.join(", "),
    city: OWN_STATE.test(last) ? last : "",
    state: last,
  };
}

export function splitAddress(address: string) {
  const whole = { street: address, postcode: "", city: "", state: "" };
  const last = [...address.matchAll(/(?<![\d-])\d{5}(?![\d-])/g)].pop();
  if (!last) return { ...whole, ...fromEnd(address) };
  const street = address.slice(0, last.index).replace(/[\s,.-]+$/, "");
  const parts = partsOf(address.slice(last.index + 5));
  const [city = "", state = ""] = parts;
  // Anything not understood: keep the address as written.
  if (!street || parts.length > 2 || (state && !STATE.test(state)))
    return { ...whole, postcode: last[0] };
  // Nothing after the postcode: the city may be before it.
  if (!city) {
    const ended = fromEnd(street);
    if (ended) return { ...ended, postcode: last[0] };
  }
  if (!state && OWN_STATE.test(city))
    return { street, postcode: last[0], city, state: city };
  if (!state && STATE.test(city))
    return { street, postcode: last[0], city: "", state: city };
  return { street, postcode: last[0], city, state };
}

// A message written as sentences, put the way the sorter reads: the company,
// its number and its address each on their own line, "Contact:" as the PIC.
const SUFFIX = "(?:sdn\\.?\\s*bhd|berhad|bhd|plt|enterprise)\\b\\.?";
// "(SSM 202001012345)", "(1234567-X)". "(M)" is part of a name.
const NUMBER =
  "\\s*\\((?:ssm|company|co\\.?|reg)?[^()\\d\\n]{0,20}(\\d{12}|\\d{5,8}-?[A-Z])\\s*\\)";
const SAID = new RegExp(
  `(?:\\b(?:hi|hello)\\b[^\\n]{0,20}?)?\\b(?:we are|we're|we’re|this is|i am from|i'm from|i’m from|our company is)\\s+([^\\n]*?\\b${SUFFIX})(?:${NUMBER})?[ \\t]*[.,]?`,
  "gi",
);
const NUMBERED = new RegExp(`\\b(${SUFFIX})${NUMBER}[ \\t]*[.,]?`, "gi");
const tidy = (text: string) =>
  text
    .replace(
      SAID,
      (_, name, reg) => `\nCompany: ${name}\n${reg ? `SSM: ${reg}\n` : ""}`,
    )
    .replace(NUMBERED, "$1\nSSM: $2\n")
    .replace(
      /\b(?:and )?(?:our|the) (?:company )?address is\b\s*:?/gi,
      "\nAddress:",
    )
    // "Contact: Jane Tan", not "Contact: 012..." or an email.
    .replace(
      /^([ \t*•-]*)contact[ \t]*[:：][ \t]*(?=[A-Za-z])(?![^\s,]*@)/gim,
      "$1PIC: ",
    )
    .replace(/^[ \t]*,[ \t]*/gm, "");

// "Attendees: Ali, Bala, Chong": names alone, on one line.
const NAMED =
  /^[ \t*•-]*(?:attendees?|participants?|trainees?|peserta)(?:[ \t]+names?)?[ \t]*[:：][ \t]*([^\n\d@:]+)$/im;
function namesOnly(text: string) {
  const line = NAMED.exec(text);
  const names = (line?.[1] ?? "")
    .split(/[,;、，]|\s+(?:and|&)\s+/)
    .map((n) => n.replace(/[\s.]+$/, "").trim())
    .filter(Boolean);
  return names.length > 1 ? { names, rest: text.replace(line![0], "") } : null;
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
  const listedNames = namesOnly(text);
  // Their lines are taken out first: a tax number can read as a phone.
  const rest = tidy(listedNames?.rest ?? text)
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
  const count = listed || listedNames?.names.length;
  const pax =
    s.headcount ||
    (said.size === 1 ? [...said][0] : said.size ? "" : String(count || ""));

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
  // Each attendee box needs an email too, so names alone are only reported.
  if (listedNames)
    notes.push(
      `Attendees named: ${listedNames.names.join(", ")}. Not filled in, because each one needs an email. Add them with their emails now or later.`,
    );
  return { values, notes };
}
