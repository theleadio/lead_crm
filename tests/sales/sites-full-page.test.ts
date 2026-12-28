import { test } from "node:test";
import assert from "node:assert/strict";
import {
  CARRY_CLASS,
  fullPageBlock,
  fullPageCode,
  WHOLE_SANDBOX,
  withTopLinks,
} from "../../lib/sales/sites/embed.ts";
import { addChromeMounts } from "../../lib/website/chrome.ts";
import { createHash } from "node:crypto";
import { runInNewContext } from "node:vm";
import {
  AUTO_HEIGHT,
  withAutoHeight,
} from "../../lib/sales/sites/render/auto-height.ts";
import { renderPageHtml } from "../../lib/sales/sites/render/html.ts";
import {
  csp,
  pageResponse,
  type SiteRow,
  WHOLE_JS,
} from "../../lib/sales/sites/serve.ts";
import { askedClass, classLink } from "../../lib/sales/sites/runtime-core.ts";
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

// ---- A whole page on a funnel with a pixel: framed, pixels outside ----------

const site = (pixels: SiteRow["settings"]["pixels"]): SiteRow => ({
  id: "s1",
  domain: "ai.thelead.io",
  language: "en",
  settings: {
    pixels,
    capi: false,
    paymentMode: "live",
    seo: { title: "Gemini Mastery", description: "One day" },
  } as SiteRow["settings"],
});
const whole = (pixels: SiteRow["settings"]["pixels"], codeOwnHeader = false) =>
  pageResponse({
    codeOwnHeader,
    kind: "page",
    pageId: "11111111-1111-4111-8111-111111111111",
    html: "",
    css: "",
    site: site(pixels),
    code: "<!doctype html><html><body><a href='/x-payment/'>Pay</a></body></html>",
    codeId: "e_full",
    path: "/programmes-events/gemini",
    pageKind: "page",
  });

test("fullPageBlock gives the block's id with its code", () => {
  const b = fullPageBlock(
    pageOf(
      el(
        "embed",
        {
          mode: "html",
          url: "",
          html: "<p>x</p>",
          height: 480,
          title: "t",
          full: true,
        },
        "e_w",
      ),
    ),
  );
  assert.deepEqual(b, { id: "e_w", html: "<p>x</p>", ownHeader: false });
  const own = fullPageBlock(
    pageOf(
      el(
        "embed",
        {
          mode: "html",
          url: "",
          html: "<p>x</p>",
          height: 480,
          title: "t",
          full: true,
          ownHeader: true,
        },
        "e_w",
      ),
    ),
  );
  assert.equal(own?.ownHeader, true);
});

test("whole page with a Meta pixel: the pixel fires once in the real page, the code stays in a sandboxed frame", async () => {
  const r = whole({ meta: "613351752149959" });
  const html = await r.text();
  const policy = r.headers.get("content-security-policy") ?? "";
  // The page's own policy (nonce scripts, Meta allowed), not the sandbox one.
  assert.ok(!policy.startsWith("sandbox"));
  const nonce = /'nonce-([^']+)'/.exec(policy)?.[1];
  assert.ok(nonce);
  assert.equal(html.match(/fbq\('init','613351752149959'\)/g)?.length, 1);
  assert.equal(html.match(/fbq\('track','PageView'\)/g)?.length, 1);
  // Every inline script carries the nonce.
  for (const m of html.matchAll(/<script(?![^>]*\bsrc=)([^>]*)>/g))
    assert.ok(m[1].includes(`nonce="${nonce}"`), m[0]);
  // The author's code is not in this document; the frame loads it from the embed route.
  assert.ok(!html.includes("x-payment"));
  assert.ok(
    html.includes(
      `data-src="/api/site/embed/11111111-1111-4111-8111-111111111111/e_full"`,
    ),
  );
  assert.ok(html.includes(`sandbox="${WHOLE_SANDBOX}"`));
  assert.ok(!WHOLE_SANDBOX.includes("allow-same-origin"));
  assert.ok(WHOLE_SANDBOX.includes("allow-top-navigation-by-user-activation"));
  // The visitor's query and #part go to the frame.
  assert.ok(html.includes(WHOLE_JS));
  // One scrollbar: the outer page (shell + site footer) hides its own.
  assert.ok(
    html.includes(
      "html{scrollbar-width:none}html::-webkit-scrollbar{display:none}",
    ),
  );
  // SEO and view counting as on any page.
  assert.ok(html.includes("<title>Gemini Mastery</title>"));
  assert.ok(
    html.includes(
      'rel="canonical" href="https://thelead.io/programmes-events/gemini/"',
    ),
  );
  assert.ok(html.includes('<meta name="lead-page"'));
  assert.ok(html.includes('src="/site/runtime.js"'));
  assert.equal(r.headers.get("x-robots-tag"), null);
});

