// The paste box on an HRDC deal: a customer's reply sorted into people.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  comparePerson,
  editRow,
  flagUnclear,
  personChange,
  contactMatch,
  newerDetails,
  sameName,
  sortPasted,
} from "../lib/deals/hrdc-paste.ts";
import { nextHrdcStep } from "../lib/deals/hrdc-steps.ts";

const mei = {
  fullName: "Tan Mei Ling",
  icNumber: "900101-14-5678",
  phone: "012-345 6789",
  email: "mei@example.com",
};
const ali = {
  fullName: "Ali bin Hassan",
  icNumber: "850202-10-1234",
  phone: "+60 11-1234 5678",
  email: "ali@example.com",
};

test("the list from our email, answered with labels", () => {
  assert.deepEqual(
    sortPasted(`Hi, please find our details below.

- Grant ID: HRD/2026/0398
- Full Name: Tan Mei Ling
- IC Number: 900101-14-5678
- Contact Number: 012-345 6789
- Email Address: mei@example.com

Thanks and regards`),
    { grantId: "HRD/2026/0398", company: "", address: "", people: [mei] },
  );
});

test("several people, one label block each", () => {
  const block = (p: typeof mei) =>
    `Name : ${p.fullName}\nIC No. : ${p.icNumber}\nPhone : ${p.phone}\nEmail : ${p.email}\n`;
  assert.deepEqual(sortPasted(`${block(mei)}\n${block(ali)}`).people, [
    mei,
    ali,
  ]);
});

test("one person per line, with commas, tabs or only spaces", () => {
  const row = (p: typeof mei, sep: string) =>
    [p.fullName, p.icNumber, p.phone, p.email].join(sep);
  for (const sep of [", ", "\t", " | ", "  "])
    assert.deepEqual(
      sortPasted(`1. ${row(mei, sep)}\n2. ${row(ali, sep)}`).people,
      [mei, ali],
      JSON.stringify(sep),
    );
});

test("a table copied from Excel: the heading row is not a person", () => {
  assert.deepEqual(
    sortPasted(
      `No\tFull Name\tIC Number\tContact Number\tEmail Address\n1\tTan Mei Ling\t900101-14-5678\t012-345 6789\tmei@example.com`,
    ).people,
    [mei],
  );
});

test("no labels, one value a line", () => {
  const lines = (p: typeof mei) => Object.values(p).join("\n");
  assert.deepEqual(sortPasted(`${lines(mei)}\n${lines(ali)}`).people, [
    mei,
    ali,
  ]);
});

test("labels on one line, and a value under its label", () => {
  assert.deepEqual(
    sortPasted(
      "Full Name: Tan Mei Ling IC: 900101-14-5678 Phone: 012-345 6789 Email: mei@example.com",
    ).people,
    [mei],
  );
  assert.deepEqual(sortPasted("Grant ID:\n12345678\nFull Name:\nLim Ah Beng"), {
    grantId: "12345678",
    company: "",
    address: "",
    people: [{ fullName: "Lim Ah Beng", icNumber: "", phone: "", email: "" }],
  });
});

test("an IC without dashes is not a phone; a 6011 number is not an IC", () => {
  const { people } = sortPasted("Tan Mei Ling 900101145678 601112345678");
  assert.equal(people[0].icNumber, "900101145678");
  assert.equal(people[0].phone, "601112345678");
});

test("a passport keeps its label; names keep A/L and apostrophes", () => {
  const { people } = sortPasted(
    "Name: Siva A/L Raj D'Cruz\nPassport No: A1234567",
  );
  assert.equal(people[0].fullName, "Siva A/L Raj D'Cruz");
  assert.equal(people[0].icNumber, "A1234567");
});

test("a company or course line is nobody's name; plain chat finds nothing", () => {
  assert.deepEqual(
    sortPasted("Company Name: Acme Sdn Bhd\nCourse: AI\nName: Tan Mei Ling")
      .people,
    [{ fullName: "Tan Mei Ling", icNumber: "", phone: "", email: "" }],
  );
  assert.deepEqual(sortPasted("Ok noted, will send tomorrow. Thanks"), {
    grantId: "",
    company: "",
    address: "",
    people: [],
  });
});

const person = (fullName: string, phone = "", email = "", icNumber = "") => ({
  fullName,
  icNumber,
  phone,
  email,
});

test("a real reply: company, address over three lines, numbered people", () => {
  assert.deepEqual(
    sortPasted(`Company Name : Contoh Industries Sdn Bhd
Address : No 12, Jalan Contoh 7, 
Taman Perindustrian Contoh, 
81800 Ulu Tiram, Johor

Participant’s Name :-
1)    Ong Ming Contoh
Email : ong_c@example.com
Phone No : 012-000 0200

2)    Yam Chee Contoh
Email : it@example.com
Phone No :  010-0006100`),
    {
      grantId: "",
      company: "Contoh Industries Sdn Bhd",
      address:
        "No 12, Jalan Contoh 7, Taman Perindustrian Contoh, 81800 Ulu Tiram, Johor",
      people: [
        person("Ong Ming Contoh", "012-000 0200", "ong_c@example.com"),
        person("Yam Chee Contoh", "010-0006100", "it@example.com"),
      ],
    },
  );
});

