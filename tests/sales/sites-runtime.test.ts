import assert from "node:assert/strict";
import test from "node:test";
import {
  FIRST,
  LAST,
  buildPayload,
  checkoutSuccess,
  cookieValue,
  cookiesToWrite,
  failure,
  formSuccess,
  pairFor,
  parseSettings,
  askedClass,
  askedPax,
  classLink,
  paxChoices,
  seatsFor,
  ticketLine,
  t,
} from "../../lib/sales/sites/runtime-core.ts";
import { COPY } from "../../lib/sales/sites/runtime-copy.ts";

const NOW = new Date("2026-11-13T00:00:00Z");
const H = "https://ai.thelead.io/x?utm_source=fb&utm_campaign=c";

type Loose = {
  text?: string;
  whatsapp?: string;
  fields: Record<string, string>;
};

test("no cookies without UTM or click id", () => {
  assert.deepEqual(
    cookiesToWrite(null, "https://ai.thelead.io/x?ref=1", null, NOW),
    [],
  );
});

test("campaign arrival writes both cookies with the CRM attributes", () => {
  const [f, l] = cookiesToWrite(null, H, "https://google.com/", NOW);
  assert.match(f, new RegExp(`^${FIRST}=`));
  assert.match(l, new RegExp(`^${LAST}=`));
  for (const c of [f, l])
    for (const a of ["Path=/", "Max-Age=7776000", "SameSite=Lax", "Secure"])
      assert.ok(c.includes(a), a);
  assert.ok(!f.includes("Domain"));
  const v = JSON.parse(decodeURIComponent(f.split(";")[0].split("=")[1]));
  assert.equal(v.utmSource, "fb");
  assert.equal(v.occurredAt, NOW.toISOString());
});

test("click id alone counts; http page gets no Secure", () => {
  const out = cookiesToWrite(null, "http://localhost/x?fbclid=abc", null, NOW);
  assert.equal(out.length, 2);
  assert.ok(!out[0].includes("Secure"));
});

test("first touch is kept, last is overwritten", () => {
  const existing = encodeURIComponent(
    JSON.stringify({ occurredAt: "2026-01-01T00:00:00Z" }),
  );
  const out = cookiesToWrite(existing, H, null, NOW);
  assert.equal(out.length, 1);
  assert.match(out[0], new RegExp(`^${LAST}=`));
  // an unreadable first touch counts as none
  assert.equal(cookiesToWrite("%E0%A4%A", H, null, NOW).length, 2);
});

test("cookieValue reads one cookie", () => {
  assert.equal(cookieValue("a=1; lead_first_touch=x%20y; b=2", FIRST), "x%20y");
  assert.equal(cookieValue("a=1", FIRST), null);
});

test("settings parsing rejects malformed JSON and wrong shapes", () => {
  assert.equal(parseSettings("{nope", "form"), null);
  assert.equal(parseSettings(null, "form"), null);
  assert.equal(parseSettings("[]", "form"), null);
  assert.equal(parseSettings('{"fields":"company"}', "form"), null);
  assert.equal(parseSettings('{"askCompany":true}', "order"), null);
  assert.equal(
    parseSettings('{"classCode":"","askCompany":true}', "order"),
    null,
  );
  assert.deepEqual(
    parseSettings('{"fields":["company","evil","message"]}', "form")?.fields,
    ["company", "message"],
  );
  assert.deepEqual(
    parseSettings('{"classCode":"C1","askCompany":true}', "order"),
    {
      fields: ["company"],
      askCompany: true,
      classCode: "C1",
      classCodes: ["C1"],
      custom: [],
    },
  );
});

const ids = {
  pageId: "p",
  formId: "f",
  idempotencyKey: "k",
  landingUrl: "https://ai.thelead.io/x",
  referrer: "",
};
const vals = {
  fullName: "A",
  email: "a@b.co",
  phone: "012",
  companyName: "Co",
  jobTitle: "J",
  message: "M",
};

