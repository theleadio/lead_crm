// Sorts a customer's pasted reply (or an HRD Corp email) into a Grant ID and
// people. Fixed rules, run in the browser: IC numbers go to no outside service.
// It only suggests; staff check every field before anything is saved.

export type PastedPerson = {
  fullName: string;
  icNumber: string;
  phone: string;
  email: string;
  // Named as the company's contact, so they may not be attending themselves.
  pic?: true;
};
type Detail = Exclude<keyof PastedPerson, "pic">;
type Field =
  | Detail
  | "grantId"
  | "company"
  | "address"
  | "headcount"
  | "staffCount"
  | "registrationNo"
  | "billingEmail"
  | "companyEmail"
  | "companyPhone"
  | "ignore";

// The first that matches wins, so "company name" is never a person's name.
const LABELS: [Field, string][] = [
  [
    "ignore",
    "(?:course|programme|program|training|class)(?: (?:name|title|code|date|provider))?|position|designation|job title|department|dept|gender|sex|race|nationality|age|fax(?: (?:no|number))?|dob|date of birth|remarks?|dietary|no",
  ],
  [
    "registrationNo",
    "(?:company )?(?:registration|reg|ssm|roc|brn)\\.?(?: (?:no|number))?|company (?:no|number)",
  ],
  // Always the company's; a "Company Email" may be a person's work email.
  ["billingEmail", "(?:billing|accounts?|finance) e-?mail(?: address)?"],
  ["companyEmail", "company e-?mail(?: address)?"],
  [
    "companyPhone",
    "company (?:phone|tel|telephone|contact)(?: (?:no|number))?",
  ],
  [
    "company",
    "(?:company|organi[sz]ation|employer)(?:['’]?s)?(?: name)?|name of (?:the )?company|公司(?:名称|名字|名)?",
  ],
  // How big the company is, not who is coming.
  ["staffCount", "(?:total )?(?:number|no)\\.? of (?:employees?|staff)"],
  [
    "headcount",
    "(?:total )?(?:number|no)\\.? of (?:participants?|attendees?|trainees?|people|persons?|pax)|(?:total )?(?:pax|headcount|participants)(?= *[:：=] *\\d{1,3} *(?:pax|people|persons?)?$)|(?:参加)?人数",
  ],
  ["address", "(?:(?:company|billing|office) )?address|alamat|(?:公司)?地址"],
  [
    "grantId",
    "grant(?: (?:approval|application))?(?: (?:id|no|number|ref|reference))?|application (?:id|no|number)",
  ],
  [
    "icNumber",
    "(?:(?:nric|mykad|ic|i/c|passport)(?: ?(?:/|or) ?(?:passport|ic))?)(?: (?:no|number))?|身份证(?:号码|号)?",
  ],
  [
    "phone",
    "(?:(?:pic|hr|contact person|person in charge)(?:['’]?s)? )?(?:contact|phone|mobile|tel|telephone|handphone|hand phone|hp|h/p|whatsapp)(?: (?:phone|no|number))*|(?:联络|联系)?(?:电话|手机|号码)(?:号码|号)?",
  ],
  [
    "email",
    "(?:(?:pic|hr|contact person|person in charge)(?:['’]?s)? )?e-?mail(?: (?:address|add|id))?|电邮|邮箱|电子邮件",
  ],
  [
    "fullName",
    "(?:(?:full|participants?|attendees?|employees?|staff|trainees?)(?:['’]?s)? )?names?|nama(?: penuh)?|(?:participant|attendee|trainee)s?|(?:contact person|person in charge|pic|hr)(?:['’]?s)?(?: (?:name|details?))?|负责人|联系人|姓名|名字",
  ],
];
// Without the "No" of a table's first column: "IC No:" is one label.
const ANY_LABEL = LABELS.map(([, l]) => l.replace(/\|no$/, "")).join("|");
// "(as per IC)" or a number may follow a label. Then ":", ":-", "=" or " - ".
const AFTER = "\\.?(?:\\s*\\([^)]*\\))?(?:\\s*\\d{1,2})?";
const SEPARATOR = "\\s*(?:[:：=]-?|\\s[-–]\\s)";
const LABEL = LABELS.map(
  ([field, l]) =>
    [
      field,
      new RegExp(`^(?:${l})${AFTER}(?:${SEPARATOR}\\s*(.*)|\\s*)$`, "i"),
    ] as const,
);
// A label in the middle of a line starts a new part. Not after a word that
// belongs to the label itself ("Full Name:", "Contact Number:").
const INNER_LABEL = new RegExp(
  `(?<!\\b(?:full|company|company['’]?s|participants?|participant['’]?s|attendees?|employees?|staff|trainees?|contact|training|course|programme|program|class|e-?mail|billing|accounts?|finance|office|hand|person in|job|date of|name of|name of the|of|total|pic|hr|person|charge))\\s+(?=(?:${ANY_LABEL})${AFTER}\\s*[:：=])`,
  "gi",
);
const PIC = /^(?:pic|hr|contact person|person in charge)\b|^(?:负责人|联系人)/i;
const COMPANY = /\b(?:(?:sdn\.?\s*)?bhd|berhad|s\/b|plt|pte\.?\s*ltd)\b/i;
// "ABC Trading": the last of a few words. Left out on purpose, as they also end
// a course, a department or HRD Corp: Engineering, Marketing, Resources, Corp.
const LIKELY_COMPANY =
  /^(?:\S+\s+){1,5}(?:trading|enterprises?|holdings|industries|ventures?|construction|consultancy|consulting|associates|solutions|services|technologies|group|agency|limited|ltd|llp|inc|(?:&|and)\s+(?:co|sons|partners))\.?$|^\p{Script=Han}{2,}(?:公司|贸易|企业|集团)$/iu;
