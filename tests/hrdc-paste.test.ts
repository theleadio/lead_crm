// The paste box on an HRDC deal: a customer's reply sorted into people.
import { test } from "node:test";
import assert from "node:assert/strict";
import { sortPasted } from "../lib/deals/hrdc-paste.ts";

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
    { grantId: "HRD/2026/0398", people: [mei] },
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
    people: [],
  });
});