test("payload carries only the fields the settings allow", () => {
  const s = parseSettings('{"fields":["company"]}', "form")!;
  const p = buildPayload(s, ids, vals, false);
  assert.deepEqual(p, {
    ...ids,
    fullName: "A",
    email: "a@b.co",
    phone: "012",
    consentMarketing: false,
    companyName: "Co",
  });
  const p2 = buildPayload(s, ids, vals, true, "tok");
  assert.equal(p2.captchaToken, "tok");
  assert.equal(p2.consentMarketing, true);
  assert.ok(!("jobTitle" in p) && !("message" in p));
});

test("error and success outcomes map to copy", () => {
  assert.equal(
    (failure("en", 429, {}) as Loose).text,
    "Too many tries — please try again in a few minutes",
  );
  const u = failure("en", 502, {
    error: "unavailable",
    whatsapp: "https://wa.me/6012",
  }) as Loose;
  assert.equal(u.text, "Something went wrong — please WhatsApp us");
  assert.equal(u.whatsapp, "https://wa.me/6012");
  assert.equal(
    (failure("en", 502, { whatsapp: "javascript:alert(1)" }) as Loose).whatsapp,
    undefined,
  );
  const inv = failure("zh", 400, {
    error: "invalid",
    fields: { email: "invalid" },
  }) as Loose;
  assert.deepEqual(Object.keys(inv.fields), ["email"]);
  assert.equal(inv.fields.email, COPY.zh.invalid);
  assert.equal(
    (failure("en", 400, { error: "captcha" }) as Loose).text,
    COPY.en.captcha,
  );
  assert.equal((failure("en", 0, {}) as Loose).text, COPY.en.unavailable);
  assert.equal(t("en", "full"), "This class is full");
  assert.equal(
    t("en", "already_enrolled"),
    "You're already registered for this class.",
  );
  assert.equal(
    t("en", "hrdc_contact"),
    "Thanks — our team will contact your company about HRDC.",
  );
  assert.equal(
    Object.keys(COPY.en).sort().join(),
    Object.keys(COPY.zh).sort().join(),
  );
});

test("form success: message, https url, step falls back to thank-you", () => {
  assert.deepEqual(
    formSuccess("en", { after: { kind: "message", text: "Hi" } }),
    { kind: "text", ok: true, text: "Hi" },
  );
  assert.deepEqual(
    formSuccess("en", { after: { kind: "url", url: "https://x.co/a" } }),
    { kind: "go", url: "https://x.co/a" },
  );
  assert.equal(
    (
      formSuccess("en", {
        after: { kind: "url", url: "javascript:1" },
      }) as Loose
    ).text,
    "Thank you! We'll be in touch.",
  );
  assert.equal(
    (formSuccess("en", { after: { kind: "step", pageId: "z" } }) as Loose).text,
    "Thank you! We'll be in touch.",
  );
  assert.deepEqual(
    formSuccess("en", { after: { kind: "step", path: "/f/thank-you" } }),
    { kind: "go", url: "/f/thank-you" },
  );
  for (const path of [
    "//evil.com",
    "https://evil.com",
    "/\\evil.com",
    "/\t/evil.com",
    "/a\nb",
    "/a b",
    "x",
  ]) {
    assert.equal(
      formSuccess("en", { after: { kind: "step", path } }).kind,
      "text",
    );
  }
});

test("checkout keeps the order value for InitiateCheckout, only when it is a number", () => {
  assert.deepEqual(
    checkoutSuccess("en", {
      redirect: "https://checkout.stripe.com/c/pay/x",
      value: 780,
    }),
    { kind: "go", url: "https://checkout.stripe.com/c/pay/x", value: 780 },
  );
  const embedded = {
    embedded: {
      clientSecret: "cs_live_abc",
      publishableKey: "pk_live_abc",
      uiMode: "embedded",
    },
  };
  assert.equal(
    (checkoutSuccess("en", { ...embedded, value: 240 }) as { value?: number })
      .value,
    240,
  );
  for (const bad of ["780", -1, Number.NaN, null])
    assert.equal(
      "value" in checkoutSuccess("en", { ...embedded, value: bad }),
      false,
    );
});

