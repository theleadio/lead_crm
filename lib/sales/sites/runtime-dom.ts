// Browser half of public/site/runtime.js. Inlined after runtime-core.ts by
// scripts/build-runtime.ts. Builds DOM with createElement/textContent only;
// data-settings is untrusted and validated by parseSettings.
import {
  FIRST,
  animEnabled,
  buildPayload,
  buttonTarget,
  checkoutSuccess,
  cookieValue,
  cookiesToWrite,
  countdownParts,
  failure,
  formSuccess,
  langOf,
  parseSettings,
  popupShouldOpen,
  pairFor,
  askedClass,
  askedPax,
  classLink,
  paxChoices,
  seatsFor,
  ticketLine,
  t,
} from "./runtime-core.ts";
import type { FormSettings, Outcome } from "./runtime-core.ts";

const $$ = (sel: string, root: ParentNode = document): HTMLElement[] =>
  Array.from(root.querySelectorAll<HTMLElement>(sel));
const el = <K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Record<string, unknown> = {},
  ...kids: (Node | string)[]
) => {
  const e = document.createElement(tag);
  Object.assign(e, props);
  e.append(...kids);
  return e;
};
const meta = (n: string) =>
  document.querySelector<HTMLMetaElement>(`meta[name="${n}"]`)?.content ?? "";
const lang = langOf(document.documentElement.lang);

function attribution() {
  for (const c of cookiesToWrite(
    cookieValue(document.cookie, FIRST),
    location.href,
    document.referrer || null,
    new Date(),
  )) {
    document.cookie = c;
  }
}

function beacon() {
  const pageId = meta("lead-page");
  if (!pageId) return;
  const body = JSON.stringify({ pageId, variant: meta("lead-variant") || "A" });
  try {
    if (
      navigator.sendBeacon?.(
        "/api/site/view",
        new Blob([body], { type: "application/json" }),
      )
    )
      return;
  } catch {}
  fetch("/api/site/view", {
    method: "POST",
    body,
    keepalive: true,
    headers: { "Content-Type": "application/json" },
  }).catch(() => {});
}

// Back from Stripe with ?session_id=cs_…: ask the server to confirm the payment
// itself (it asks Stripe), so the seat does not wait for the webhook. Once per
// session per tab; failures are silent, the reconcile job is the safety net.
function confirmReturn() {
  const id = new URLSearchParams(location.search).get("session_id") ?? "";
  if (!/^cs_(live|test)_[A-Za-z0-9]{10,200}$/.test(id)) return;
  try {
    if (sessionStorage.getItem("lead-confirm:" + id)) return;
    sessionStorage.setItem("lead-confirm:" + id, "1");
  } catch {}
  fetch("/api/site/confirm", {
    method: "POST",
    body: JSON.stringify({ sessionId: id }),
    keepalive: true,
    headers: { "Content-Type": "application/json" },
  }).catch(() => {});
}

let tsLoad: Promise<void> | null = null;
const loadTurnstile = () =>
  (tsLoad ??= new Promise<void>((ok) => {
    const s = el("script", {
      src: "https://challenges.cloudflare.com/turnstile/v0/api.js",
      async: true,
      onload: () => ok(),
      onerror: () => ok(),
    });
    document.head.append(s);
  }));

const loadScript = (src: string) =>
  new Promise<void>((ok, bad) => {
    document.head.append(
      el("script", {
        src,
        async: true,
        onload: () => ok(),
        onerror: () => bad(new Error("script")),
      }),
    );
  });

// Stripe's own card form, inside the page. Everything on it is Stripe's; this
// only loads Stripe.js and hands it the session's client secret.
type StripeJs = {
  createEmbeddedCheckoutPage?: (o: {
    fetchClientSecret: () => Promise<string>;
  }) => Promise<{ mount: (n: HTMLElement) => void }>;
  initEmbeddedCheckout?: (o: {
    fetchClientSecret: () => Promise<string>;
  }) => Promise<{ mount: (n: HTMLElement) => void }>;
};
async function mountCard(
  host: HTMLElement,
  lang: ReturnType<typeof langOf>,
  o: Extract<Outcome, { kind: "embed" }>,
) {
  const holder = el(
    "div",
    { className: "lead-card" },
    el("div", { role: "status" }, t(lang, "cardLoading")),
  );
  host.replaceChildren(holder);
  try {
    const embedded = o.uiMode === "embedded_page";
    await loadScript(
      embedded
        ? "https://js.stripe.com/endive/stripe.js"
        : "https://js.stripe.com/v3",
    );
    const make = (window as unknown as { Stripe?: (k: string) => StripeJs })
      .Stripe;
    if (!make) throw new Error("no stripe");
    const stripe = make(o.publishableKey);
    const create = embedded
      ? stripe.createEmbeddedCheckoutPage
      : stripe.initEmbeddedCheckout;
    if (!create) throw new Error("no embedded checkout");
    const checkout = await create.call(stripe, {
      fetchClientSecret: async () => o.clientSecret,
    });
    holder.replaceChildren();
    checkout.mount(holder);
  } catch {
    holder.replaceChildren(el("div", { role: "alert" }, t(lang, "cardFailed")));
  }
}