const isCompany = (s: string) => COMPANY.test(s) || LIKELY_COMPANY.test(s);
// "Customer: Contoh Sdn Bhd": a label we don't know is not part of its name.
const unlabelled = (s: string) => s.replace(/^[^:：]{1,30}[:：]\s*/, "");
// "Tan Mei Ling (Contoh Sdn Bhd)" or "Tan Mei Ling - Contoh Sdn Bhd". Not
// "Contoh Tech (M) Sdn Bhd".
const PERSON_OF = /^([^()]+?)\s*(?:\(([^()]+)\)|\s[-–]\s(.+))$/;

// "Contoh Sdn Bhd (1234567-X)": the number after a company's name.
const REG_NO = /\s*\(((?:\d{6,8}-[A-Z]|\d{12})[^)]*)\)\s*$/i;
// A registration number: 12 digits, or 6 to 8 with a letter. Not a date.
const REGISTRATION =
  /\b(?:\d{12}|\d{6,8}(?:-?[A-Z])?|LLP\d{7}(?:-[A-Z]{3})?)\b/i;
// An address with no label, under the company's name: only a line with a street
// is one, so a list of people under it is never read as more address.
const STREET =
  /\d.*\b(?:jalan|jln|lorong|persiaran|lebuh)\b|\b(?:jalan|jln|lorong|persiaran|lebuh)\b.*\d/i;
const MOBILE = /^\D*(?:60[\s-]*)?0?1/;
// "Venue: 12 Jalan Contoh" is not where the company is.
const OTHER_LABEL = /^\p{L}[\p{L} ]{3,29}[:：]/u;
// "PARTICIPANTS:" is a heading over a list, not one person's name label.
const LIST_HEADING = /\b(?:participants?|attendees?|trainees?)\W*$/i;
const GREETING = /^(?:hi|hello|dear|good (?:morning|afternoon|evening|day))\b/i;
// "2", "12 pax", "2 (two)". Not "10-15".
const COUNT =
  /^(\d{1,3})\s*(?:pax|people|persons?|participants?|[人位名])?\s*(?:\([^)]*\))?\.?$/i;
const EMAIL = /[^\s<>(),;:]+@[^\s<>(),;:]+\.[a-z]{2,}/i;
// Written 6-2-4 it is an IC even with a mistyped date: staff see it and fix it.
// Without the gaps, only a real date tells it from another long number.
const IC =
  /(?<!\d)(?:\d{6}\s?[-– ]\s?\d{2}\s?[-– ]\s?\d{4}|\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])-?\d{2}-?\d{4})(?!\d)/;
const PHONE = /(?<![\d+])(?:\+\d|60|0)[\d\s().-]{7,16}\d(?!\d)/;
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
  const take = (field: Detail, pattern: RegExp) => {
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
  return rest.replace(/[()<>\s]+/g, " ").replace(/^[\s/-]+|[\s/-]+$/g, "");
}

