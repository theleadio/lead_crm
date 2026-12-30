import assert from "node:assert/strict";
import { it } from "node:test";
import { quotationFromPaste, splitAddress } from "../lib/quotations/paste.ts";

it("a full message fills the company, contact, pax and names", () => {
  const { values, notes } =
    quotationFromPaste(`Company Name: Contoh Maju Sdn Bhd
Company Registration No: 201901000001
TIN: C 2012345670
Address: 12, Jalan Contoh 3, Taman Ujian, 47301 Petaling Jaya, Selangor, Malaysia.
Billing email: accounts@contoh.test
PIC: Siti Sample, 012-3456789, siti@contoh.test
Participants:
1. Aina Sample, aina@contoh.test, 013-1111111
2. Ben Sample, ben@contoh.test, 014-2222222`);
  assert.deepEqual(
    [
      values.companyName,
      values.registrationNo,
      values.tin,
      values.street,
      values.postcode,
      values.city,
      values.state,
      values.billingEmail,
      values.contactName,
      values.contactEmail,
      values.pax,
      values.fullName_0,
      values.email_1,
    ],
    [
      "Contoh Maju Sdn Bhd",
      "201901000001",
      "C2012345670",
      "12, Jalan Contoh 3, Taman Ujian",
      "47301",
      "Petaling Jaya",
      "Selangor",
      "accounts@contoh.test",
      "Siti Sample",
      "siti@contoh.test",
      "2",
      "Aina Sample",
      "ben@contoh.test",
    ],
  );
  assert.deepEqual(notes, []);
});

it("what is not clearly said stays empty", () => {
  const { values, notes } = quotationFromPaste(
    "Hi, how much for your AI class?\nName: Ali Sample\nEmail: ali@contoh.test",
  );
  assert.deepEqual(
    [values.companyName, values.pax, values.billingEmail, values.street],
    ["", "", "", ""],
  );
  assert.match(notes.join(), /pax is not clear/i);
  // Two different counts: staff decide.
  assert.equal(quotationFromPaste("2 pax or 3 pax?").values.pax, "");
  assert.equal(quotationFromPaste("We are sending 3 pax").values.pax, "3");
});

it("a bracketed name is kept whole, and names short of the pax are left out", () => {
  const { values, notes } =
    quotationFromPaste(`Company: Energy Commission (Suruhanjaya Tenaga)
No. of participants: 3
PIC: Siti Sample, siti@contoh.test
1. Aina Sample, aina@contoh.test
2. Ben Sample, ben@contoh.test`);
  assert.equal(values.companyName, "Energy Commission (Suruhanjaya Tenaga)");
  assert.equal(values.pax, "3");
  assert.equal(values.fullName_0, undefined);
  assert.match(notes.join(), /2 names found, but pax is 3/);
});

it("the address is not repeated, and an odd one is left as written", () => {
  assert.deepEqual(splitAddress("1 Jalan Contoh, 50000 Kuala Lumpur."), {
    street: "1 Jalan Contoh",
    postcode: "50000",
    city: "Kuala Lumpur",
    state: "Kuala Lumpur",
  });
  assert.deepEqual(splitAddress("Lot 2, 43000 Kajang Selangor"), {
    street: "Lot 2",
    postcode: "43000",
    city: "Kajang",
    state: "Selangor",
  });
  // No state said: not guessed.
  assert.equal(splitAddress("Lot 2, 43000 Kajang").state, "");
  const odd = "Level 3, 50000 Kuala Lumpur, Block B, Tower 2";
  assert.deepEqual(splitAddress(odd), {
    street: odd,
    postcode: "50000",
    city: "",
    state: "",
  });
  assert.equal(splitAddress("No postcode here").street, "No postcode here");
});

it("a government body and its address are found without labels", () => {
  const { values } = quotationFromPaste(`Suruhanjaya Contoh (Energy Test)
No. 12, Jalan Contoh, Precinct 2, 62100 Putrajaya
Name: Anis Sample
Email: anis@contoh.test`);
  assert.deepEqual(
    [values.companyName, values.street, values.city, values.state],
    [
      "Suruhanjaya Contoh (Energy Test)",
      "No. 12, Jalan Contoh, Precinct 2",
      "Putrajaya",
      "Putrajaya",
    ],
  );
});

it("a company written into a sentence, Contact: and a line of names", () => {
  const { values, notes } = quotationFromPaste(
    [
      "Hi, we are Paste Works Sdn Bhd (SSM 202001012345).",
      "Address: 5 Jalan Ampang, 50450 Kuala Lumpur",
      "Contact: Jane Tan, jane@paste.test, 012-3456789",
      "Attendees: Ali Bin Abu, Bala Kumar, Chong Wei",
    ].join("\n"),
  );
  assert.deepEqual(
    [values.companyName, values.registrationNo, values.contactName, values.pax],
    ["Paste Works Sdn Bhd", "202001012345", "Jane Tan", "3"],
  );
  assert.match(notes.join(), /Attendees named: Ali Bin Abu, Bala Kumar/);
});

it("city and state are filled without a postcode only when plain", () => {
  assert.deepEqual(splitAddress("12 Jalan SS2/1, Petaling Jaya, Selangor"), {
    street: "12 Jalan SS2/1",
    postcode: "",
    city: "Petaling Jaya",
    state: "Selangor",
  });
  assert.equal(splitAddress("1 Jalan Contoh, Taman Jaya, Selangor").city, "");
  assert.equal(
    splitAddress("Lot 2, 47810 Petaling Jaya Selangor Darul Ehsan").state,
    "Selangor",
  );
});