// Stripe's Payment Element inside our own order form (Checkout Sessions in
// "elements" mode): the Card / FPX / GrabPay tabs as SalesProcess showed them,
// above an orange pay button. The session is the one the server just made for
// the held seats, so the webhook and the return page work as before.
type ElementsCheckout = {
  createPaymentElement: () => { mount: (n: HTMLElement) => void };
  loadActions: () => Promise<
    | {
        type: "success";
        actions: {
          confirm: (o?: { email?: string }) => Promise<{
            type: string;
            error?: { message?: string };
          }>;
        };
      }
    | { type: "error"; error?: { message?: string } }
  >;
};
async function mountElements(
  holder: HTMLElement,
  payBtn: HTMLButtonElement,
  o: Extract<Outcome, { kind: "embed" }>,
  email: string,
) {
  const msg = el("div", { role: "alert" });
  msg.style.color = "#b42318";
  const area = el("div", { className: "lead-pe" });
  holder.replaceChildren(
    el("div", { role: "status" }, t(lang, "cardLoading")),
    area,
    msg,
  );
  try {
    await loadScript("https://js.stripe.com/endive/stripe.js");
    const make = (
      window as unknown as {
        Stripe?: (k: string) => {
          initCheckoutElementsSdk?: (x: object) => ElementsCheckout;
        };
      }
    ).Stripe;
    const init = make?.(o.publishableKey).initCheckoutElementsSdk;
    if (!make || !init) throw new Error("no elements");
    const stripe = make(o.publishableKey);
    const checkout = init.call(stripe, {
      clientSecret: Promise.resolve(o.clientSecret),
      elementsOptions: {
        appearance: {
          theme: "stripe",
          variables: {
            colorPrimary: "#1571a8",
            fontFamily: "Inter, system-ui, sans-serif",
            borderRadius: "5px",
          },
        },
      },
    });
    checkout.createPaymentElement().mount(area);
    holder.firstElementChild?.remove();
    const loaded = await checkout.loadActions();
    if (loaded.type !== "success") throw new Error("actions");
    payBtn.hidden = false;
    payBtn.disabled = false;
    payBtn.addEventListener("click", async (e) => {
      e.preventDefault();
      payBtn.disabled = true;
      msg.textContent = "";
      // Only an immediate error comes back here; otherwise Stripe sends the
      // payer on to the bank or the thank-you page (the session's return_url).
      const r = await loaded.actions.confirm({ email }).catch(() => ({
        type: "error",
        error: { message: t(lang, "cardFailed") },
      }));
      if (r.type === "error") {
        msg.textContent = r.error?.message || t(lang, "cardFailed");
        payBtn.disabled = false;
      }
    });
  } catch {
    holder.replaceChildren(el("div", { role: "alert" }, t(lang, "cardFailed")));
  }
}

// Phone with a country picker, Malaysia first (as SalesProcess's form). The
// number goes to the server as +<code><number>; a number typed with its own
// "+" is sent as typed.
const COUNTRIES: [string, string, string][] = [
  ["MY", "🇲🇾", "60"],
  ["SG", "🇸🇬", "65"],
  ["ID", "🇮🇩", "62"],
  ["TH", "🇹🇭", "66"],
  ["BN", "🇧🇳", "673"],
  ["PH", "🇵🇭", "63"],
  ["VN", "🇻🇳", "84"],
  ["CN", "🇨🇳", "86"],
  ["HK", "🇭🇰", "852"],
  ["TW", "🇹🇼", "886"],
  ["IN", "🇮🇳", "91"],
  ["AU", "🇦🇺", "61"],
  ["GB", "🇬🇧", "44"],
  ["US", "🇺🇸", "1"],
];
function phoneBox(input: HTMLInputElement) {
  const sel = el("select", { className: "lead-cc" });
  sel.setAttribute("aria-label", t(lang, "country"));
  for (const [, flag, dial] of COUNTRIES)
    sel.append(el("option", { value: dial }, `${flag} +${dial}`));
  sel.value = "60";
  const wrap = el("div", { className: "lead-tel" }, sel, input);
  const value = () => {
    const raw = input.value.trim();
    if (!raw || raw.startsWith("+")) return raw;
    const digits = raw.replace(/\D/g, "").replace(/^0+/, "");
    return digits ? `+${sel.value}${digits}` : raw;
  };
  return { wrap, value };
}

const CART =
  '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="currentColor"><path d="M7 18a2 2 0 1 0 0 4 2 2 0 0 0 0-4Zm10 0a2 2 0 1 0 0 4 2 2 0 0 0 0-4ZM1 2h3.3l.9 2H22l-3.6 8.1a2 2 0 0 1-1.8 1.2H8.1l-1 1.7h12.4v2H5.4a1 1 0 0 1-.9-1.5l1.6-2.9L3 4H1V2Z"/></svg>';