test("checkout redirects only to checkout.stripe.com", () => {
  assert.deepEqual(
    checkoutSuccess("en", { redirect: "https://checkout.stripe.com/c/pay/x" }),
    { kind: "go", url: "https://checkout.stripe.com/c/pay/x" },
  );
  for (const bad of [
    "https://checkout.stripe.com.evil.co/x",
    "http://checkout.stripe.com/x",
    "https://evil.co/",
  ]) {
    assert.equal(checkoutSuccess("en", { redirect: bad }).kind, "text");
  }
  assert.equal(
    (checkoutSuccess("en", { result: "full" }) as Loose).text,
    "This class is full",
  );
  assert.equal(
    (checkoutSuccess("zh", { result: "already_enrolled" }) as Loose).text,
    COPY.zh.already_enrolled,
  );
});

import {
  animEnabled,
  buttonTarget,
  countdownParts,
  popupShouldOpen,
} from "../../lib/sales/sites/runtime-core.ts";
const ST = {
  touch: false,
  elapsedSec: 0,
  exitIntent: false,
  seen: false,
  delaySec: 5,
};

test("exit trigger never fires on touch (Review Focus 5)", () => {
  assert.equal(
    popupShouldOpen("exit", { ...ST, touch: true, exitIntent: true }),
    false,
  );
  assert.equal(popupShouldOpen("exit", { ...ST, exitIntent: true }), true);
  assert.equal(popupShouldOpen("exit", ST), false);
});
test("timer fires after the delay; seen never reopens; button trigger is never automatic", () => {
  assert.equal(popupShouldOpen("timer", { ...ST, elapsedSec: 4 }), false);
  assert.equal(popupShouldOpen("timer", { ...ST, elapsedSec: 5 }), true);
  assert.equal(
    popupShouldOpen("timer", { ...ST, elapsedSec: 9, seen: true }),
    false,
  );
  assert.equal(
    popupShouldOpen("exit", { ...ST, exitIntent: true, seen: true }),
    false,
  );
  assert.equal(
    popupShouldOpen("button", { ...ST, elapsedSec: 99, exitIntent: true }),
    false,
  );
});
test("button actions map", () => {
  const ctx = { popupIds: ["a"] };
  assert.equal(buttonTarget("form", ctx).kind, "scroll");
  assert.equal(buttonTarget("next", ctx).kind, "nav");
  assert.equal(buttonTarget("url", ctx).kind, "nav");
  assert.deepEqual(buttonTarget("popup:a", ctx), { kind: "popup", value: "a" });
  assert.equal(buttonTarget("popup:zzz", ctx).kind, "none");
  assert.equal(buttonTarget(undefined, ctx).kind, "none");
});
test("reduced motion or no IntersectionObserver -> no anim class", () => {
  assert.equal(animEnabled(true, true), false);
  assert.equal(animEnabled(false, false), false);
  assert.equal(animEnabled(true, false), true);
});
test("countdownParts", () => {
  const now = Date.parse("2026-01-01T00:00:00Z");
  assert.deepEqual(countdownParts("2026-01-02T01:02:03Z", now), {
    done: false,
    d: 1,
    h: 1,
    m: 2,
    s: 3,
  });
  assert.equal(countdownParts("2025-01-01T00:00:00Z", now).done, true);
  assert.equal(countdownParts("garbage", now).done, true);
});

test("order block: an intake with no CRM class does not hide the others", () => {
  const raw = JSON.stringify({
    askCompany: false,
    classCode: "",
    classCodes: ["pro-2026-12-09-en", ""],
    labels: ["9-10 Dec", "27-28 Jan"],
    layout: "table",
    coupon: true,
  });
  const s = parseSettings(raw, "order");
  assert.ok(s, "block must still parse");
  assert.deepEqual(s?.classCodes, ["pro-2026-12-09-en", ""]);
  assert.equal(s?.coupon, true);
  // a single order block with an empty code is still invalid
  assert.equal(
    parseSettings(
      JSON.stringify({ askCompany: false, classCode: "" }),
      "order",
    ),
    null,
  );
  // a code that is too long is still rejected
  assert.equal(
    parseSettings(
      JSON.stringify({
        askCompany: false,
        classCode: "",
        classCodes: ["x".repeat(61)],
      }),
      "order",
    ),
    null,
  );
});

