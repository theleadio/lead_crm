import { test } from "node:test";
import assert from "node:assert/strict";
import { renderDocument } from "../../lib/sales/sites/serve.ts";

const site = {
  language: "en" as const,
  settings: {
    pixels: {},
    capi: false,
    paymentMode: "test" as const,
    seo: {
      title: "AI Course",
      description: "Learn AI",
      image: "https://thelead.io/a.png",
    },
  },
};
const doc = (pageKind: string) =>
  renderDocument(
    {
      html: "<p>x</p>",
      css: "",
      pageId: "p1",
      path: "/certifications/ai-course",
      pageKind,
    },
    site,
    "n",
  );

test("landing page: indexable, with canonical, og:url and twitter card", () => {
  const h = doc("page");
  assert.doesNotMatch(h, /name="robots"/);
  assert.match(
    h,
    /rel="canonical" href="https:\/\/[^"]+\/certifications\/ai-course\/"/,
  );
  assert.match(
    h,
    /property="og:url" content="https:\/\/[^"]+\/certifications\/ai-course\/"/,
  );
  assert.match(h, /property="og:type" content="website"/);
  assert.match(h, /name="twitter:card" content="summary_large_image"/);
});

test("payment and thank-you steps are noindex", () => {
  for (const k of ["checkout", "thank_you"])
    assert.match(doc(k), /name="robots" content="noindex"/);
});
