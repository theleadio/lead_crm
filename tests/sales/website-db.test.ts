// The website schema end to end: a funnel built in the CRM's Sites tables is
// copied by the import, read back as a live page, and its form and order
// endpoints work from the website tables (fake CRM). Needs DATABASE_URL with
// migrations 031 and the sales ones applied; skipped without it.
import { after } from "node:test";
import assert from "node:assert/strict";
import { createFunnel, getSite, updateSiteSettings } from "../../lib/sales/sites/admin.ts";
import { submitForm } from "../../lib/sales/sites/forms.ts";
import { submitOrder } from "../../lib/sales/sites/checkout.ts";
import { loadLivePage, loadStepPath, loadThankYouPath } from "../../lib/sales/sites/page-source.ts";
import { publishPage } from "../../lib/sales/sites/publish.ts";
import type { CrmLeadInput, CrmRegisterInput } from "../../lib/sales/sites/crm-api.ts";
import { closeDb, db } from "../../lib/sales/sql.ts";
import { importWebsite } from "../../lib/website/import.ts";
import { resolveWebsitePage } from "../../lib/website/pages.ts";
import { it, newUser } from "./seed.ts";
import { formPage, orderPage, setDraftTree } from "./sites-fixtures.ts";

after(closeDb);

const FORM_ID = "form-1";
const ORDER_ID = "order-1";
const interest = { type: "interest", formName: "My form", fields: [], createDeal: true, after: { kind: "message", text: "thanks" } };

async function seed() {
  const m = await newUser("marketing");
  const base = `/t-${crypto.randomUUID().slice(0, 8)}`;
  const { siteId } = await createFunnel(m, { name: "F", language: "en", basePath: base });
  let s = (await getSite(m, siteId))!;
  await updateSiteSettings(m, siteId, { pixels: {}, capi: false, paymentMode: "test", seo: { title: "Hello" }, privacyUrl: "https://example.com/privacy" }, s.version);
  s = (await getSite(m, siteId))!;
  return { m, siteId, base, steps: s.steps };
}

const raw = (pageId: string, formId = FORM_ID) => ({
  pageId, formId, fullName: "Ann Lee", email: "ann@example.com", phone: "0123456789",
  consentMarketing: true, idempotencyKey: crypto.randomUUID(),
  landingUrl: "https://thelead.io/x?utm_source=fb", referrer: null,
});

it("import copies a published funnel; the page resolves and a form posts from the website tables", async () => {
  const { m, siteId, steps } = await seed();
  await setDraftTree(steps[0].id, formPage(FORM_ID, interest));
  assert.equal((await publishPage(m, steps[0].id, steps[0].version)).kind, "ok");

  const dry = await importWebsite(false);
  assert.deepEqual(dry.problems, []);
  assert.equal(dry.added, undefined);
  const [{ n: before }] = await db()`SELECT count(*)::int n FROM website.funnel WHERE id = ${siteId}`;
  assert.equal(before, 0, "a dry run writes nothing");

  const done = await importWebsite(true);
  assert.ok(done.added && done.added.funnels >= 1);
  const again = await importWebsite(true);
  assert.deepEqual(again.added, { funnels: 0, pages: 0, versions: 0, redirects: 0 });

  const [page] = await db()`SELECT path FROM website.page WHERE id = ${steps[0].id}`;
  const live = await resolveWebsitePage(page.path, { render: true });
  assert.equal(live.kind, "page");
  if (live.kind !== "page") return;
  assert.equal(live.pageId, steps[0].id);
  assert.ok(live.steps.some((x) => x.pageId === steps[0].id));
  assert.match(live.document?.html ?? "", /<title>Hello<\/title>/);
  assert.match(live.document?.headers["content-security-policy"] ?? "", /default-src 'self'/);

  const calls: CrmLeadInput[] = [];
  const crm = async (i: CrmLeadInput) => { calls.push(i); return { kind: "ok" as const, personId: "p", dealId: null }; };
  const r = await submitForm(raw(steps[0].id), { clientIp: "1.2.3.4", crm, source: "website" });
  assert.equal(r.kind, "ok");
  assert.equal(calls[0].formName, "My form");
  assert.match(calls[0].attribution?.landingUrl ?? "", /^https:\/\/thelead\.io\//);
  // The CRM's own page source still answers for the same page id.
  assert.equal((await submitForm(raw(steps[0].id), { clientIp: null, crm, source: "sales" })).kind, "ok");
});

it("an unpublished or unknown page, and a retired path, are not served", async () => {
  const { steps } = await seed();
  await importWebsite(true);
  const [p] = await db()`SELECT path FROM website.page WHERE id = ${steps[0].id}`;
  assert.equal((await resolveWebsitePage(p.path)).kind, "not_found"); // never published
  assert.equal(await loadLivePage("website", steps[0].id), null);
  assert.equal((await resolveWebsitePage("/certifications/does-not-exist")).kind, "not_found");
  await db()`INSERT INTO website.redirect (from_path, to_path) VALUES ('/old-page', '/certifications/new-page')`;
  assert.deepEqual(await resolveWebsitePage("/old-page"), { kind: "redirect", to: "/certifications/new-page" });
});

it("an order from the website tables returns to the thank-you step on thelead.io", async () => {
  const { m, steps, siteId } = await seed();
  const [, pay, thanks] = steps;
  await setDraftTree(pay.id, orderPage(ORDER_ID, { classCode: "AI-2026-12", askCompany: true }));
  assert.equal((await publishPage(m, pay.id, pay.version)).kind, "ok");
  assert.equal((await publishPage(m, thanks.id, thanks.version)).kind, "ok");
  await importWebsite(true);
  const calls: CrmRegisterInput[] = [];
  const crm = async (i: CrmRegisterInput) => { calls.push(i); return { kind: "checkout" as const, url: "https://stripe.test/pay" }; };
  const r = await submitOrder(raw(pay.id, ORDER_ID), { clientIp: null, crm, source: "website", returnOrigin: "https://thelead.io" });
  assert.deepEqual(r, { kind: "redirect", url: "https://stripe.test/pay" });
  assert.equal(calls[0].classCode, "AI-2026-12");
  const [tp] = await db()`SELECT path FROM website.page WHERE id = ${thanks.id}`;
  assert.equal(calls[0].returnUrl, `https://thelead.io${tp.path}`);
  assert.equal(await loadThankYouPath("website", siteId), tp.path);
  assert.equal(await loadStepPath("website", thanks.id, pay.id), tp.path);
  // The order element is only found on a checkout step.
  const home = steps[0];
  assert.equal((await submitOrder(raw(home.id, ORDER_ID), { clientIp: null, crm, source: "website" })).kind, "not_found");
});