const two = [
  person("Tan Mei Ling", "012-345 6789", "mei@example.com", "900101-14-5678"),
  person("Lim Ah Beng", "013-456 7890", "lim@example.com", "880303-08-4321"),
];
const formats: Record<string, string> = {
  "numbered labels": `Participant 1: Tan Mei Ling
NRIC: 900101-14-5678
H/P: 012-345 6789
E-mail: mei@example.com
Participant 2: Lim Ah Beng
NRIC: 880303-08-4321
H/P: 013-456 7890
E-mail: lim@example.com`,
  "dashes for colons, extra fields": `Name (as per IC) - Tan Mei Ling
I/C No. - 900101-14-5678
Designation - HR Manager
Mobile No. - 012-345 6789
Email add - mei@example.com

Name (as per IC) - Lim Ah Beng
I/C No. - 880303-08-4321
Designation - Engineer
Mobile No. - 013-456 7890
Email add - lim@example.com`,
  "slashes on one line": `1) Tan Mei Ling / 900101-14-5678 / 012-345 6789 / mei@example.com
2) Lim Ah Beng / 880303-08-4321 / 013-456 7890 / lim@example.com`,
  "Chinese labels": `姓名：Tan Mei Ling
身份证号码：900101-14-5678
电话：012-345 6789
邮箱：mei@example.com
姓名：Lim Ah Beng
身份证号码：880303-08-4321
电话：013-456 7890
邮箱：lim@example.com`,
  "WhatsApp stars and brackets": `*Name:* Tan Mei Ling (900101-14-5678)
*Contact:* 012-345 6789
*Email:* <mei@example.com>
*Name:* Lim Ah Beng (880303-08-4321)
*Contact:* 013-456 7890
*Email:* <lim@example.com>`,
};
for (const [name, text] of Object.entries(formats))
  test(`other formats: ${name}`, () => {
    assert.deepEqual(sortPasted(text).people, two);
  });

test("a company without a label is known by Sdn Bhd", () => {
  const r = sortPasted("Contoh Tech (M) Sdn. Bhd.\nName: Tan Mei Ling");
  assert.equal(r.company, "Contoh Tech (M) Sdn. Bhd.");
  assert.deepEqual(r.people, [person("Tan Mei Ling")]);
});

test("a company is never a person: extra or hidden spaces, or only 'Name:' before it", () => {
  for (const label of [
    "Company name:",
    "Company  name:",
    "Company\u00a0name:",
    "Company \u00a0name:",
    "\u200eCompany \u200bname:",
    "Name:",
  ]) {
    const r = sortPasted(
      `${label} Contoh Bina Sdn Bhd\nName: Tan Mei Ling\ncontact: 012-345 6789`,
    );
    assert.equal(r.company, "Contoh Bina Sdn Bhd", label);
    assert.deepEqual(r.people, [person("Tan Mei Ling", "012-345 6789")], label);
  }
});

test("Sdn Bhd, Bhd or S/B always makes it the company, however it is written", () => {
  for (const [line, company] of [
    ["CONTOH BINA SDN.BHD.", "CONTOH BINA SDN.BHD."],
    // The registration number has a field of its own.
    ["Name: Contoh Bina Sdn Bhd (123456-X)", "Contoh Bina Sdn Bhd"],
    [
      "Name: Contoh Bina Sdn Bhd 202001012345",
      "Contoh Bina Sdn Bhd 202001012345",
    ],
    ["Name: Contoh Tech (M) Sdn Bhd", "Contoh Tech (M) Sdn Bhd"],
    ["Name: Contoh Bina Bhd", "Contoh Bina Bhd"],
    ["Contoh Bina S/B", "Contoh Bina S/B"],
    ["Customer: Contoh Bina Sdn Bhd", "Contoh Bina Sdn Bhd"],
    ["Contoh Bina, Sdn Bhd", "Contoh Bina Sdn Bhd"],
  ]) {
    const r = sortPasted(`${line}\nName: Tan Mei Ling\nPhone: 012-345 6789`);
    assert.equal(r.company, company);
    assert.deepEqual(r.people, [person("Tan Mei Ling", "012-345 6789")], line);
  }
});