test("whole page with no pixel is served as before: the code itself, sandboxed", async () => {
  const r = whole({});
  assert.ok(
    (r.headers.get("content-security-policy") ?? "").startsWith("sandbox"),
  );
  assert.ok((await r.text()).includes("x-payment"));
});

test("the website adds no second header and footer to a framed whole page", async () => {
  const html = await whole({ meta: "613351752149959" }).text();
  const out = addChromeMounts(html, "full");
  assert.equal(out.match(/id="lead-site-header"/g)?.length, 1);
  assert.equal(out.match(/id="lead-site-footer"/g)?.length, 1);
  // The header sits above the frame, inside the screen-high shell.
  assert.ok(
    out.indexOf('id="lead-site-header"') < out.indexOf('id="lp-whole"'),
  );
  // Ordinary pages still get both.
  const plain = addChromeMounts("<html><body><p>x</p></body></html>", "full");
  assert.ok(plain.includes('<body><div id="lead-site-header"'));
  assert.ok(plain.includes('<div id="lead-site-footer"></div></body>'));
});

test("framed whole page: links to other pages open in the top window, #sections stay", () => {
  const out = withTopLinks("<a href='#fees'>Fees</a>");
  assert.ok(out.startsWith("<a href='#fees'>Fees</a><script>"));
  assert.ok(out.includes('a.target="_top"'));
  assert.ok(out.includes('h.charAt(0)==="#"'));
});

test("a whole page with its own top bar gets no website header, but keeps the footer", async () => {
  const html = await whole({ meta: "613351752149959" }, true).text();
  assert.ok(!html.includes('id="lead-site-header"'));
  assert.ok(html.includes('id="lp-whole"'));
  const out = addChromeMounts(html, "full", { header: false });
  assert.ok(!out.includes('id="lead-site-header"'));
  assert.equal(out.match(/id="lead-site-footer"/g)?.length, 1);
  // Without a pixel the code is the document; the website then gets the footer only.
  const bare = addChromeMounts(await whole({}, true).text(), "full", {
    header: false,
  });
  assert.ok(!bare.includes('id="lead-site-header"'));
  assert.ok(bare.includes('<div id="lead-site-footer"></div></body>'));
});

test("whole page wrapper: the frame gets the query and #part, and follows a later #part", () => {
  const frame = { src: "", getAttribute: () => "/api/site/embed/p/e_full" };
  const handlers: Record<string, () => void> = {};
  const location = {
    search: "?utm_source=fb&utm_campaign=jan",
    hash: "#pricing",
  };
  runInNewContext(WHOLE_JS, {
    document: {
      getElementById: (id: string) => (id === "lp-whole" ? frame : null),
    },
    location,
    addEventListener: (type: string, fn: () => void) => (handlers[type] = fn),
  });
  assert.equal(
    frame.src,
    "/api/site/embed/p/e_full?utm_source=fb&utm_campaign=jan#pricing",
  );
  location.hash = "#faq";
  handlers.hashchange();
  assert.equal(
    frame.src,
    "/api/site/embed/p/e_full?utm_source=fb&utm_campaign=jan#faq",
  );
  location.hash = "";
  handlers.hashchange();
  assert.equal(
    frame.src,
    "/api/site/embed/p/e_full?utm_source=fb&utm_campaign=jan",
  );
});

test("a custom design passes ?class= on by the same rule as the page script", async () => {
  const hrefs = [
    "/certifications/x-payment",
    "/certifications/x-payment/?utm_source=ad",
    "https://thelead.io/hrdc/?course=x-20-jan",
    "/certifications/x-payment?class=c-20-zh",
    "https://thelead.io.evil.test/hrdc/",
    "#fees",
    "/certifications/other/",
    "https://evil.test/hrdc/",
    "https://wa.me/60174508388",
    "mailto:hi@thelead.io",
    "http://[",
  ];
  for (const search of ["?utm_source=ad&class=c-25-en", "", "?class=%3Cb%3E"]) {
    const base = `https://thelead.io/api/site/embed/p/e${search}`;
    const out = [...hrefs];
    const links = hrefs.map((_, i) => ({
      getAttribute: () => out[i],
      setAttribute: (_n: string, v: string) => (out[i] = v),
    }));
    runInNewContext(CARRY_CLASS, {
      URL,
      URLSearchParams,
      location: new URL(base),
      document: { querySelectorAll: () => links },
    });
    const code = askedClass(search);
    assert.deepEqual(
      out,
      hrefs.map((h) => (code && classLink(h, base, code)) || h),
      search,
    );
  }
  // Framed, or the document itself: both carry it.
  assert.ok(withTopLinks("x").includes(CARRY_CLASS));
  assert.ok((await whole({}, true).text()).includes(CARRY_CLASS));
});
