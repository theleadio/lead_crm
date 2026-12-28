import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// 28 Dec 2026: /payments showed "This page couldn't load" whenever the "New
// since your last visit" box had rows. That box shows the payment table
// without a sort link builder, and the headings called it anyway
// ("TypeError: f is not a function").
test("a sortable heading without a link builder is a plain heading", () => {
  const src = readFileSync("app/(app)/(crm)/sort-th.tsx", "utf8");
  assert.match(src, /hrefFor\?: \(sort: string\) => string/);
  assert.match(
    src,
    /if \(!hrefFor\) \{\s*return <th className=\{className\}>\{label\}<\/th>;/,
  );
});
test("no page forces a missing sort link builder with !", () => {
  for (const f of [
    "payments/page.tsx",
    "email/page.tsx",
    "automations/page.tsx",
  ]) {
    const src = readFileSync(`app/(app)/(crm)/${f}`, "utf8");
    assert.doesNotMatch(src, /hrefFor=\{[^}]*!\}/, f);
  }
});
