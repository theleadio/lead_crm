// thelead.io reaches the CRM through /api/website/*, a second set of routes
// beside /api/site/*. On 29 Dec a new checkout field reached only the first
// set, so the live page lost the pax rules and the company details. These keep
// the two in step.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { classFacts } from "../lib/sales/sites/class-facts.ts";

const route = (p: string) =>
  readFileSync(new URL(`../app/api/${p}/route.ts`, import.meta.url), "utf8");

// The fields a route hands to submitOrder from the visitor's body.
const bodyFields = (src: string) =>
  [...src.matchAll(/^ {6}(\w+): .*\bb\.\w+/gm)].map((m) => m[1]).sort();

test("both order routes pass the same visitor fields to submitOrder", () => {
  const site = bodyFields(route("site/checkout"));
  assert.ok(site.includes("billing") && site.includes("attending"));
  assert.deepEqual(bodyFields(route("website/checkout")), site);
});

test("both class routes answer with the shared class facts", () => {
  for (const p of ["site/class/[code]", "website/class/[code]"])
    assert.match(route(p), /classFacts\(c,/, p);
  const facts = classFacts(
    {
      code: "c",
      courseName: "课",
      courseNameEn: "AI Full-Stack Building Certification",
      track: "certification",
      language: "zh",
      mode: "in_person",
      venueName: "AI365 Hub",
      city: "KL",
      startDate: "2027-03-17",
      endDate: "2027-03-18",
      priceMyr: "3480.00",
      seatsLabel: "available",
    },
    29,
  );
  assert.deepEqual(facts.paxRule, { maxPax: 3, offMyr: [0, 100, 200] });
  assert.equal(facts.venue, "AI365 Hub");
});