const labelOf = (part: string) => {
  for (const [field, re] of LABEL) {
    const m = re.exec(part);
    if (m)
      return { field, value: (m[1] ?? "").trim(), bare: m[1] === undefined };
  }
  return null;
};

export const sameName = (a: string | null, b: string) => {
  const plain = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
  return plain(b) !== "" && plain(a ?? "") === plain(b);
};

const digits = (s: string | null) => (s ?? "").replace(/\D/g, "").slice(-8);

// Is this row the deal's contact? Companies often give one office phone or
// email for everybody, so without the same name it is only "maybe".
export function contactMatch(
  p: PastedPerson,
  contact: { name: string; email: string | null; phone: string | null },
): "same" | "maybe" | null {
  const shared =
    (p.email && p.email.toLowerCase() === contact.email?.toLowerCase()) ||
    (digits(p.phone) && digits(p.phone) === digits(contact.phone));
  if (!shared) return null;
  return sameName(contact.name, p.fullName) ? "same" : "maybe";
}

type Same = "same" | "different" | "unknown";
const compare = (a: string, b: string): Same =>
  !a || !b ? "unknown" : a === b ? "same" : "different";
const plainId = (s: string | null) =>
  (s ?? "").replace(/\W/g, "").toLowerCase();
const plainEmail = (s: string | null) => (s ?? "").trim().toLowerCase();

// Is this row the person already in the CRM? What matches, and what that
// means, for staff to decide.
export function comparePerson(form: PastedPerson, old: Details) {
  const email = compare(plainEmail(form.email), plainEmail(old.email));
  const phone = compare(digits(form.phone), digits(old.phone));
  const icNumber = compare(plainId(form.icNumber), plainId(old.icNumber));
  const shared = email === "same" ? "email" : "phone";
  const advice =
    icNumber === "same"
      ? "Same IC number: this is the same person."
      : icNumber === "different"
        ? "Different IC numbers: this looks like another person."
        : email === "same" && phone === "same"
          ? "Same email and phone: probably the same person."
          : email !== "same" && phone !== "same"
            ? "Only the name matches. If the last Save got no answer, this is probably the record it just added."
            : `Only the ${shared} matches. It may be the office's shared ${shared}, so check the name or ask the company.`;
  return { email, phone, icNumber, advice };
}

type Details = {
  fullName: string;
  email: string | null;
  phone: string | null;
  icNumber: string | null;
  jobTitle?: string | null;
};

// What the website form or a pasted reply changes on the record of the same
// person: its details are newer and fuller. A blank never wipes what we have, and the old name
// stays as the one they go by. The caller checks two different ICs first.
export function newerDetails(
  form: Details,
  old: Details & { preferredName: string | null },
): Partial<Details & { preferredName: string }> {
  const patch: Partial<Details & { preferredName: string }> = {};
  if (form.fullName.trim() && !sameName(old.fullName, form.fullName))
    patch.fullName = form.fullName.trim();
  if (
    plainEmail(form.email) &&
    plainEmail(form.email) !== plainEmail(old.email)
  )
    patch.email = form.email!.trim();
  if (form.jobTitle?.trim() && form.jobTitle.trim() !== old.jobTitle)
    patch.jobTitle = form.jobTitle.trim();
  if (digits(form.phone) && digits(form.phone) !== digits(old.phone))
    patch.phone = form.phone;
  if (form.icNumber?.trim() && !old.icNumber) patch.icNumber = form.icNumber;
  if (patch.fullName && !old.preferredName && old.fullName)
    patch.preferredName = old.fullName;
  return patch;
}

type Contact = "email" | "phone";

// What saving a row does to the person it is for. `without` are the details
// that belong to somebody else, `created` a person this row added itself.
export function personChange(
  row: Details & { without?: Contact[]; created?: boolean },
  person: Details & { preferredName: string | null },
  // Nobody has compared the two yet, so nothing is replaced.
  blanksOnly = false,
): { error: string } | { patch: ReturnType<typeof newerDetails> } {
  if (compare(plainId(row.icNumber), plainId(person.icNumber)) === "different")
    return {
      error:
        "Their record has a different IC number. Check which is right, then correct it here or on their page.",
    };
  const patch = newerDetails(
    {
      ...row,
      email: row.without?.includes("email") ? null : row.email,
      phone: row.without?.includes("phone") ? null : row.phone,
    },
    person,
  );
  if (row.created) delete patch.preferredName;
  if (!blanksOnly) return { patch };
  return {
    patch: Object.fromEntries(
      Object.entries(patch).filter(
        ([k]) => k !== "preferredName" && !person[k as keyof Details],
      ),
    ),
  };
}