function mountForm(host: HTMLElement, kind: "form" | "order") {
  const s: FormSettings | null = parseSettings(host.dataset.settings, kind);
  if (!s) return;
  const key = crypto.randomUUID();
  const pageId = meta("lead-page");
  const formId = host.dataset.id ?? "";
  const siteKey =
    host.dataset.turnstile || document.documentElement.dataset.turnstile || "";
  const inputs: Record<string, HTMLInputElement | HTMLTextAreaElement> = {};
  // Phone fields with a country picker: what each one sends.
  const phones: Record<string, () => string> = {};
  const errs: Record<string, HTMLElement> = {};
  const table = kind === "order" && !!s.table;
  const form = el("div", {
    className: table ? "lead-form lead-order" : "lead-form",
  });

  // Order blocks show the class facts (price, dates, seats). With several
  // intakes the visitor picks one; the server only accepts the block's own.
  const classInfo = (code: string, into: HTMLElement, label?: HTMLElement) => {
    fetch("/api/site/class/" + encodeURIComponent(code))
      .then((r) => (r.ok ? r.json() : null))
      .then((c) => {
        if (!c || typeof c !== "object") return;
        if (typeof c.seatsLeft === "number") {
          seatsLeft[code] = c.seatsLeft;
          form.dispatchEvent(new Event("lead:seats"));
        }
        const full = c.status === "full";
        const status = full
          ? t(lang, "classFull")
          : t(lang, c.status === "few_seats" ? "few_seats" : "available");
        const lines = [
          String(c.name ?? ""),
          `${t(lang, "dates")}: ${c.startDate ?? ""} – ${c.endDate ?? ""}`,
          `${t(lang, "price")}: RM ${c.priceMyr ?? ""}`,
          status,
        ];
        into.replaceChildren(...lines.map((l) => el("div", {}, l)));
        if (full && label) {
          const radio = label.querySelector("input");
          if (radio) {
            radio.disabled = true;
            if (radio.checked) {
              // A full intake cannot be picked: move to the first one still open.
              radio.checked = false;
              const open = label.parentElement?.querySelector<HTMLInputElement>(
                "input:not(:disabled)",
              );
              if (open) open.checked = true;
              pickedClass = open?.value ?? "";
            }
          }
        }
      })
      .catch(() => {});
  };
  // The class the visitor's link asks for when this form offers it, else the
  // first intake that has a class.
  const wanted = askedClass(location.search);
  let pickedClass =
    s.classCodes.find((c) => c && c === wanted) ??
    s.classCodes.find((c) => c) ??
    "";
  // People on the order: 2 where the picked intake offers a 2-pax price; any
  // number up to the seats left on a many-people block (Shawn, 25 Dec).
  let pax = 1;
  // A landing page's "2 Pax" button links here with ?pax=2, so 2 is already picked.
  const asked = askedPax(location.search);
  // Seats left per class, from the class feed once it answers.
  const seatsLeft: Record<string, number> = {};
  // Plain 1 / 2 / ...: the 2-pax price shows only once 2 is picked (Shawn, 23 Dec).
  const fillPax = (sel: HTMLSelectElement, code: string) => {
    const max = paxChoices(s, code, seatsLeft[code] ?? null);
    const was = Number(sel.value) || (code === pickedClass ? asked : 1);
    sel.replaceChildren();
    for (let n = 1; n <= max; n++)
      sel.append(el("option", { value: String(n) }, String(n)));
    sel.value = String(Math.min(was, max));
  };
  const paxSelect = (code: string) => {
    const sel = el("select", { className: "lead-pax" });
    sel.setAttribute("aria-label", t(lang, "pax"));
    fillPax(sel, code);
    return sel;
  };
  let couponGet = () => "";
  if (kind === "order" && !table && s.classCodes.length > 1) {
    const group = el(
      "fieldset",
      { className: "lead-intakes" },
      el("legend", {}, t(lang, "intake")),
    );
    s.classCodes.forEach((code) => {
      const radio = el("input", {
        type: "radio",
        name: "classCode",
        value: code,
        checked: !!code && code === pickedClass,
        disabled: !code,
      });
      radio.addEventListener("change", () => (pickedClass = code));
      const info = el(
        "span",
        { className: "lead-class" },
        code || t(lang, "notOpen"),
      );
      const label = el("label", {}, radio, info);
      group.append(label);
      if (code) classInfo(code, info, label);
    });
    const err = el("div", { role: "alert" });
    err.style.color = "#b42318";
    errs.classCode = err;
    form.append(group, err);
  } else if (kind === "order" && !table) {
    const info = el("div", { className: "lead-class" });
    form.append(info);
    if (s.classCode) classInfo(s.classCode, info);
    else info.textContent = t(lang, "notOpen");
  }
  // A people choice outside the ticket table: one picker, read for the picked intake.
  if (kind === "order" && !table && (s.pair || s.many)) {
    const sel = paxSelect(pickedClass);
    const wrap = el("label", {}, t(lang, "pax"), sel);
    const refresh = () => {
      fillPax(sel, pickedClass);
      wrap.hidden =
        paxChoices(s, pickedClass, seatsLeft[pickedClass] ?? null) < 2;
      pax = wrap.hidden ? 1 : Number(sel.value);
      form.dispatchEvent(new Event("lead:pax"));
    };
    sel.addEventListener("change", refresh);
    form.addEventListener("change", (e) => {
      if (e.target !== sel) refresh();
    });
    form.append(wrap);
    refresh();
    // The seats left arrive after the first draw.
    form.addEventListener("lead:seats", refresh);
  }

  // Extra questions (settings.custom). Each reads its own answer on submit.
  const readers: Record<string, () => string | string[]> = {};
  const custom = (f: (typeof s.custom)[number]) => {
    const err = el("div", { role: "alert" });
    err.style.color = "#b42318";
    errs[f.key] = err;
    if (f.kind === "choice" || f.kind === "multi") {
      const boxes = f.options.map((o) => {
        const input = el("input", {
          type: f.kind === "choice" ? "radio" : "checkbox",
          name: f.key,
          value: o,
        });
        return { o, input, label: el("label", {}, input, " " + o) };
      });
      form.append(
        el(
          "fieldset",
          { className: "lead-choice" },
          el("legend", {}, f.label),
          ...boxes.map((b) => b.label),
        ),
        err,
      );
      readers[f.key] = () => {
        const on = boxes.filter((b) => b.input.checked).map((b) => b.o);
        return f.kind === "choice" ? (on[0] ?? "") : on;
      };
      return;
    }
    const input =
      f.kind === "address"
        ? el("textarea", { rows: 3 })
        : el("input", { type: f.kind === "pax" ? "number" : "text" });
    input.name = f.key;
    input.required = f.required;
    if (f.kind === "pax" && input instanceof HTMLInputElement)
      Object.assign(input, {
        min: "1",
        max: "500",
        step: "1",
        inputMode: "numeric",
      });
    inputs[f.key] = input;
    form.append(el("label", {}, f.label, input), err);
    readers[f.key] = () => input.value.trim();
  };

  const field = (name: string, type: string, area = false) => {
    const input = area ? el("textarea", { rows: 3 }) : el("input", { type });
    input.name = name;
    input.required = ["fullName", "email", "phone"].includes(name);
    inputs[name] = input;
    const err = el("div", { role: "alert" });
    err.style.color = "#b42318";
    errs[name] = err;
    if (table) {
      input.placeholder = t(lang, "ph_" + name);
      const box =
        type === "tel" && input instanceof HTMLInputElement
          ? phoneBox(input)
          : null;
      if (box) phones[name] = box.value;
      form.append(
        el(
          "label",
          {},
          el("span", { className: "lead-sr" }, t(lang, name)),
          box ? box.wrap : input,
        ),
        err,
      );
    } else form.append(el("label", {}, t(lang, name), input), err);
  };
  field("fullName", "text");
  field("email", "email");
  field("phone", "tel");
  if (s.fields.includes("company")) field("companyName", "text");
  if (s.fields.includes("jobTitle")) field("jobTitle", "text");
  if (s.fields.includes("message")) field("message", "", true);
  s.custom.forEach(custom);

  // Ticket table (SalesProcess order form look): one row per class, then an
  // order summary with the SST split. Prices in the CRM include 8% SST.
  if (table) {
    const money = (n: number) =>
      "RM" +
      n.toLocaleString("en-MY", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      });
    const rows = s.classCodes.map((code, i) => ({
      code,
      name: s.labels?.[i] ?? code,
      price: null as number | null,
      pair: code ? pairFor(s, code) : null,
      qty: null as HTMLSelectElement | null,
      radio: el("input", {
        type: "radio",
        name: "classCode",
        value: code,
        checked: !!code && code === pickedClass,
        disabled: !code,
      }),
      fee: el(
        "span",
        { className: "lead-fee" },
        code ? "" : t(lang, "notOpen"),
      ),
    }));
    const sum = el("div", { className: "lead-sum" });
    const head = (...c: string[]) =>
      el("div", { className: "lead-th" }, ...c.map((x) => el("span", {}, x)));
    // Coupon: the visitor's applied code and what it takes off (percent or MYR).
    const discountOf = (p: number) =>
      !applied
        ? 0
        : applied.percentOff !== null
          ? Math.round((p * 100 * applied.percentOff) / 100) / 100
          : Math.min(p, (applied.amountOffSen ?? 0) / 100);
    let applied: {
      code: string;
      percentOff: number | null;
      amountOffSen: number | null;
    } | null = null;
    const renderSum = () => {
      // Each ticket row's fee follows its own quantity. Fees include SST, as
      // SalesProcess shows them (Shawn, 25 Dec: same as SalesProcess).
      for (const x of rows) {
        const lt = ticketLine(
          x.price,
          x.pair,
          x.qty ? Number(x.qty.value) : 1,
          s.many,
        ).total;
        if (lt != null) x.fee.textContent = money(lt);
      }
      const r = rows.find((x) => x.code === pickedClass) ?? rows[0];
      // 2 pax: the intake's 2-pax price covers both; it is SST-inclusive too.
      const l = r
        ? ticketLine(r.price, r.pair, pax, s.many)
        : { qty: 1, total: null };
      const p = l.total;
      // The SST inside the price, shown on its own line as SalesProcess does.
      const ex = p == null ? null : Math.round((p / 1.08) * 100) / 100;
      const line = (a: string, b: string, bold = false) =>
        el(
          "div",
          { className: bold ? "lead-tot" : "lead-sl" },
          el("span", {}, a),
          el("span", {}, b),
        );
      sum.replaceChildren(
        el("div", { className: "lead-sh" }, t(lang, "orderSummary")),
        head(
          s.ticketLabel ?? t(lang, "ticket"),
          t(lang, "qty"),
          s.feeLabel ?? t(lang, "fee"),
        ),
        el(
          "div",
          { className: "lead-tr" },
          el("span", { className: "lead-tn" }, r?.name ?? ""),
          el("span", { className: "lead-tq" }, String(l.qty)),
          el("span", { className: "lead-fee" }, p == null ? "" : money(p)),
        ),
        line(t(lang, "subtotal"), p == null ? "" : money(p)),
        line(
          t(lang, "sst"),
          ex == null || p == null
            ? ""
            : money(Math.round((p - ex) * 100) / 100),
        ),
        ...(applied && p != null
          ? [
              line(
                t(lang, "discount") + " (" + applied.code + ")",
                "-" + money(discountOf(p)),
              ),
            ]
          : []),
        line(t(lang, "total"), p == null ? "" : money(p - discountOf(p)), true),
      );
    };
    const box = el(
      "div",
      { className: "lead-tickets" },
      head(
        s.ticketLabel ?? t(lang, "ticket"),
        t(lang, "qty"),
        s.feeLabel ?? t(lang, "fee"),
      ),
    );
    rows.forEach((r) => {
      if (r.code && paxChoices(s, r.code, null) > 1) {
        const sel = paxSelect(r.code);
        r.qty = sel;
        if (pickedClass === r.code) pax = Number(sel.value);
        sel.addEventListener("change", () => {
          // Choosing the number of people picks that intake too.
          if (!r.radio.disabled) {
            r.radio.checked = true;
            pickedClass = r.code;
          }
          pax = pickedClass === r.code ? Number(sel.value) : 1;
          renderSum();
        });
      }
      r.radio.addEventListener("change", () => {
        pickedClass = r.code;
        pax = r.qty ? Number(r.qty.value) : 1;
        renderSum();
      });
      box.append(
        el(
          "label",
          { className: "lead-tr" },
          el(
            "span",
            { className: "lead-tn" },
            r.radio,
            el("strong", {}, r.name),
          ),
          el("span", { className: "lead-tq" }, r.qty ?? "1"),
          r.fee,
        ),
      );
      if (!r.code) return; // no CRM class yet: shown as "not open yet", nothing to fetch
      fetch("/api/site/class/" + encodeURIComponent(r.code))
        .then((x) => (x.ok ? x.json() : null))
        .then((c) => {
          if (!c || typeof c !== "object") return;
          const p = Number(c.priceMyr);
          if (Number.isFinite(p)) r.price = p; // renderSum writes the fee
          // Never more people than the seats left in this class.
          if (typeof c.seatsLeft === "number") {
            seatsLeft[r.code] = c.seatsLeft;
            if (r.qty) {
              fillPax(r.qty, r.code);
              if (pickedClass === r.code) pax = Number(r.qty.value);
              form.dispatchEvent(new Event("lead:pax"));
            }
          }
          if (c.status === "full") {
            r.radio.disabled = true;
            if (r.radio.checked) {
              r.radio.checked = false;
              // The date the visitor came for is gone: say so, as the tick moves.
              if (r.code === wanted)
                err.textContent = `${r.name}: ${t(lang, "full")}`;
              const open = rows.find((x) => !x.radio.disabled);
              if (open) {
                open.radio.checked = true;
                pickedClass = open.code;
              }
            }
          }
          renderSum();
        })
        .catch(() => {});
    });
    const err = el("div", { role: "alert" });
    errs.classCode = err;
    form.append(
      el("div", { className: "lead-div" }, el("span", {}, t(lang, "payment"))),
      box,
      err,
      sum,
    );
    if (s.coupon) {
      const code = el("input", {
        type: "text",
        placeholder: t(lang, "coupon"),
        maxLength: 40,
        autocomplete: "off",
      });
      const apply = el("button", { type: "button" }, t(lang, "apply"));
      const msg = el("div", { role: "status" });
      const run = async () => {
        const v = code.value.trim();
        if (!v) return;
        apply.disabled = true;
        try {
          const r = await fetch("/api/site/coupon", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ code: v }),
          });
          const b = await r.json().catch(() => ({}));
          if (r.ok && b && typeof b === "object") {
            const pct = typeof b.percentOff === "number" ? b.percentOff : null;
            const amt =
              typeof b.amountOffSen === "number" ? b.amountOffSen : null;
            applied =
              pct !== null || amt !== null
                ? { code: v, percentOff: pct, amountOffSen: amt }
                : null;
            msg.textContent = applied
              ? t(lang, "coupon_ok")
              : t(lang, "coupon_invalid");
          } else {
            applied = null;
            msg.textContent = t(
              lang,
              r.status === 404 ? "coupon_invalid" : "coupon_unavailable",
            );
          }
        } catch {
          applied = null;
          msg.textContent = t(lang, "coupon_unavailable");
        }
        apply.disabled = false;
        renderSum();
      };
      apply.addEventListener("click", run);
      code.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          run();
        }
      });
      couponGet = () => applied?.code ?? "";
      form.append(el("div", { className: "lead-coupon" }, code, apply), msg);
    }
    renderSum();
  }

  // Everyone after the buyer: their own details, asked before payment. Person
  // 2 keeps the two-person ticket's field names; person 3 on adds _3, _4 ...
  // (companionField in checkout.ts, which checks them again).
  const others: { name: string; email: string; phone: string }[] = [];
  if (kind === "order" && (s.seats?.includes(2) || s.pair || s.many)) {
    const list = el("div", { className: "lead-companions" });
    const boxes: HTMLFieldSetElement[] = [];
    const nameOf = (base: string, n: number) =>
      n === 2 ? base : `${base}_${n}`;
    const copyOf = (k: string, n: number) =>
      n === 2
        ? t(lang, k)
        : t(lang, k.replace("companion", "participantN").replace("Title", ""))
            .split("{n}")
            .join(String(n));
    const addBox = (n: number) => {
      const box = el(
        "fieldset",
        { className: "lead-companion" },
        el(
          "legend",
          {},
          table
            ? t(lang, "participantN").split("{n}").join(String(n))
            : copyOf("companionTitle", n),
        ),
      );
      const keys: [string, string, string][] = [
        ["companionFullName", "text", "companionName"],
        ["companionEmail", "email", "companionEmail"],
        ["companionPhone", "tel", "companionPhone"],
      ];
      for (const [base, type, copy] of keys) {
        const name = nameOf(base, n);
        const input = el("input", { type });
        input.name = name;
        inputs[name] = input;
        const err = el("div", { role: "alert" });
        err.style.color = "#b42318";
        errs[name] = err;
        if (table) {
          // Same look as the buyer's own fields: placeholder, flag picker.
          input.placeholder = t(lang, "ph_" + copy.replace("companion", "p"))
            .split("{n}")
            .join(String(n));
          const tel = type === "tel" ? phoneBox(input) : null;
          if (tel) phones[name] = tel.value;
          box.append(
            el(
              "label",
              {},
              el("span", { className: "lead-sr" }, copyOf(copy, n)),
              tel ? tel.wrap : input,
            ),
            err,
          );
        } else box.append(el("label", {}, copyOf(copy, n), input), err);
      }
      others.push({
        name: nameOf("companionFullName", n),
        email: nameOf("companionEmail", n),
        phone: nameOf("companionPhone", n),
      });
      boxes.push(box);
      list.append(box);
    };
    const refreshCompanion = () => {
      const people = seatsFor(s, pickedClass, pax);
      while (boxes.length < people - 1) addBox(boxes.length + 2);
      boxes.forEach((box, i) => {
        const on = i < people - 1;
        box.hidden = !on;
        box.querySelectorAll("input").forEach((inp) => (inp.required = on));
      });
    };
    form.append(list);
    refreshCompanion();
    form.addEventListener("change", refreshCompanion);
    form.addEventListener("lead:pax", refreshCompanion);
  }

  const consent = el("input", { type: "checkbox", checked: false });
  const consentErr = el("div", { role: "alert" });
  errs.consentMarketing = consentErr;
  form.append(el("label", {}, consent, " " + t(lang, "consent")), consentErr);

  let token = "";
  if (siteKey) {
    const box = el("div");
    form.append(box);
    loadTurnstile().then(() =>
      (
        window as unknown as {
          turnstile?: {
            render: (el: HTMLElement, o: object) => void;
            reset: () => void;
          };
        }
      ).turnstile?.render(box, {
        sitekey: siteKey,
        callback: (x: string) => (token = x),
      }),
    );
  }

  const btn = el(
    "button",
    { type: "submit" },
    host.dataset.button || t(lang, kind === "order" ? "pay" : "submit"),
  );
  if (kind === "order") btn.insertAdjacentHTML("afterbegin", CART);
  const status = el("div", { role: "status" });
  form.append(btn, status);
  // The order's own note under the button (SalesProcess: "Payments are
  // non-refundable but transferable"), inside the form's card.
  if (kind === "order" && s.note)
    form.append(el("div", { className: "lead-note" }, s.note));

  const show = (o: Outcome) => {
    if (o.kind === "embed" && o.uiMode === "elements") {
      // The seats are held for these details now: lock them, then show the
      // payment tabs where the button was, and a pay button under them.
      form
        .querySelectorAll<HTMLInputElement | HTMLSelectElement>(
          "input, select, textarea",
        )
        .forEach((i) => (i.disabled = true));
      btn.hidden = true;
      status.textContent = "";
      const holder = el("div", { className: "lead-card" });
      const payBtn = el(
        "button",
        { type: "submit", className: "lead-paybtn", hidden: true },
        t(lang, "payNow"),
      );
      payBtn.insertAdjacentHTML("afterbegin", CART);
      btn.after(holder, payBtn);
      void mountElements(holder, payBtn, o, inputs.email?.value.trim() ?? "");
      return;
    }
    if (o.kind === "embed") {
      void mountCard(host, lang, o);
      return;
    }
    if (o.kind === "go") {
      location.assign(o.url);
      return;
    }
    status.replaceChildren(o.text);
    status.style.color = o.ok ? "" : "#b42318";
    if (o.whatsapp)
      status.append(
        " ",
        el(
          "a",
          { href: o.whatsapp, target: "_blank", rel: "noopener" },
          t(lang, "whatsapp"),
        ),
      );
    for (const [k, e] of Object.entries(errs)) {
      e.textContent = o.kind === "text" ? (o.fields?.[k] ?? "") : "";
      inputs[k]?.setAttribute("aria-invalid", e.textContent ? "true" : "false");
    }
  };

  const submit = async () => {
    if (kind === "order" && !pickedClass)
      return show({ kind: "text", ok: false, text: t(lang, "notOpen") });
    if (siteKey && !token)
      return show({ kind: "text", ok: false, text: t(lang, "captcha") });
    btn.disabled = true;
    status.textContent = t(lang, "sending");
    const v: Record<string, string> = {};
    for (const [k, i] of Object.entries(inputs)) v[k] = i.value.trim();
    for (const [k, read] of Object.entries(phones)) v[k] = read();
    const answers: Record<string, string | string[]> = {};
    for (const [k, read] of Object.entries(readers)) answers[k] = read();
    const payload = buildPayload(
      s,
      {
        pageId,
        formId,
        idempotencyKey: key,
        landingUrl: location.href,
        referrer: document.referrer,
      },
      v,
      consent.checked,
      token || undefined,
      {
        answers,
        classCode: pickedClass,
        couponCode: couponGet(),
        pax,
        companions: others.map((o) => ({
          fullName: v[o.name] ?? "",
          email: v[o.email] ?? "",
          phone: v[o.phone] ?? "",
        })),
      },
    );
    let out: Outcome;
    try {
      const r = await fetch(
        kind === "order" ? "/api/site/checkout" : "/api/site/form",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        },
      );
      const body = await r.json().catch(() => ({}));
      out = r.ok
        ? kind === "order"
          ? checkoutSuccess(lang, body)
          : formSuccess(lang, body)
        : failure(lang, r.status, body);
    } catch {
      out = failure(lang, 0, {});
    }
    show(out);
    // Browser half of the Meta events the server also queues (same event ids, so Meta
    // counts each once). Lead for a form, InitiateCheckout when the card step opens.
    if (
      out.kind === "go" ||
      out.kind === "embed" ||
      (out.kind === "text" && out.ok)
    ) {
      const fbq = (window as unknown as { fbq?: (...a: unknown[]) => void })
        .fbq;
      if (typeof fbq === "function") {
        try {
          // The order's amount, when the server gave one (MYR, before any coupon).
          const value =
            out.kind !== "text" && out.value !== undefined
              ? { value: out.value, currency: "MYR" }
              : {};
          fbq("track", kind === "order" ? "InitiateCheckout" : "Lead", value, {
            eventID: (kind === "order" ? "checkout:" : "lead:") + key,
          });
        } catch {
          /* tracking must never break the form */
        }
      }
    }
    // A form that was accepted stays disabled; a failure can be retried (same key replays).
    if (!(
      out.kind === "go" ||
      out.kind === "embed" ||
      (out.kind === "text" && out.ok && kind === "form")
    ))
      btn.disabled = false;
    if (out.kind === "text" && !out.ok && siteKey) {
      token = "";
      (
        window as unknown as {
          turnstile?: {
            render: (el: HTMLElement, o: object) => void;
            reset: () => void;
          };
        }
      ).turnstile?.reset();
    }
  };
  form.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && (e.target as HTMLElement).tagName === "INPUT") {
      e.preventDefault();
      if (!btn.disabled) btn.click();
    }
  });
  btn.addEventListener("click", (e) => {
    e.preventDefault();
    const bad = Object.values(inputs).find(
      (i) => i.required && !i.checkValidity(),
    );
    if (bad) return void bad.reportValidity();
    // Required choices (radio / tick-boxes) have no browser tooltip: say it under the question.
    let missing = false;
    for (const f of s.custom) {
      const a = readers[f.key]?.();
      const empty =
        errs[f.key] &&
        (f.kind === "choice" || f.kind === "multi") &&
        f.required &&
        (Array.isArray(a) ? !a.length : !a);
      if (errs[f.key] && (f.kind === "choice" || f.kind === "multi"))
        errs[f.key].textContent = empty ? t(lang, "choose") : "";
      missing ||= !!empty;
    }
    if (missing) return;
    void submit();
  });
  host.replaceChildren(
    table ? el("div", { className: "lead-ocard" }, form) : form,
  );
}