test("a last word like Trading or Enterprise makes it the company, unless a clear one is there", () => {
  const rest = "\nName: Tan Mei Ling\nPhone: 012-345 6789";
  for (const [line, company] of [
    ["ABC Trading", "ABC Trading"],
    ["Name: ABC Trading", "ABC Trading"],
    ["Customer: Ah Seng Enterprise", "Ah Seng Enterprise"],
    ["name: contoh maju holdings", "contoh maju holdings"],
    ["Contoh Lim & Sons", "Contoh Lim & Sons"],
    ["大地贸易公司", "大地贸易公司"],
    // The clear one wins, wherever it is.
    ["ABC Trading\nContoh Bina Sdn Bhd", "Contoh Bina Sdn Bhd"],
    ["ABC Trading\nCompany: Contoh Bina", "Contoh Bina"],
    // Not companies here.
    ["HRD Corp", ""],
    ["Professional AI Engineering", ""],
    ["Human Resources", ""],
    ["Trading", ""],
  ]) {
    const r = sortPasted(line + rest);
    assert.equal(r.company, company, line);
    assert.deepEqual(r.people, [person("Tan Mei Ling", "012-345 6789")], line);
  }
  const both = sortPasted(
    "Name: Tan Mei Ling (ABC Trading)\nPhone: 012-345 6789",
  );
  assert.equal(both.company, "ABC Trading");
  assert.deepEqual(both.people, [person("Tan Mei Ling", "012-345 6789")]);
});

test("a person written with their company: both are kept", () => {
  for (const line of [
    "Name: Tan Mei Ling (Contoh Sdn Bhd)",
    "Name: Tan Mei Ling - Contoh Sdn Bhd",
    "Name: Tan Mei Ling, Contoh Sdn Bhd",
  ]) {
    const r = sortPasted(`${line}\nPhone: 012-345 6789`);
    assert.equal(r.company, "Contoh Sdn Bhd", line);
    assert.deepEqual(r.people, [person("Tan Mei Ling", "012-345 6789")], line);
  }
});

test("an address stops at the next label, even without a blank line", () => {
  const r = sortPasted(
    "Address: 5, Jalan Satu\n50000 KL\nName: Tan Mei Ling\nPhone: 012-345 6789",
  );
  assert.equal(r.address, "5, Jalan Satu, 50000 KL");
  assert.deepEqual(r.people, [person("Tan Mei Ling", "012-345 6789")]);
});

test("the same name, whatever its capitals and spaces", () => {
  assert.equal(sameName("TAN  Mei-Ling", "Tan Mei Ling"), true);
  assert.equal(sameName("Tan Mei Ling", "Tan Mei Lin"), false);
  // A name the viewer may not see, or none at all, matches nobody.
  assert.equal(sameName(null, "Tan Mei Ling"), false);
  assert.equal(sameName("", ""), false);
});

const goh = {
  ...person("Ms. Goh", "07-000 1234", "admin@example.com"),
  pic: true,
};
const list = `Participants:
1) Tan Mei Ling
IC: 900101-14-5678
Phone: 012-345 6789
Email: mei@example.com
2) Lim Ah Beng
IC: 880303-08-4321
Phone: 013-456 7890
Email: lim@example.com`;
for (const [name, text] of Object.entries({
  "one line": `PIC: Ms. Goh, 07-000 1234, admin@example.com\n\n${list}`,
  "own labels": `PIC Name: Ms. Goh\nPIC Contact No: 07-000 1234\nPIC Email: admin@example.com\n${list}`,
  "a heading": `Person in charge:\nName: Ms. Goh\nPhone: 07-000 1234\nEmail: admin@example.com\n\n${list}`,
  "a heading, plain name": `Contact Person\nMs. Goh\nPhone: 07-000 1234\nEmail: admin@example.com\n\n${list}`,
}))
  test(`the PIC is marked, the participants are not: ${name}`, () => {
    assert.deepEqual(sortPasted(text).people, [goh, ...two]);
  });

test("a PIC named after the participants; a PIC alone is the participant", () => {
  assert.deepEqual(
    sortPasted(
      `${list}\n\nPIC: Ms. Goh\nPhone: 07-000 1234\nEmail: admin@example.com`,
    ).people,
    [...two, goh],
  );
  assert.deepEqual(
    sortPasted("Contact person: Tan Mei Ling\nPhone: 012-345 6789").people,
    [person("Tan Mei Ling", "012-345 6789")],
  );
});

test("an IC with dashes or spaces, even with a mistyped date", () => {
  const ic = (written: string) =>
    sortPasted(`Abu ${written} abu@example.com`).people;
  for (const written of [
    "900101-14-5678",
    "900101 14 5678",
    "900101 - 14 - 5678",
    "999998-10-1012",
  ])
    assert.deepEqual(ic(written), [
      person("Abu", "", "abu@example.com", written),
    ]);
});

test("an address without a label never becomes the next person's name", () => {
  assert.deepEqual(
    sortPasted(
      "12,jln123,999,kl\n\nabu fff@example.com 999998-10-1012\nsiti s@example.com 020201101013\n0123654798",
    ).people,
    [
      person("abu", "", "fff@example.com", "999998-10-1012"),
      person("siti", "0123654798", "s@example.com", "020201101013"),
    ],
  );
  // A number nobody can read leaves the name empty, not someone else's.
  assert.equal(
    sortPasted("5, jln satu, kl\nabu fff@example.com 99-1").people[0].fullName,
    "abu",
  );
});

