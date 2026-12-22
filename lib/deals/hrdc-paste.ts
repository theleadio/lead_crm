// Sorts a customer's pasted reply (or an HRD Corp email) into a Grant ID and
// people. Fixed rules, run in the browser: IC numbers go to no outside service.
// It only suggests; staff check every field before anything is saved.

export type PastedPerson = {
  fullName: string;
  icNumber: string;
  phone: string;
  email: string;
};
type Field = keyof PastedPerson | "grantId" | "ignore";

// The first that matches wins, so "company name" is never a person's name.
const LABELS: [Field, string][] = [
  [
    "ignore",
    "(?:company|organi[sz]ation|employer|course|programme|program|training|class)(?: (?:name|title|code|date|provider))?|no",
  ],
  [
    "grantId",
    "grant(?: (?:approval|application))?(?: (?:id|no|number|ref|reference))?|application (?:id|no|number)",
  ],
  [
    "icNumber",
    "(?:(?:nric|mykad|ic|i/c|passport)(?: ?(?:/|or) ?(?:passport|ic))?)(?: (?:no|number))?",
  ],
  [
    "phone",
    "(?:contact|phone|mobile|tel|telephone|handphone|hp|whatsapp)(?: (?:no|number))?",
  ],
  ["email", "e-?mail(?: address)?"],
  [
    "fullName",
    "(?:(?:full|participant|attendee|employee|staff)(?:'?s)? )?name|nama(?: penuh)?|participant|attendee",
  ],
];
// Without the "No" of a table's first column: "IC No:" is one label.
const ANY_LABEL = LABELS.map(([, l]) => l.replace(/\|no$/, "")).join("|");
const LABEL = LABELS.map(
  ([field, l]) =>
    [field, new RegExp(`^(?:${l})\\.?\\s*(?:[:：=]\\s*(.*)|)$`, "i")] as const,
);
// A label in the middle of a line starts a new part. Not after a word that
// belongs to the label itself ("Full Name:", "Contact Number:").
const INNER_LABEL = new RegExp(
  `(?<!\\b(?:full|company|participant|attendee|employee|staff|contact|training|course))\\s+(?=(?:${ANY_LABEL})\\.?\\s*[:：=])`,
  "gi",
);

const EMAIL = /[^\s<>(),;:]+@[^\s<>(),;:]+\.[a-z]{2,}/i;
const IC =
  /(?<!\d)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])-?\d{2}-?\d{4}(?!\d)/;
const PHONE = /(?<![\d+])(?:\+\d|60|0)[\d\s()-]{7,16}\d(?!\d)/;
// Letters of any script, with the marks names use: A/L, D'Cruz, Jr.
const NAME = /^\p{L}[\p{L}\p{M}\s.'’/@-]{1,80}$/u;

const blank = (): PastedPerson => ({
  fullName: "",
  icNumber: "",
  phone: "",
  email: "",
});

// Takes the email, IC and phone out of a part; what is left may be a name.
function pick(part: string, found: Partial<PastedPerson>): string {
  let rest = part;
  const take = (field: keyof PastedPerson, pattern: RegExp) => {
    const m = rest.match(pattern);
    if (!m || found[field]) return;
    found[field] = m[0].trim();
    rest = rest.replace(m[0], " ");
  };
  take("email", EMAIL);
  // 12 digits from 601 are a Malaysian mobile before they are an IC number.
  const ic = rest.match(IC)?.[0];
  if (ic && !/^601\d{9}$/.test(ic)) take("icNumber", IC);
  take("phone", PHONE);
  return rest.replace(/\s+/g, " ").trim();
}

export function sortPasted(text: string): {
  grantId: string;
  people: PastedPerson[];
} {
  let grantId = "";
  const people: PastedPerson[] = [];
  let current: PastedPerson | null = null;
  // A line of plain text: the name of whoever's details follow it.
  let maybeName = "";
  // A label with nothing after it: its value is on the next line.
  let waiting: Field | null = null;

  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/^\s*(?:[-*•·]+|\d{1,2}[.)])\s*/, "").trim();
    if (!line) continue;
    const parts = line
      .replace(INNER_LABEL, "\t")
      .split(/[\t|;,]+/)
      .map((p) => p.trim())
      .filter(Boolean);
    const found: Partial<PastedPerson> = {};
    let loose = "";

    // Two bare labels side by side are a table's heading row.
    const heading =
      parts.length > 1 &&
      parts.every((p) =>
        LABEL.some(([, re]) => re.exec(p)?.[1] === undefined && re.test(p)),
      );
    if (heading) {
      waiting = null;
      continue;
    }

    for (const part of parts) {
      const label = LABEL.find(([, re]) => re.test(part));
      const field: Field | null = label ? label[0] : waiting;
      const value = label ? (label[1].exec(part)?.[1] ?? "") : part;
      waiting = null;
      if (label && !value) {
        waiting = field;
        continue;
      }
      if (field === "ignore") continue;
      if (field === "grantId") grantId ||= value;
      else if (field === "fullName") found.fullName ??= value;
      else if (field === "icNumber")
        found.icNumber ??= value.match(IC)?.[0] ?? value;
      else {
        const rest = pick(value, found);
        if (!field && !loose && NAME.test(rest)) loose = rest;
      }
    }

    const details = Object.keys(found) as (keyof PastedPerson)[];
    if (!details.length) {
      if (loose) maybeName = loose;
      continue;
    }
    const name = found.fullName ?? (loose || maybeName);
    const here: PastedPerson | null = current;
    if (
      !here ||
      details.some((f) => here[f]) ||
      // Someone else's name came first.
      (name && here.fullName)
    )
      people.push((current = blank()));
    Object.assign(current!, found);
    if (name && !current!.fullName) current!.fullName = name;
    maybeName = "";
  }
  return { grantId, people };
}
