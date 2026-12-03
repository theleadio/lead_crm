import { test } from "node:test";
import assert from "node:assert/strict";
import { fullPageCode } from "../../lib/sales/sites/embed.ts";
import { el, pageOf } from "./sites-fixtures.ts";

test("only an HTML block marked whole page becomes the page", () => {
  const embed = (props: Record<string, unknown>) =>
    fullPageCode(
      pageOf(
        el(
          "embed",
          {
            mode: "html",
            url: "",
            html: "<p>x</p>",
            height: 480,
            title: "t",
            ...props,
          },
          "e_e",
        ),
      ),
    );
  assert.equal(embed({ full: true }), "<p>x</p>");
  assert.equal(embed({}), null);
  assert.equal(embed({ full: true, mode: "url" }), null);
  assert.equal(embed({ full: true, html: "  " }), null);
});