test("the website form's list, as our own email shows it", () => {
  assert.deepEqual(
    sortPasted(`HRDC quotation request
Pax: 2
Participants:
1. Tan Mei Ling · IC 900101-14-5678 · HR Manager · mei@example.com · 012-345 6789
2. Lim Ah Beng · IC 880303-08-4321 · Engineer · lim@example.com · 013-456 7890`)
      .people,
    two,
  );
});

test("a row is the deal's contact only when the name matches too", () => {
  const contact = {
    name: "Siti Aminah",
    email: "hr@abc.com",
    phone: "+60123456789",
  };
  const row = { fullName: "", icNumber: "", phone: "", email: "" };
  const match = (p: Partial<typeof row>) =>
    contactMatch({ ...row, ...p }, contact);
  assert.equal(
    match({ fullName: "SITI AMINAH", phone: "012-345 6789" }),
    "same",
  );
  assert.equal(match({ fullName: "Siti Aminah", email: "HR@abc.com" }), "same");
  // The office's shared phone or email: staff decide.
  assert.equal(match({ fullName: "Ali", phone: "012-345 6789" }), "maybe");
  assert.equal(match({ fullName: "Ali", email: "hr@abc.com" }), "maybe");
  assert.equal(match({ fullName: "Ali", email: "ali@abc.com" }), null);
  // "-" is not a phone number, so it matches nobody.
  assert.equal(
    contactMatch(
      { ...row, fullName: "Ali", phone: "-" },
      { ...contact, phone: null },
    ),
    null,
  );
});

test("the website form's details replace the old ones on the same person", () => {
  const old = {
    fullName: "Siti A",
    preferredName: null,
    email: "siti@old.com",
    phone: "+60123456789",
    icNumber: null,
    jobTitle: null,
  };
  const form = {
    fullName: "Siti Aminah binti Ali",
    icNumber: "900101145678",
    phone: "0123456789",
    email: "siti@abc.com",
    jobTitle: "COO",
  };
  // The same phone, written another way, is left alone.
  assert.deepEqual(newerDetails(form, old), {
    fullName: "Siti Aminah binti Ali",
    preferredName: "Siti A",
    email: "siti@abc.com",
    icNumber: "900101145678",
    jobTitle: "COO",
  });
  // Blanks never wipe what we have, and a name they go by is kept.
  assert.deepEqual(
    newerDetails(
      { ...form, email: "", phone: "", icNumber: "", jobTitle: "" },
      { ...old, preferredName: "Siti" },
    ),
    { fullName: "Siti Aminah binti Ali" },
  );
  // The same name or email typed another way is not a change.
  assert.deepEqual(
    newerDetails(
      { ...old, fullName: "SITI  A", email: "Siti@ABC.com" },
      { ...old, fullName: "Siti A", email: "siti@abc.com" },
    ),
    {},
  );
  // Saved once, there is nothing more to change.
  assert.deepEqual(
    newerDetails(form, { ...form, preferredName: "Siti A" }),
    {},
  );
});

test("next step: the website form is checked first; otherwise the email asks", () => {
  const none = Array(8).fill(false) as boolean[];
  const at = (done: number[], o = {}) =>
    nextHrdcStep(
      none.map((_, i) => done.includes(i)),
      {
        closed: false,
        formWaiting: false,
        company: false,
        emailed: false,
        applied: false,
        ...o,
      },
    );
  assert.equal(at([]), 0);
  // The company is saved in step 1, then the people.
  assert.equal(at([], { formWaiting: true, company: false }), 0);
  assert.equal(at([], { formWaiting: true, company: true }), 1);
  assert.equal(at([0]), 2); // nobody given yet: quotation, then the email asks
  assert.equal(at([0, 2]), 3);
  assert.equal(at([0, 2, 3], { emailed: true, applied: true }), 1);
  assert.equal(at([0, 1], { applied: true }), 4); // quoted outside the CRM
  assert.equal(at([0], { applied: true }), 1); // and nobody given yet
  assert.equal(at([0], { closed: true, formWaiting: true }), -1);
});

test("same person or not: what matches, and what it means", () => {
  const form = {
    fullName: "Lee Wei",
    icNumber: "900101-14-5678",
    phone: "012-345 6789",
    email: "HR@abc.com",
  };
  const old = {
    fullName: "Jason Lee",
    icNumber: null,
    phone: "+60123456789",
    email: "hr@abc.com",
  };
  const c = comparePerson(form, old);
  assert.deepEqual([c.email, c.phone, c.icNumber], ["same", "same", "unknown"]);
  assert.match(c.advice, /probably the same person/);
  // The IC number settles it, whatever else matches.
  assert.match(
    comparePerson(form, { ...old, phone: null, icNumber: "900101145678" })
      .advice,
    /^Same IC number/,
  );
  const other = comparePerson(form, { ...old, icNumber: "850101145678" });
  assert.equal(other.icNumber, "different");
  assert.match(other.advice, /another person/);
  // One shared detail is often the office's.
  assert.match(
    comparePerson(form, { ...old, phone: "+60199999999" }).advice,
    /^Only the email matches/,
  );
  assert.match(
    comparePerson(form, { ...old, email: null }).advice,
    /^Only the phone matches/,
  );
  // Found by name alone, after a save whose answer was lost.
  assert.match(
    comparePerson(form, { ...old, email: null, phone: null }).advice,
    /^Only the name matches/,
  );
});