// What typing in one of a row's boxes changes. Another email or phone may be
// someone else's, so who it is gets asked again, unless this row has already
// added them: asking then would add them twice.
export function editRow(
  row: {
    personId: string | null;
    existing: { id: string; fullName: string } | null;
    without?: Contact[];
    created?: boolean;
  },
  field: keyof PastedPerson,
  value: string,
) {
  return {
    [field]: value,
    error: null,
    fix: undefined,
    ...((field === "phone" || field === "email") && {
      existing: null,
      joined: undefined,
      notThem: undefined,
      without: row.created
        ? row.without?.filter((w) => w !== field)
        : undefined,
      personId: row.existing && !row.created ? null : row.personId,
    }),
  };
}

// Things the sorter cannot use but must not lose quietly: a name with digits
// (it reads as no name) and an email that is not an address (it reads as no
// email). The person stays in the list, marked with what to correct.
export function flagUnclear(
  text: string,
  people: PastedPerson[],
): (PastedPerson & { fix?: string })[] {
  const lines = text.split(/\r?\n/).map((l) =>
    l
      .replace(/\p{Cf}/gu, "")
      .replace(/\*/g, "")
      .replace(/^\s*(?:[-•·]+|\d{1,2}[.)])\s*/, "")
      .trim(),
  );
  const anchor = people.map((p) =>
    lines.findIndex(
      (l) =>
        l &&
        ((p.email && l.includes(p.email)) ||
          (p.phone && l.includes(p.phone)) ||
          (p.fullName && l.includes(p.fullName))),
    ),
  );
  const out: (PastedPerson & { fix?: string })[] = people.map((p) => ({
    ...p,
  }));
  const LABELLED = /^[\p{L} ]{2,20}[:：]/u;
  out.forEach((p, k) => {
    if (p.fullName || anchor[k] < 0) return;
    // The line of the name: the contact line itself, minus its contacts, or
    // the nearest plain line above it.
    const strip = (l: string) =>
      l
        .replace(EMAIL, " ")
        .replace(IC, " ")
        .replace(PHONE, " ")
        .replace(/^(?:name|nama|full name)\s*[:：]\s*/i, "")
        .replace(/[()<>\s]+/g, " ")
        .trim();
    for (let i = anchor[k]; i >= Math.max(0, anchor[k] - 3); i--) {
      const l = lines[i];
      if (!l || (i < anchor[k] && l.includes("@"))) continue;
      if (
        i < anchor[k] &&
        LABELLED.test(l) &&
        !/^(?:name|nama|full name)\s*[:：]/i.test(l)
      )
        continue;
      const name = strip(l);
      if (/\p{L}/u.test(name) && !LABELLED.test(name)) {
        p.fullName = name;
        p.fix = `The name “${name}” has digits or is unclear. Check it, then press Save.`;
        return;
      }
    }
  });
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(
      /^(?:e-?mail(?: address)?|emel)\s*[:：-]\s*(\S.*)$/i,
    );
    if (!m || EMAIL.test(m[1])) continue;
    if (/company|billing|office/i.test(lines[i])) continue;
    let k = -1;
    anchor.forEach((a, j) => {
      if (a >= 0 && a <= i) k = j;
    });
    if (k < 0) k = 0;
    if (!out[k] || out[k].email) continue;
    out[k].fix =
      `${out[k].fix ? out[k].fix + " " : ""}The email “${m[1].slice(0, 60)}” is not a valid address. Correct it or leave it empty.`;
  }
  return out;
}

export function sortPasted(text: string): Sorted {
  const [first, twoReadings] = read(text, true);
  if (!twoReadings) return first;
  if (twoReadings === "plain") {
    // A name with no label is the start of somebody new, unless that leaves
    // people without any contact and joining it to the lines above does not:
    // then the text puts everyone's details above their name.
    const [apart] = read(text, false);
    const unreachable = (s: Sorted) =>
      s.people.some((p) => !p.email && !p.phone);
    return unreachable(apart) && !unreachable(first) ? first : apart;
  }
  // "Name: Tan" right under the company's email: that email was Tan's only if
  // Tan has none of their own further down.
  const [second] = read(text, false);
  const nameless = (s: Sorted) => s.people.filter((p) => !p.fullName).length;
  return nameless(second) < nameless(first) ? second : first;
}

