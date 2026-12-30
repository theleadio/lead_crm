import test from "node:test";
import assert from "node:assert/strict";
import { standardUnitSen } from "../lib/quotations/price.ts";

test("certification group price, with no pax limit", () => {
  const cert = { track: "certification", nameEn: "AI Full-Stack" };
  assert.deepEqual(
    [1, 2, 3, 40].map((n) => standardUnitSen(cert, 348_000, n)),
    [348_000, 338_000, 328_000, 328_000],
  );
});

test("Mastery and other classes charge the class price each", () => {
  const mastery = { track: "mastery", nameEn: "Claude AI Mastery" };
  assert.equal(standardUnitSen(mastery, 78_000, 30), 78_000);
  assert.equal(standardUnitSen({ track: "workshop" }, 38_000, 5), 38_000);
});