const inCrm = {
  fullName: "Lee Wei",
  preferredName: null,
  email: null,
  phone: "0123456789",
  icNumber: null,
  jobTitle: "Clerk",
};
const given = {
  fullName: "Lee Wei",
  icNumber: "",
  phone: "0123456789",
  email: "office@abc.com",
};

test("saving a person again never brings back the detail they were added without", () => {
  assert.deepEqual(personChange({ ...given, without: ["email"] }, inCrm), {
    patch: {},
  });
  // Added by this row: a corrected name is not one they went by.
  assert.deepEqual(
    personChange(
      { ...given, fullName: "Lee Wei Ming", without: ["email"], created: true },
      inCrm,
    ),
    { patch: { fullName: "Lee Wei Ming" } },
  );
});

test("details nobody has checked only fill blanks", () => {
  const row = { ...given, phone: "0199999999", jobTitle: "Director" };
  assert.deepEqual(personChange(row, inCrm, true), {
    patch: { email: "office@abc.com" },
  });
  assert.deepEqual(personChange(row, inCrm), {
    patch: {
      email: "office@abc.com",
      phone: "0199999999",
      jobTitle: "Director",
    },
  });
});

test("two different IC numbers stop the save; the same one typed another way doesn't", () => {
  const old = { ...inCrm, icNumber: "A1234567" };
  assert.ok("error" in personChange({ ...given, icNumber: "B7654321" }, old));
  assert.ok("patch" in personChange({ ...given, icNumber: "a 1234567" }, old));
});

test("editing a row's email or phone asks again, but keeps a person it already added", () => {
  const row = {
    personId: "p1",
    existing: { id: "p1", fullName: "Lee" },
    without: ["email", "phone"] as ("email" | "phone")[],
  };
  assert.deepEqual(editRow(row, "phone", "0111"), {
    phone: "0111",
    error: null,
    fix: undefined,
    existing: null,
    joined: undefined,
    notThem: undefined,
    // Asked again with everything the row shows, or they could be added twice.
    without: undefined,
    personId: null,
  });
  const added = editRow(
    { ...row, personId: "p2", created: true },
    "email",
    "a@b.my",
  );
  assert.equal(added.personId, "p2");
  assert.deepEqual(added.without, ["phone"]);
  assert.deepEqual(editRow(row, "fullName", "Lee"), {
    fullName: "Lee",
    error: null,
    fix: undefined,
  });
});

test("how many are coming fills the headcount, not the address or a name", () => {
  const sorted = sortPasted(`Company Name: Contoh Lee Sdn Bhd
Company Address: 1, Jalan Contoh 5,
81200 Johor Bahru
Number of participants: 2
PIC contact number : +60123456789
PIC email address: jo@example.com`);
  assert.equal(sorted.headcount, "2");
  assert.equal(sorted.address, "1, Jalan Contoh 5, 81200 Johor Bahru");
  assert.equal(sorted.people.length, 1);
  assert.equal(sorted.people[0].email, "jo@example.com");
  for (const line of ["No. of pax: 12", "Pax: 12 pax", "Participants: 12"]) {
    const s = sortPasted(line);
    assert.equal(s.headcount, "12", line);
    assert.equal(s.people.length, 0, line);
  }
  // A name after the same word is still a person.
  const named = sortPasted("Participant: Tan Mei Ling, mei@example.com");
  assert.equal(named.headcount, undefined);
  assert.equal(named.people[0].fullName, "Tan Mei Ling");
});

test("a numbered list with Email and Mobile lines, as Daphne gets them", () => {
  const { people } = sortPasted(`Below are the details of all 3 participants:

1. Tan Mei Ling
Email: mei@example.com
Mobile: 012-345 6789

2. Lim Ah Beng
Email: beng_01@example.com
Mobile: 011-5555 2140

3. Ali bin Hassan
Email: ali@example.com
Mobile: 011-1234 5678

Kindly confirm receipt of our payment.`);
  assert.deepEqual(
    people.map((p) => [p.fullName, p.email, p.phone]),
    [
      ["Tan Mei Ling", "mei@example.com", "012-345 6789"],
      ["Lim Ah Beng", "beng_01@example.com", "011-5555 2140"],
      ["Ali bin Hassan", "ali@example.com", "011-1234 5678"],
    ],
  );
});

