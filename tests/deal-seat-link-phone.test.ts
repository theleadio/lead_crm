import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// 28 Dec 2026 full test: staff could not get from a deal to its seat, and the
// Deals board made the whole page scroll sideways on a phone.
test("an individual deal's Enrolments row links to the seat", () => {
  const src = readFileSync(
    "app/(app)/(crm)/deals/[id]/deal-detail.tsx",
    "utf8",
  );
  assert.match(src, /href=\{`\/enrolments\/\$\{e\.id\}`\}/);
});
test("the Deals board scroller clips its hidden labels (relative)", () => {
  const src = readFileSync("app/(app)/(crm)/deals/deals-board.tsx", "utf8");
  assert.match(
    src,
    /className="relative grid auto-cols-fr grid-flow-col[^"]*overflow-x-auto/,
  );
});