// What the text says about the company itself, for staff to see: what is saved
// with a new company, and what has no place to go.
export function companyNote(
  s: Pick<
    Sorted,
    "address" | "registrationNo" | "companyEmail" | "companyPhone"
  >,
  isNew: boolean,
): string[] {
  const saved = [
    s.registrationNo && `registration no. ${s.registrationNo}`,
    s.companyEmail && `billing email ${s.companyEmail}`,
    s.address && `address ${s.address}`,
  ].filter(Boolean);
  const phone = s.companyPhone && `company phone ${s.companyPhone}`;
  const lost = isNew ? [phone] : [...saved, phone];
  return [
    isNew && saved.length
      ? `Saved with the new company: ${saved.join(", ")}.`
      : "",
    lost.some(Boolean)
      ? `Also in the message, but not saved: ${lost.filter(Boolean).join(", ")}.`
      : "",
  ].filter(Boolean);
}

type Sorted = {
  grantId: string;
  company: string;
  address: string;
  // How many are coming, when the text says so.
  headcount?: string;
  registrationNo?: string;
  companyEmail?: string;
  companyPhone?: string;
  people: PastedPerson[];
};

function read(
  text: string,
  // Whether a name owns the email and phone right above it.
  nameOwnsAbove: boolean,
): [Sorted, twoReadings: "labelled" | "plain" | null] {
  let grantId = "";
  let headcount = "";
  let registrationNo = "";
  let company = "";
  // Used only when nothing in the text is clearly the company.
  let likely = "";
  const address: string[] = [];
  const people: PastedPerson[] = [];
  let current: PastedPerson | null = null;
  // A line of plain text: the name of whoever's details follow it.
  let maybeName = "";
  // A label with nothing after it: its value is on the next line.
  let waiting: Field | null = null;
  // An address runs on until a blank line, a label or someone's details.
  let inAddress = false;
  // The same for one without a label, a line at a time.
  let streetRunsOn = false;
  // The lines right under a company's name are about the company, until a
  // blank line or a person's name.
  let inCompany = false;
  // Whose details were being read when the company came.
  let owner: PastedPerson | null = null;
  // A blank line since the last of their details.
  let gap = false;
  // Rows that may be the company's own email and phone. They stay in `people`
  // until the end, so nothing is lost when they turn out to be somebody.
  let own: PastedPerson | null = null;
  const owns: {
    row: PastedPerson;
    block: number;
    // The person just before the company.
    before: PastedPerson | null;
    // "Company Email:", not only "Email:".
    labelled: boolean;
  }[] = [];
  let before: PastedPerson | null = null;
  let block = 0;
  let twoReadings: "labelled" | "plain" | null = null;
  let billingEmail = "";
  const openCompany = () => {
    if (inCompany) return;
    inCompany = true;
    block++;
    own = null;
    before = owns.some((o) => o.row === current) ? null : current;
    // After a blank line it may be the signature: decided at the end.
    owner = gap ? null : before;
  };
  const closeCompany = () => {
    inCompany = false;
    // What follows is somebody else's.
    if (own && own === current && !own.fullName) current = null;
    own = null;
  };
  // "PIC:" on its own line: the next person is the PIC.
  let picNext = false;

  for (const raw of text.split(/\r?\n/)) {
    // Pasted text brings hidden characters and double spaces, which would split
    // "Company  name:" in two. Tabs stay: they are a table's columns.
    const clean = raw.replace(/\p{Cf}/gu, "").replace(/[^\S\t]+/g, " ");
    // WhatsApp's *bold* marks say nothing.
    const line = clean
      .replace(/\*/g, "")
      .replace(/^\s*(?:[-•·]+|\d{1,2}[.)])\s*/, "")
      .trim();
    if (!line) {
      if (address.length) inAddress = false;
      gap = true;
      closeCompany();
      continue;
    }
    const start = labelOf(line);
    if (start?.field === "address") {
      inAddress = !address.length;
      openCompany();
      if (start.value && inAddress) address.push(start.value);
      continue;
    }
    if (
      inCompany &&
      !start &&
      !/^\s*\d{1,2}[.)]\s/.test(raw) &&
      !EMAIL.test(line) &&
      !PHONE.test(line) &&
      !IC.test(line) &&
      // The first line has a street; the next only follows a comma.
      (address.length
        ? streetRunsOn && (/\d/.test(line) || !/\b\d{5}\b/.test(address.join()))
        : STREET.test(line) && !OTHER_LABEL.test(line))
    ) {
      address.push(clean.trim());
      streetRunsOn = /,$/.test(line);
      continue;
    }
    streetRunsOn = false;
    if (
      inAddress &&
      !start &&
      !EMAIL.test(line) &&
      !IC.test(line) &&
      !PHONE.test(line)
    ) {
      address.push(clean.trim());
      continue;
    }
    inAddress = false;

    const parts = line
      .replace(/,\s*(?=(?:sdn|bhd)\b)/gi, " ")
      .replace(INNER_LABEL, "\t")
      // "Tan Mei Ling (Contoh Sdn Bhd) 012-3456789"
      .replace(/\(([^()]+)\)\s+(?=[\d+]|\S+@)/g, (all, of) =>
        isCompany(of) ? `(${of})\t` : all,
      )
      .split(/[\t|;,]+|\s[/·•]\s/)
      .map((p) => p.trim())
      .filter(Boolean);
    const labels = parts.map(labelOf);
    // Bare labels side by side are a table's heading row.
    if (parts.length > 1 && labels.every((l) => l?.bare)) {
      waiting = null;
      continue;
    }

    const found: Partial<PastedPerson> = {};
    let loose = "";
    let beside = "";
    // "Company Email:", or a company named on an earlier line.
    let companyLabel = false;
    const under = inCompany;
    let pic = parts.some((part, i) => labels[i] && PIC.test(part));
    parts.forEach((part, i) => {
      const label = labels[i];
      const field = label
        ? label.field
        : // "No. of participants:" over a list of names is only a heading.
          (waiting === "headcount" || waiting === "staffCount") &&
            !COUNT.test(part)
          ? null
          : waiting;
      let value = label ? label.value : part;
      if (!field || field === "fullName") {
        const [, who, a, b] = PERSON_OF.exec(value) ?? [];
        // Without a label, "Quotation - Contoh Sdn Bhd" is not a person.
        const of = a ?? (field ? b : undefined);
        if (
          of &&
          isCompany(of) &&
          !isCompany(who) &&
          (field || NAME.test(who))
        ) {
          if (COMPANY.test(of)) company ||= of;
          else likely ||= of;
          value = who;
        }
      }
      waiting = null;
      if (label && !value) {
        waiting = field;
        if (field === "fullName") {
          picNext = pic;
          if (LIST_HEADING.test(line)) closeCompany();
        }
      } else if (
        field === "ignore" ||
        field === "address" ||
        field === "staffCount"
      )
        return;
      else if (field === "grantId") grantId ||= value;
      else if (field === "registrationNo") {
        if (REGISTRATION.test(value)) registrationNo ||= value;
      } else if (field === "billingEmail" && !billingEmail) {
        billingEmail = EMAIL.exec(value)?.[0] ?? "";
      } else if (
        field === "billingEmail" ||
        field === "companyEmail" ||
        field === "companyPhone"
      ) {
        pick(value, found);
        companyLabel = true;
        openCompany();
      } else if (field === "headcount")
        // "1,200" was split at its comma.
        headcount ||= /\d,\d/.test(line) ? "" : (COUNT.exec(value)?.[1] ?? "");
      else if (
        field === "company" ||
        ((!field || field === "fullName") && COMPANY.test(value))
      ) {
        const number = REG_NO.exec(value)?.[1];
        if (number) registrationNo ||= number;
        company ||= unlabelled(value.replace(REG_NO, ""));
        openCompany();
      } else if (
        (!field || field === "fullName") &&
        LIKELY_COMPANY.test(unlabelled(value))
      )
        likely ||= unlabelled(value);
      else if (field === "icNumber")
        found.icNumber ??= value.match(IC)?.[0] ?? value;
      else {
        const rest = pick(value, found);
        if (field === "fullName" && rest) found.fullName ??= rest;
        else if (!field && !loose && NAME.test(rest)) loose = rest;
        // "abu 99-1": the name is still beside a number nobody can read.
        else if (!field && !beside) {
          const words = rest.replace(/[\s\d-]+$/, "");
          if (NAME.test(words)) beside = words;
        }
      }
    });

    const details = Object.keys(found) as Detail[];
    if (!details.length) {
      // A line with numbers is more likely an address than a name.
      if (loose && !/\d/.test(line) && !GREETING.test(line)) {
        maybeName = loose;
        if (own && own === current) twoReadings ??= "plain";
        if (!own || !nameOwnsAbove) closeCompany();
      }
      continue;
    }
    const name = found.fullName ?? (loose || beside || maybeName);
    if (
      inCompany &&
      !name &&
      !pic &&
      !picNext &&
      // A table row that has its company in a column is a person.
      (under || labels.some(Boolean))
    ) {
      const rest: Partial<PastedPerson> = { ...found };
      const whose = owner as PastedPerson | null;
      // Their company came in the middle of their own details: they take what
      // they lack, until a second IC starts somebody else.
      if (
        whose &&
        !(own as PastedPerson | null)?.icNumber &&
        !(found.icNumber && whose.icNumber)
      )
        for (const f of details)
          if (
            !whose[f] &&
            // The block has the company's own details: an office number is too.
            !(f === "phone" && own && !MOBILE.test(found.phone!))
          ) {
            whose[f] = found[f]!;
            delete rest[f];
          }
      const left = Object.keys(rest) as Detail[];
      if (left.length) {
        const row = own as PastedPerson | null;
        if (!row || left.some((f) => row[f])) {
          people.push((own = current = blank()));
          owns.push({ row: own, block, before, labelled: companyLabel });
        }
        Object.assign(own!, rest);
      }
      continue;
    }
    if (inCompany && own && own === current && name) {
      if (found.fullName) twoReadings = "labelled";
      else twoReadings ??= "plain";
      if (!nameOwnsAbove) closeCompany();
    }
    if (name) {
      inCompany = false;
      own = null;
    }
    gap = false;
    const here = current as PastedPerson | null;
    if (
      !here ||
      details.some((f) => here[f]) ||
      // Someone else's name came first.
      (name && here.fullName)
    ) {
      people.push((current = blank()));
      pic ||= picNext;
      picNext = false;
    }
    Object.assign(current!, found);
    if (pic) current!.pic = true;
    if (name && !current!.fullName) current!.fullName = name;
    maybeName = "";
  }
  // One nameless row under a company, with real people elsewhere, is how to
  // reach the company. Two or more are a list of people without names.
  let companyPhone = "";
  let companyEmail = billingEmail;
  const maybeCompany = owns.filter(
    ({ row, block: b }) =>
      !row.fullName &&
      !row.icNumber &&
      owns.filter((o) => o.block === b).length === 1,
  );
  const lacks = (p: PastedPerson, row: PastedPerson) =>
    !(p.email && row.email) && !(p.phone && row.phone);
  // Everyone has a company of their own under their name: those are their
  // details, not one company's.
  const eachTheirOwn =
    maybeCompany.length > 1 &&
    maybeCompany.every((o) => o.before && lacks(o.before, o.row)) &&
    new Set(maybeCompany.map((o) => o.before)).size === maybeCompany.length;
  for (const { row, before: whose, labelled } of maybeCompany) {
    const others = people.filter((p) => p !== row);
    if (!others.length) continue;
    const [only] = others;
    const person = eachTheirOwn
      ? whose
      : others.length === 1 &&
          ((!only.email && !only.phone) ||
            (only === whose && !labelled && lacks(only, row)))
        ? only
        : null;
    if (person) {
      person.email ||= row.email;
      person.phone ||= row.phone;
    } else if (
      (!companyEmail || !row.email || companyEmail === row.email) &&
      (!companyPhone || !row.phone || companyPhone === row.phone)
    ) {
      companyEmail ||= row.email;
      companyPhone ||= row.phone;
    } else continue;
    people.splice(people.indexOf(row), 1);
  }
  // Nobody at all: whoever answers there is the contact.
  if (!people.length && companyEmail) {
    people.push({ ...blank(), email: companyEmail });
    companyEmail = "";
  }
  // Only a PIC and nobody else: they are the one attending.
  if (people.every((p) => p.pic)) people.forEach((p) => delete p.pic);
  const sorted: Sorted = {
    grantId,
    company: company || likely,
    address: address
      .map((l) => l.replace(/[\s,]+$/, ""))
      .filter(Boolean)
      .join(", "),
    ...(headcount && { headcount }),
    ...(registrationNo && { registrationNo }),
    ...(companyEmail && { companyEmail }),
    ...(companyPhone && { companyPhone }),
    people,
  };
  return [sorted, twoReadings];
}
