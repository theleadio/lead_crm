// The Astro site's page API against the CRM's own Sites tables: a published
// funnel under /certifications or /programmes-events resolves, anything else
// does not, and the form and order handlers record the thelead.io host.
// Needs DATABASE_URL with the sales migrations applied; skipped without it.
import { after } from "node:test";
import assert from "node:assert/strict";
import { createFunnel, getSite, updateSiteSettings } from "../../lib/sales/sites/admin.ts";
import { submitForm } from "../../lib/sales/sites/forms.ts";
import { submitOrder } from "../../lib/sales/sites/checkout.ts";
import { publishPage } from "../../lib/sales/sites/publish.ts";
import { pathOn } from "../../lib/sales/sites/stats.ts";
import type { CrmLeadInput, CrmRegisterInput } from "../../lib/sales/sites/crm-api.ts";
import { closeDb } from "../../lib/sales/sql.ts";
import { resolveWebsitePage } from "../../lib/website/pages.ts";
import { it, newUser } from "./seed.ts";
import { formPage, orderPage, setDraftTree } from "./sites-fixtures.ts";

after(closeDb);

const FORM_ID = "form-1";
const ORDER_ID = "order-1";
const interest = { type: "interest", formName: "My form", fields: [], createDeal: true, after: { kind: "message", text: "thanks" } };

async function seed(prefix: string) {
  const m = await newUser("marketing");
  const base = `${prefix}/t-${crypto.randomUUID().slice(0, 8)}`;
  const { siteId } = await createFunnel(m, { name: "F", language: "en", basePath: base });
  let s = (await getSite(m, siteId))!;
  await updateSiteSettings(m, siteId, { pixels: {}, capi: false, paymentMode: "test", seo: { title: "Hello" }, privacyUrl: "https://example.com/privacy" }, s.version);
  s = (await getSite(m, siteId))!;
  return { m, base, steps: s.steps };
}

const raw = (pageId: string, formId = FORM_ID) => ({
  pageId, formId, fullName: "Ann Lee", email: "ann@example.com", phone: "0123456789",
  consentMarketing: true, idempotencyKey: crypto.randomUUID(),
  landingUrl: "https://thelead.io/x?utm_source=fb", referrer: null,
});

for (const prefix of ["/certifications", "/programmes-events"]) {
  it(`a published page under ${prefix} resolves with its steps and finished document`, async () => {
    const { m, steps } = await seed(prefix);
    await setDraftTree(steps[0].id, formPage(FORM_ID, interest));
    assert.equal((await publishPage(m, steps[0].id, steps[0].version)).kind, "ok");
    const [pathRow] = [{ path: steps[0].path }];
    const live = await resolveWebsitePage(pathRow.path, { render: true });
    assert.equal(live.kind, "page");
    if (live.kind !== "page") return;
    assert.equal(live.pageId, steps[0].id);
    assert.equal(live.funnel.language, "en");
    assert.ok(live.path.startsWith(prefix + "/"));
    assert.ok(live.steps.some((x) => x.pageId === steps[0].id && x.path === live.path));
    assert.match(live.document?.html ?? "", /<title>Hello<\/title>/);
    assert.match(live.document?.html ?? "", new RegExp(`rel="canonical" href="https://thelead\\.io${prefix}/`));
    assert.match(live.document?.headers["content-security-policy"] ?? "", /default-src 'self'/);
  });
}

it("an unpublished page, an unknown path and a path outside the two prefixes are not served", async () => {
  const { m, steps, base } = await seed("/certifications");
  assert.equal((await resolveWebsitePage(steps[0].path)).kind, "not_found"); // never published
  await setDraftTree(steps[0].id, formPage(FORM_ID, interest));
  assert.equal((await publishPage(m, steps[0].id, steps[0].version)).kind, "ok");
  assert.equal((await resolveWebsitePage(steps[0].path)).kind, "page");
  assert.equal((await resolveWebsitePage("/certifications/does-not-exist")).kind, "not_found");
  assert.equal((await resolveWebsitePage("/en/workshop/anything")).kind, "not_found");
  assert.equal((await resolveWebsitePage("/")).kind, "not_found");
  assert.ok(base.startsWith("/certifications/"));
});

it("a form submitted from thelead.io records the thelead.io landing page, which Sites stats still match", async () => {
  const { m, steps } = await seed("/programmes-events");
  await setDraftTree(steps[0].id, formPage(FORM_ID, interest));
  assert.equal((await publishPage(m, steps[0].id, steps[0].version)).kind, "ok");
  const calls: CrmLeadInput[] = [];
  const crm = async (i: CrmLeadInput) => { calls.push(i); return { kind: "ok" as const, personId: "p", dealId: null }; };
  const r = await submitForm(raw(steps[0].id), { clientIp: "1.2.3.4", crm, host: "thelead.io" });
  assert.equal(r.kind, "ok");
  const landing = calls[0].attribution?.landingUrl ?? "";
  assert.match(landing, /^https:\/\/thelead\.io\/programmes-events\//);
  assert.equal(pathOn(landing, "ai.thelead.io"), pathOn(landing.replace("thelead.io", "ai.thelead.io"), "ai.thelead.io"));
  assert.notEqual(pathOn(landing, "ai.thelead.io"), null);
  assert.equal(pathOn("https://example.com/x", "ai.thelead.io"), null);
});

it("an order from thelead.io returns to the thank-you step on thelead.io", async () => {
  const { m, steps } = await seed("/certifications");
  const [, pay, thanks] = steps;
  await setDraftTree(pay.id, orderPage(ORDER_ID, { classCode: "AI-2026-12", askCompany: true }));
  assert.equal((await publishPage(m, pay.id, pay.version)).kind, "ok");
  assert.equal((await publishPage(m, thanks.id, thanks.version)).kind, "ok");
  const calls: CrmRegisterInput[] = [];
  const crm = async (i: CrmRegisterInput) => { calls.push(i); return { kind: "checkout" as const, url: "https://stripe.test/pay" }; };
  const r = await submitOrder(raw(pay.id, ORDER_ID), { clientIp: null, crm, host: "thelead.io" });
  assert.deepEqual(r, { kind: "redirect", url: "https://stripe.test/pay" });
  assert.equal(calls[0].returnUrl, `https://thelead.io${thanks.path}`);
  assert.match(calls[0].attribution?.landingUrl ?? "", /^https:\/\/thelead\.io\/certifications\//);
});