test("only a plain number of participants is the headcount", () => {
  const people = (t: string) => sortPasted(t).people.map((p) => p.fullName);
  // The label on its own line, then the list: nobody is lost.
  assert.deepEqual(
    people(
      "No. of participants:\nTan Mei Ling 012-3456789\nLim Ah Kow 012-3456780",
    ),
    ["Tan Mei Ling", "Lim Ah Kow"],
  );
  for (const label of ["No. of staff:", "Number of employees:"])
    assert.deepEqual(
      people(`${label}\nTan Mei Ling 012-3456789\nLim Ah Kow 012-3456780`),
      ["Tan Mei Ling", "Lim Ah Kow"],
      label,
    );
  assert.deepEqual(people("No of pax:\nTan Mei Ling\n012-3456789"), [
    "Tan Mei Ling",
  ]);
  for (const [text, headcount] of [
    ["No of pax:\n12", "12"],
    ["Number of participants: 2 (two)", "2"],
    ["人数：3人", "3"],
    ["Number of employees: 250\nNumber of participants: 2", "2"],
    ["Number of participants: 1,200", undefined],
    ["Number of participants: 10-15", undefined],
  ] as const)
    assert.equal(sortPasted(text).headcount, headcount, text);
});

test("the company's own details are the company's, wherever they are written", () => {
  const list = ["Tan Wei Sample", "Lim Mei Sample", "Ooi Xin Sample"]
    .map(
      (n, i) =>
        `${i + 1}. ${n}\nEmail: p${i + 1}@example.com\nMobile: 012-558 100${i + 1}`,
    )
    .join("\n\n");
  const intro =
    "Hi Daphne,\n\nBelow are the details of all 3 participants:\n\n";
  const labelled = `Company Name: Contoh Case Sdn Bhd
Registration No: 202601012345 (1234567-X)
Company Address: 12, Jalan Contoh 3,
81200 Johor Bahru
Company Email: accounts@contoh.example.com
Company Phone: 07-555 1234`;
  const plain = `Contoh Case Sdn Bhd (1234567-X)
12, Jalan Contoh 3,
81200 Johor Bahru
Tel: 07-555 1234
Email: accounts@contoh.example.com`;
  const short = labelled
    .replace("Company Email", "Email")
    .replace("Company Phone", "Contact No");
  for (const company of [labelled, plain, short, `Hi Daphne,\n${short}`])
    for (const text of [
      `${company}\n\n${intro}${list}`,
      `${intro}${list}\n\n${company}\n\nThank you.`,
      `${company}\n${list}`,
    ]) {
      const s = sortPasted(text);
      assert.deepEqual(
        s.people.map((p) => [p.fullName, p.email, p.phone]),
        [
          ["Tan Wei Sample", "p1@example.com", "012-558 1001"],
          ["Lim Mei Sample", "p2@example.com", "012-558 1002"],
          ["Ooi Xin Sample", "p3@example.com", "012-558 1003"],
        ],
        text,
      );
      assert.equal(s.company, "Contoh Case Sdn Bhd", text);
      assert.equal(s.address, "12, Jalan Contoh 3, 81200 Johor Bahru", text);
      assert.equal(s.companyEmail, "accounts@contoh.example.com", text);
      assert.match(s.registrationNo ?? "", /1234567-X/, text);
    }

  // A person's own form that also names their company stays the person's.
  for (const text of [
    "Tan Mei Ling\nCompany: Contoh Sdn Bhd\nEmail: mei@example.com\nPhone: 012-345 6789",
    "Name: Tan Mei Ling\nCompany: Contoh Sdn Bhd\nEmail: mei@example.com\nPhone: 012-345 6789",
    "Company: Contoh Sdn Bhd\nEmail: mei@example.com\nName: Tan Mei Ling\nPhone: 012-345 6789",
  ]) {
    const s = sortPasted(text);
    assert.equal(s.people.length, 1, text);
    assert.equal(s.people[0].email, "mei@example.com", text);
    assert.equal(s.people[0].phone, "012-345 6789", text);
    assert.equal(s.companyEmail, undefined, text);
  }
  // Nobody else in the message: whoever answers there is still the contact.
  const only = sortPasted("Company: Contoh Sdn Bhd\nEmail: hr@example.com");
  assert.equal(only.people[0].email, "hr@example.com");
});