const TWO = JSON.stringify({
  askCompany: false,
  classCode: "",
  classCodes: ["solo-2026-12-30-en", "pair-2026-12-30-en"],
  seats: [1, 2],
});
const pairIds = {
  pageId: "p",
  formId: "f",
  idempotencyKey: "k-12345678",
  landingUrl: "https://ai.thelead.io/x",
  referrer: "",
};
const buyer = { fullName: "A", email: "a@x.test", phone: "+60123456789" };
const pal = { fullName: "B", email: "b@x.test", phone: "+60187654321" };

test("two-person ticket: seats are read per intake and only a 2 sends the second participant", () => {
  const s = parseSettings(TWO, "order");
  assert.ok(s);
  assert.equal(seatsFor(s, "solo-2026-12-30-en"), 1);
  assert.equal(seatsFor(s, "pair-2026-12-30-en"), 2);
  const solo = buildPayload(s, pairIds, buyer, false, undefined, {
    classCode: "solo-2026-12-30-en",
    companion: pal,
  });
  assert.equal("companion" in solo, false);
  const pair = buildPayload(s, pairIds, buyer, false, undefined, {
    classCode: "pair-2026-12-30-en",
    companion: pal,
  });
  assert.deepEqual(pair.companion, pal);
});

test("2-pax price: 2 pax sends pax and the second participant, 1 pax sends neither", () => {
  const s = parseSettings(
    JSON.stringify({
      askCompany: false,
      classCode: "jb-2027-01-16-zh",
      pairPriceMyr: ["380.00"],
    }),
    "order",
  );
  assert.ok(s);
  assert.equal(pairFor(s, "jb-2027-01-16-zh"), 380);
  assert.equal(seatsFor(s, "jb-2027-01-16-zh"), 1);
  assert.equal(seatsFor(s, "jb-2027-01-16-zh", 2), 2);
  const one = buildPayload(s, pairIds, buyer, false, undefined, {
    pax: 1,
    companion: pal,
  });
  assert.equal("pax" in one, false);
  assert.equal("companion" in one, false);
  const two = buildPayload(s, pairIds, buyer, false, undefined, {
    pax: 2,
    companion: pal,
  });
  assert.equal(two.pax, 2);
  assert.deepEqual(two.companion, pal);
  // No 2-pax price on the block: 2 pax is not sent.
  const plain = parseSettings(
    JSON.stringify({ askCompany: false, classCode: "x-1" }),
    "order",
  )!;
  assert.equal(plain.pair, undefined);
  const none = buildPayload(plain, pairIds, buyer, false, undefined, {
    pax: 2,
    companion: pal,
  });
  assert.equal("pax" in none, false);
  assert.equal("companion" in none, false);
  // Junk prices and a fixed two-person intake offer no 2-pax choice.
  for (const pairPriceMyr of [["abc"], ["0"], ["-5"], [380]])
    assert.equal(
      parseSettings(
        JSON.stringify({ askCompany: false, classCode: "x-1", pairPriceMyr }),
        "order",
      )?.pair,
      undefined,
    );
  const fixed = parseSettings(
    JSON.stringify({
      askCompany: false,
      classCode: "",
      classCodes: ["a", "b"],
      seats: [2, 1],
      pairPriceMyr: ["380", "380"],
    }),
    "order",
  )!;
  assert.deepEqual(fixed.pair, [null, 380]);
});

test("ticket line: 1 pax is the class price, 2 pax the 2-pax price, never the 2-pax price for 1", () => {
  assert.deepEqual(ticketLine(240, 380, 1), { qty: 1, total: 240 });
  assert.deepEqual(ticketLine(240, 380, 2), { qty: 2, total: 380 });
  // No 2-pax price: 2 is not possible, it stays one person at the class price.
  assert.deepEqual(ticketLine(240, null, 2), { qty: 1, total: 240 });
  assert.deepEqual(ticketLine(null, 380, 1), { qty: 1, total: null });
});