const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

function anims() {
  const items = $$("[data-anim]");
  if (
    !items.length ||
    !animEnabled("IntersectionObserver" in window, reduced())
  )
    return;
  document.documentElement.classList.add("lead-anim");
  const io = new IntersectionObserver(
    (es) => {
      for (const e of es)
        if (e.isIntersecting) {
          e.target.classList.add("in");
          io.unobserve(e.target);
        }
    },
    { threshold: 0.12 },
  );
  items.forEach((i) => io.observe(i));
}

function countdown(root: HTMLElement) {
  const to = root.dataset.cd ?? "";
  const nums = Array.from(root.querySelectorAll("b"));
  const tick = () => {
    const p = countdownParts(to, Date.now());
    if (p.done) {
      clearInterval(timer);
      if (root.dataset.done) root.textContent = root.dataset.done;
      else nums.forEach((n) => (n.textContent = "0"));
      return;
    }
    [p.d, p.h, p.m, p.s].forEach(
      (v, i) => nums[i] && (nums[i].textContent = String(v).padStart(2, "0")),
    );
  };
  const timer = setInterval(tick, 1000);
  tick();
}

function autoplay(root: HTMLElement) {
  if (reduced()) return;
  let paused = false;
  const set = (v: boolean) => () => (paused = v);
  for (const [a, b] of [
    ["mouseenter", "mouseleave"],
    ["focusin", "focusout"],
  ]) {
    root.addEventListener(a, set(true));
    root.addEventListener(b, set(false));
  }
  setInterval(() => {
    if (paused || document.hidden) return;
    const end = root.scrollLeft + root.clientWidth >= root.scrollWidth - 4;
    root.scrollTo({
      left: end ? 0 : root.scrollLeft + root.clientWidth,
      behavior: "smooth",
    });
  }, 5000);
}

