import { test } from "node:test";
import assert from "node:assert/strict";
import { fullPageCode } from "../../lib/sales/sites/embed.ts";
import { createHash } from "node:crypto";
import {
  AUTO_HEIGHT,
  withAutoHeight,
} from "../../lib/sales/sites/render/auto-height.ts";
import { renderPageHtml } from "../../lib/sales/sites/render/html.ts";
import { csp } from "../../lib/sales/sites/serve.ts";
import { parsePage } from "../../lib/sales/sites/tree-server.ts";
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

test("draft preview: a fit-to-content block carries the one script the page policy allows", () => {
  const r = parsePage(
    pageOf(
      el(
        "embed",
        {
          mode: "html",
          url: "",
          html: "<p>x</p>",
          height: 480,
          title: "t",
          auto: true,
        },
        "e_a",
      ),
    ),
  );
  assert.ok(r.ok);
  const html = renderPageHtml(r.page, { pageId: "p1", steps: [], draft: true });
  assert.ok(html.includes("lpHeight"));
  const hash = createHash("sha256").update(AUTO_HEIGHT).digest("base64");
  assert.ok(csp("n").includes(`'sha256-${hash}'`));
  assert.ok(
    withAutoHeight("<p>x</p>").endsWith(`<script>${AUTO_HEIGHT}</script>`),
  );
});