test("seats that do not line up with the intakes are ignored", () => {
  const bad = JSON.stringify({
    askCompany: false,
    classCode: "",
    classCodes: ["a", "b"],
    seats: [2],
  });
  assert.equal(parseSettings(bad, "order")?.seats, undefined);
  const junk = JSON.stringify({
    askCompany: false,
    classCode: "",
    classCodes: ["a", "b"],
    seats: [3, 1],
  });
  assert.equal(parseSettings(junk, "order")?.seats, undefined);
});

test("embedded card form: only a well-formed client secret and publishable key are followed", () => {
  const ok = checkoutSuccess("en", {
    embedded: {
      clientSecret: "cs_test_abc_secret_def",
      publishableKey: "pk_test_abc123",
      uiMode: "embedded_page",
    },
  });
  assert.equal(ok.kind, "embed");
  // The Payment Element inside the order form (28 Dec, SalesProcess look).
  const pe = checkoutSuccess("en", {
    embedded: {
      clientSecret: "cs_test_abc_secret_def",
      publishableKey: "pk_test_abc123",
      uiMode: "elements",
    },
  });
  assert.equal(pe.kind === "embed" && pe.uiMode, "elements");
  for (const embedded of [
    {
      clientSecret: "cs_test_abc",
      publishableKey: "sk_test_abc",
      uiMode: "embedded_page",
    },
    {
      clientSecret: "nope",
      publishableKey: "pk_test_abc",
      uiMode: "embedded_page",
    },
    {
      clientSecret: "cs_test_abc",
      publishableKey: "pk_test_abc",
      uiMode: "evil",
    },
  ])
    assert.notEqual(checkoutSuccess("en", { embedded }).kind, "embed");
  assert.deepEqual(
    checkoutSuccess("en", { redirect: "https://checkout.stripe.com/x" }),
    { kind: "go", url: "https://checkout.stripe.com/x" },
  );
});

test("runtime copy has the new strings in both languages", () => {
  for (const k of [
    "companionTitle",
    "companionName",
    "companionEmail",
    "companionPhone",
    "cardLoading",
    "cardFailed",
    "payNow",
    "country",
    "paySelf",
    "payCompany",
    "selfNote",
    "b_tin",
    "alsoAttending",
    "couponSmaller",
  ]) {
    assert.ok(COPY.en[k] && COPY.zh[k], k);
  }
});