function countUp(root: HTMLElement) {
  const to = Number(root.dataset.count);
  if (!isFinite(to) || reduced() || !("IntersectionObserver" in window)) return;
  const io = new IntersectionObserver((es) => {
    if (!es.some((e) => e.isIntersecting)) return;
    io.disconnect();
    const t0 = performance.now();
    const step = (now: number) => {
      const p = Math.min(1, (now - t0) / 1200);
      root.textContent = String(Math.round(to * p));
      if (p < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  });
  io.observe(root);
}

// sessionStorage may throw (private mode); the Set is the in-memory fallback.
const shown = new Set<string>();
const wasSeen = (id: string) => {
  if (shown.has(id)) return true;
  try {
    return sessionStorage.getItem("lead_popup_" + id) === "1";
  } catch {
    return false;
  }
};
const markSeen = (id: string) => {
  shown.add(id);
  try {
    sessionStorage.setItem("lead_popup_" + id, "1");
  } catch {}
};

const FOCUSABLE =
  'a[href],button:not([disabled]),input:not([disabled]),select,textarea,[tabindex]:not([tabindex="-1"])';

let openPopup: (id: string, opener: Element | null) => void = () => {};
let popupIds: string[] = [];

// Runs on every page, with or without popups.
function actions() {
  document.addEventListener("click", (e) => {
    const a = (e.target as Element).closest?.<HTMLElement>("[data-action]");
    if (!a) return;
    const act = a.dataset.action ?? "";
    const tg = buttonTarget(act, { popupIds });
    if (act.startsWith("popup:")) {
      e.preventDefault();
      if (tg.kind === "popup") openPopup(tg.value ?? "", a);
    } else if (tg.kind === "scroll") {
      const dest = document.querySelector(tg.value ?? "");
      if (!dest) return;
      e.preventDefault();
      dest.scrollIntoView({
        behavior: reduced() ? "auto" : "smooth",
        block: "center",
      });
    }
  });
}

function popups() {
  const all = $$('[data-lead="popup"]');
  if (!all.length) return;
  const touch =
    matchMedia("(hover: none)").matches ||
    matchMedia("(pointer: coarse)").matches;
  let isOpen = false;

  const open = (box: HTMLElement, opener: Element | null) => {
    if (isOpen) return;
    isOpen = true;
    markSeen(box.dataset.id ?? "");
    const x = el("button", { type: "button", className: "lead-pop-x" }, "×");
    x.setAttribute("aria-label", "Close");
    const dialog = el("div", { className: "lead-pop-dlg", tabIndex: -1 }, x);
    dialog.setAttribute("role", "dialog");
    dialog.setAttribute("aria-modal", "true");
    dialog.append(...Array.from(box.childNodes));
    const back = el("div", { className: "lead-pop" }, dialog);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") return close();
      if (e.key !== "Tab") return;
      const f = Array.from(dialog.querySelectorAll<HTMLElement>(FOCUSABLE));
      if (!f.length) return e.preventDefault();
      const first = f[0],
        last = f[f.length - 1],
        a = document.activeElement;
      if (e.shiftKey && (a === first || a === dialog)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && a === last) {
        e.preventDefault();
        first.focus();
      }
    };
    function close() {
      document.removeEventListener("keydown", onKey, true);
      box.append(...Array.from(dialog.childNodes).filter((n) => n !== x));
      back.remove();
      isOpen = false;
      (opener as HTMLElement | null)?.focus?.();
    }
    x.addEventListener("click", close);
    back.addEventListener("mousedown", (e) => {
      if (e.target === back) close();
    });
    document.addEventListener("keydown", onKey, true);
    document.body.append(back);
    dialog.focus();
  };

  popupIds = all.map((p) => p.dataset.id ?? "");
  openPopup = (id, opener) => {
    const box = all.find((p) => p.dataset.id === id);
    if (box) open(box, opener);
  };

  const t0 = Date.now();
  const tryOpen = (
    box: HTMLElement,
    exitIntent: boolean,
    timerFired = false,
  ) => {
    const delaySec = Number(box.dataset.delay) || 0;
    // A fired timer counts as elapsed even if the clock reads slightly early.
    const elapsedSec = timerFired
      ? Math.max(delaySec, (Date.now() - t0) / 1000)
      : (Date.now() - t0) / 1000;
    const st = {
      touch,
      elapsedSec,
      exitIntent,
      seen: wasSeen(box.dataset.id ?? ""),
      delaySec,
    };
    if (popupShouldOpen(box.dataset.trigger ?? "", st))
      open(box, document.activeElement);
  };
  for (const box of all) {
    if (box.dataset.trigger === "timer")
      setTimeout(
        () => tryOpen(box, false, true),
        (Number(box.dataset.delay) || 0) * 1000,
      );
  }
  if (!touch) {
    document.addEventListener("mouseout", (e) => {
      if (e.relatedTarget || e.clientY > 0) return;
      for (const box of all)
        if (box.dataset.trigger === "exit") tryOpen(box, true);
    });
  }
}

// HTML blocks that fit their content (render/auto-height.ts).
function autoFrames() {
  const frames = Array.from(
    document.querySelectorAll<HTMLIFrameElement>(".e-embed iframe"),
  );
  window.addEventListener("message", (e) => {
    const height = (e.data as { lpHeight?: unknown } | null)?.lpHeight;
    const f = frames.find((x) => x.contentWindow === e.source);
    if (!f || typeof height !== "number") return;
    f.style.height = `${Math.min(height, 20000)}px`;
    f.style.background = "transparent";
    f.style.borderRadius = "0";
  });
  for (const f of frames) {
    const ask = () => f.contentWindow?.postMessage("lpHeight", "*");
    f.addEventListener("load", ask);
    ask();
  }
}

// Opened at /<page>/#pricing: the browser jumps before lazy images, forms
// and embeds above the section have their height, so the section slides
// away. Keep it in view while the page settles, until the visitor scrolls.
function keepHashInView() {
  let id = "";
  try {
    id = decodeURIComponent(location.hash.slice(1));
  } catch {
    return;
  }
  const target = id ? document.getElementById(id) : null;
  if (!target || typeof ResizeObserver === "undefined") return;
  let done = false;
  const stop = () => {
    done = true;
    ro.disconnect();
  };
  const ro = new ResizeObserver(() => {
    if (!done) target.scrollIntoView({ block: "start" });
  });
  ro.observe(document.body);
  for (const t of ["wheel", "touchstart", "keydown", "mousedown"])
    window.addEventListener(t, stop, { once: true, passive: true });
  window.addEventListener("hashchange", stop, { once: true });
  setTimeout(stop, 5000);
}

// Someone who picked a date on the website keeps it on the way to payment or
// the HRDC form.
function carryClass() {
  const code = askedClass(location.search);
  if (!code) return;
  for (const a of $$("a[href]")) {
    const to = classLink(a.getAttribute("href") ?? "", location.href, code);
    if (to) a.setAttribute("href", to);
  }
}

function init() {
  carryClass();
  autoFrames();
  attribution();
  beacon();
  confirmReturn();
  $$('[data-lead="form"]').forEach((e) => mountForm(e, "form"));
  $$('[data-lead="order"]').forEach((e) => mountForm(e, "order"));
  $$("[data-count]").forEach(countUp);
  $$(".e-cd[data-cd]").forEach(countdown);
  $$('.e-sl[data-autoplay="1"]').forEach(autoplay);
  actions();
  popups();
  anims();
  keepHashInView();
}
if (document.readyState === "loading")
  document.addEventListener("DOMContentLoaded", init);
else init();