// [text, people as "name|email|phone", company email, address]
const kept: [string, string, string[], string?, string?][] = [
  [
    "a list right under an address with no label",
    "Contoh Sdn Bhd\n12 Jalan Contoh, 50000 Kuala Lumpur\n1. Tan Mei Ling 012-3456789\n2. Lim Ah Kow 012-3456780",
    ["Tan Mei Ling||012-3456789", "Lim Ah Kow||012-3456780"],
    undefined,
    "12 Jalan Contoh, 50000 Kuala Lumpur",
  ],
  [
    "names and emails right under an address",
    "Contoh Sdn Bhd\n12 Jalan Contoh, 50000 Kuala Lumpur\nTan Mei Ling\nmei@example.com\nLim Ah Kow\nlim@example.com",
    ["Tan Mei Ling|mei@example.com|", "Lim Ah Kow|lim@example.com|"],
    undefined,
    "12 Jalan Contoh, 50000 Kuala Lumpur",
  ],
  ...[
    "1 day AI Level 2 course",
    "2 pax for Level 1",
    "12 Jan 2027 Suite A",
    "12345 grant approved",
  ].map((line): [string, string, string[], string?, string?] => [
    `not an address: ${line}`,
    `Contoh Sdn Bhd\n${line}\nTan Mei Ling\nmei@example.com`,
    ["Tan Mei Ling|mei@example.com|"],
    undefined,
    "",
  ]),
  [
    "people without names",
    "Company: Contoh Sdn Bhd\nmei@example.com 012-3456789\nlim@example.com 012-3456780",
    ["|mei@example.com|012-3456789", "|lim@example.com|012-3456780"],
  ],
  [
    "three emails under a company",
    "Company: Contoh Sdn Bhd\na@example.com\nb@example.com\nc@example.com",
    ["|a@example.com|", "|b@example.com|", "|c@example.com|"],
  ],
  [
    "a table row without a name",
    "Tan Mei Ling\tmei@example.com\t012-3456789\tContoh Sdn Bhd\n\tlim@example.com\t012-3456780\tContoh Sdn Bhd",
    [
      "Tan Mei Ling|mei@example.com|012-3456789",
      "|lim@example.com|012-3456780",
    ],
  ],
  [
    "a person's work email, labelled as the company's",
    "Name: Tan Mei Ling\nIC: 900101-10-1234\nCompany: Contoh Sdn Bhd\nCompany Email: mei@example.com\nCompany Phone: 012-3456789",
    ["Tan Mei Ling|mei@example.com|012-3456789"],
  ],
  [
    "two people with a work email each",
    "Name: Tan Mei Ling\nCompany: Contoh Sdn Bhd\nCompany Email: mei@example.com\n\nName: Lim Ah Kow\nCompany: Contoh Sdn Bhd\nCompany Email: lim@example.com",
    ["Tan Mei Ling|mei@example.com|", "Lim Ah Kow|lim@example.com|"],
  ],
  [
    "a person's email after the office phone",
    "Name: Tan Mei Ling\nPhone: 012-3456789\nCompany: Contoh Sdn Bhd\nPhone: 03-55551234\nEmail: mei@example.com",
    ["Tan Mei Ling|mei@example.com|012-3456789"],
  ],
  [
    "company details, then a labelled name with their own",
    "Company: Contoh Sdn Bhd\nEmail: accounts@example.com\nPhone: 03-55551234\nName: Tan Mei Ling\nPhone: 012-3456789\nEmail: mei@example.com",
    ["Tan Mei Ling|mei@example.com|012-3456789"],
    "accounts@example.com",
  ],
  [
    "the only person has no other details",
    "Company: Contoh Sdn Bhd\nEmail: mei@example.com\nPhone: 012-3456789\n\nName: Tan Mei Ling\nIC: 900101-10-1234",
    ["Tan Mei Ling|mei@example.com|012-3456789"],
  ],
  [
    "a PIC under the company's details",
    "Company: Contoh Sdn Bhd\nBilling Email: accounts@example.com\n\nPIC: Tan Mei Ling\nEmail: mei@example.com\nPhone: 012-3456789",
    ["Tan Mei Ling|mei@example.com|012-3456789"],
    "accounts@example.com",
  ],
  [
    "only an email and a greeting",
    "Contoh Sdn Bhd\nDear Lim\nEmail: x@example.com",
    ["|x@example.com|"],
  ],
  [
    "a company signature under the list is nobody's",
    "1. Tan Mei Ling\np1@example.com\n\n2. Lim Ah Kow\np2@example.com\n\nCompany: Contoh Sdn Bhd\nEmail: acc@example.com\nPhone: 03-55551234",
    ["Tan Mei Ling|p1@example.com|", "Lim Ah Kow|p2@example.com|"],
    "acc@example.com",
  ],
  [
    "a signature under names and ICs",
    "1. Tan Mei Ling\n900101-10-1234\n\n2. Lim Ah Kow\n900202-10-1234\n\nCompany: Contoh Sdn Bhd\nEmail: acc@example.com\nPhone: 03-55551234",
    ["Tan Mei Ling||", "Lim Ah Kow||"],
    "acc@example.com",
  ],
  [
    "a signature under one person who has an email",
    "Name: Tan Mei Ling\nEmail: mei@example.com\n\nCompany: Contoh Sdn Bhd\nEmail: acc@example.com\nPhone: 03-55551234",
    ["Tan Mei Ling|mei@example.com|"],
    "acc@example.com",
  ],
  [
    "one person's email after a gap and the company",
    "Name: Tan Mei Ling\nPhone: 012-3456789\n\nCompany: Contoh Sdn Bhd\nEmail: mei@example.com",
    ["Tan Mei Ling|mei@example.com|012-3456789"],
  ],
  [
    "two people, each with a gap before the company",
    "Name: Tan Mei Ling\nPhone: 012-3456789\n\nCompany: Contoh Sdn Bhd\nEmail: mei@example.com\n\nName: Lim Ah Kow\nPhone: 012-3456780\n\nCompany: Contoh Sdn Bhd\nEmail: lim@example.com",
    [
      "Tan Mei Ling|mei@example.com|012-3456789",
      "Lim Ah Kow|lim@example.com|012-3456780",
    ],
  ],
  [
    "the company in brackets after each name",
    "Tan Mei Ling (Contoh Sdn Bhd)\nPhone: 012-3456789\n\nLim Ah Kow (Contoh Sdn Bhd)\nPhone: 012-3456780",
    ["Tan Mei Ling||012-3456789", "Lim Ah Kow||012-3456780"],
  ],
  [
    "details above each name",
    "Contoh Sdn Bhd\nmei@example.com\n012-3456789\nTan Mei Ling\n900101-10-1234\nlim@example.com\n013-3456780\nLim Ah Kow\n900202-10-1234",
    [
      "Tan Mei Ling|mei@example.com|012-3456789",
      "Lim Ah Kow|lim@example.com|013-3456780",
    ],
  ],
  [
    "the company's details, then names with their own",
    "Contoh Sdn Bhd\nacc@example.com\nTan Mei Ling 900101-10-1234\nLim Ah Kow 900202-10-1234",
    ["Tan Mei Ling||", "Lim Ah Kow||"],
    "acc@example.com",
  ],
  [
    "a second person known only by IC",
    "Tan Mei Ling\n900101-10-1234\nContoh Sdn Bhd\n900202-10-1234\n012-3456780",
    ["Tan Mei Ling||", "||012-3456780"],
  ],
  [
    "a name after an address that ends in a comma",
    "Contoh Sdn Bhd\n12 Jalan Contoh, 50000 Kuala Lumpur,\nTan Mei Ling\nmei@example.com\nLim Ah Kow\nlim@example.com",
    ["Tan Mei Ling|mei@example.com|", "Lim Ah Kow|lim@example.com|"],
    undefined,
    "12 Jalan Contoh, 50000 Kuala Lumpur",
  ],
  [
    "the office's email and phone right under one person",
    "Name: Tan Mei Ling\nEmail: mei@example.com\nCompany: Contoh Sdn Bhd\nEmail: acc@example.com\nPhone: 03-55551234",
    ["Tan Mei Ling|mei@example.com|"],
    "acc@example.com",
  ],
  [
    "name, company and phone on one line",
    "1. Tan Mei Ling (Contoh Sdn Bhd) 012-3456789\n2. Lim Ah Kow (Contoh Sdn Bhd) lim@example.com",
    ["Tan Mei Ling||012-3456789", "Lim Ah Kow|lim@example.com|"],
  ],
  [
    "a venue is not the company's address",
    "Contoh Sdn Bhd\nVenue: 12 Jalan Contoh\n1. Tan Mei Ling 012-3456789",
    ["Tan Mei Ling||012-3456789"],
    undefined,
    "",
  ],
];
for (const [name, text, people, companyEmail, address] of kept)
  test(`nobody and nothing is lost: ${name}`, () => {
    const s = sortPasted(text);
    assert.deepEqual(
      s.people.map((p) => `${p.fullName}|${p.email}|${p.phone}`),
      people,
    );
    assert.equal(s.companyEmail, companyEmail);
    if (address !== undefined) assert.equal(s.address, address);
    // Every email and phone in the text is somewhere in the answer.
    const all = JSON.stringify(s);
    for (const [v] of text.matchAll(/\S+@\S+|\b0\d[\d-]{7,}/g))
      assert.ok(all.includes(v), v);
  });

test("only a registration number is one", () => {
  const reg = (v: string) =>
    sortPasted(`Company: Contoh Sdn Bhd\nRegistration: ${v}`).registrationNo;
  assert.equal(reg("20 Jan 2027"), undefined);
  assert.equal(reg("202601012345 (1234567-X)"), "202601012345 (1234567-X)");
  assert.equal(reg("1234567-X"), "1234567-X");
  assert.equal(reg("LLP0012345-LGN"), "LLP0012345-LGN");
});

test("a name with digits and a bad email stay in the list, marked", () => {
  const text =
    "1. Fake Person2\nEmail: a@example.test\nMobile: 012-345 6789\n\n2. Ana Bee\nEmail: bad-email\nMobile: 013-111 2222";
  const rows = flagUnclear(text, sortPasted(text).people);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].fullName, "Fake Person2");
  assert.match(rows[0].fix ?? "", /digits/);
  assert.equal(rows[1].email, "");
  assert.match(rows[1].fix ?? "", /bad-email/);
  // A clean paste is not marked.
  const clean = "1. Ana Bee\nEmail: ana@example.test";
  assert.equal(flagUnclear(clean, sortPasted(clean).people)[0].fix, undefined);
});