test("runtime.css keeps a hidden form box hidden (the second participant on a 1-person order)", async () => {
  const { readFileSync } = await import("node:fs");
  const css = readFileSync(
    new URL("../../public/site/runtime.css", import.meta.url),
    "utf8",
  );
  const at = (sel: string) => css.indexOf(sel);
  assert.ok(
    at(":where(.lead-form) [hidden] {") > at(":where(.lead-form) fieldset {"),
    "the [hidden] rule must come after the fieldset display rule",
  );
  assert.match(css, /:where\(\.lead-form\) \[hidden\] \{\s*display: none;/);
});

test("a many-people block offers up to the seats left and sends everyone", () => {
  const s = parseSettings(
    JSON.stringify({
      askCompany: false,
      classCode: "",
      classCodes: ["mastery-zh", "mastery-en"],
      manyPax: true,
      pairPriceMyr: [null, "1400"],
    }),
    "order",
  )!;
  assert.equal(s.many, true);
  assert.equal(paxChoices(s, "mastery-zh", 7), 7);
  assert.equal(paxChoices(s, "mastery-zh", 0), 1);
  assert.equal(paxChoices(s, "mastery-zh", null), 50);
  assert.equal(paxChoices(s, "other", 7), 1);
  // Full price each, except 2 at a 2-pax price.
  assert.deepEqual(ticketLine(780, null, 3, true), { qty: 3, total: 2340 });
  assert.deepEqual(ticketLine(780, 1400, 2, true), { qty: 2, total: 1400 });
  assert.deepEqual(ticketLine(780, 1400, 3, true), { qty: 3, total: 2340 });
  assert.deepEqual(ticketLine(780, null, 3), { qty: 1, total: 780 });
  assert.equal(seatsFor(s, "mastery-zh", 4), 4);
  const people = [
    { fullName: "A", email: "a@x.com", phone: "0121111111" },
    { fullName: "B", email: "b@x.com", phone: "0122222222" },
    { fullName: "C", email: "c@x.com", phone: "0123333333" },
  ];
  const ids = {
    pageId: "p",
    formId: "f",
    idempotencyKey: "k-123456789",
    landingUrl: "https://x/",
    referrer: "",
  };
  const v = { fullName: "Buyer", email: "b@y.com", phone: "0120000000" };
  const three = buildPayload(s, ids, v, false, undefined, {
    classCode: "mastery-zh",
    pax: 3,
    companions: people,
  });
  assert.equal(three.pax, 3);
  assert.deepEqual(three.companion, people[0]);
  assert.deepEqual(three.companions, people.slice(0, 2));
  const one = buildPayload(s, ids, v, false, undefined, {
    classCode: "mastery-zh",
    pax: 1,
    companions: people,
  });
  assert.equal("pax" in one, false);
  assert.equal("companions" in one, false);
  // A block without the switch never sends more than 1.
  const off = parseSettings(
    JSON.stringify({ askCompany: false, classCode: "x-1" }),
    "order",
  )!;
  assert.equal(paxChoices(off, "x-1", 9), 1);
  assert.equal(
    "pax" in
      buildPayload(off, ids, v, false, undefined, {
        pax: 3,
        companions: people,
      }),
    false,
  );
});

test("participant copy names the person's number in both languages", () => {
  for (const lang of ["en", "zh"] as const)
    for (const k of [
      "participantN",
      "participantNName",
      "participantNEmail",
      "participantNPhone",
    ])
      assert.ok(t(lang, k).includes("{n}"), `${lang} ${k}`);
});

test("a payment link can ask for a number of people", () => {
  assert.equal(askedPax("?utm_source=x&pax=2"), 2);
  for (const q of [
    "",
    "?pax=",
    "?pax=1",
    "?pax=0",
    "?pax=-2",
    "?pax=2.5",
    "?pax=abc",
    "?pax=51",
  ])
    assert.equal(askedPax(q), 1, q);
});

test("a link can ask for a class, and only a plain code counts", () => {
  assert.equal(
    askedClass("?utm_source=x&class=claude-2027-01-31-zh"),
    "claude-2027-01-31-zh",
  );
  for (const q of [
    "",
    "?class=",
    "?class=a%20b",
    "?class=%3Cb%3E",
    `?class=${"a".repeat(61)}`,
  ])
    assert.equal(askedClass(q), "", q);
});

test("the class goes on payment and HRDC links only, and keeps their query", () => {
  const base = "https://thelead.io/programmes-events/claude-cn/?class=c-31";
  assert.equal(
    classLink(
      "/programmes-events/claude-cn-payment?utm_source=ad",
      base,
      "c-31",
    ),
    "https://thelead.io/programmes-events/claude-cn-payment?utm_source=ad&class=c-31",
  );
  assert.equal(
    classLink("https://thelead.io/hrdc/", base, "c-31"),
    "https://thelead.io/hrdc/?class=c-31",
  );
  for (const h of [
    "#fees",
    "/programmes-events/other/",
    "https://evil.test/hrdc/",
    "mailto:hi@thelead.io",
    "https://wa.me/60174508388",
    "http://[",
  ])
    assert.equal(classLink(h, base, "c-31"), null, h);
  assert.equal(classLink("/hrdc/", base, ""), null);
  // A button for one date keeps its own class.
  assert.equal(classLink("/x-payment?class=c-09", base, "c-31"), null);
  // A jump within a payment page stays a jump (a full link would reload the form).
  assert.equal(
    classLink(
      "#fees",
      "https://thelead.io/x-payment/?utm_campaign=a%20b",
      "c-31",
    ),
    null,
  );
});

test("a second sign-up shows the CRM's words and is not a success", () => {
  assert.deepEqual(
    failure("en", 409, {
      error: "already_registered",
      message: "You're already registered.",
    }),
    { kind: "text", ok: false, text: "You're already registered." },
  );
});
