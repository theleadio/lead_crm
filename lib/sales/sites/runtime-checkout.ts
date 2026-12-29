// The checkout form of an order block with layout "table" (design approved by
// Shawn, 29 Dec 2026): class date and pax, who is paying, who is attending,
// then the amount and the pay button. Inlined before runtime-dom.ts by
// scripts/sales/build-runtime.ts. Builds DOM with createElement/textContent
// only. The numbers shown here are a preview: the server works out what is
// charged (register.ts).
import {
  askedPax,
  askedClass,
  classDates,
  couponOff,
  pairFor,
  paxMax,
  paxTotals,
  t,
} from "./runtime-core.ts";
import type { Companion, FormSettings, Lang, PaxRule } from "./runtime-core.ts";

export type FormControl =
  HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;

type El = <K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props?: Record<string, unknown>,
  ...kids: (Node | string)[]
) => HTMLElementTagNameMap[K];

export type CheckoutDeps = {
  el: El;
  form: HTMLElement;
  s: FormSettings;
  lang: Lang;
  inputs: Record<string, FormControl>;
  errs: Record<string, HTMLElement>;
  phones: Record<string, () => string>;
  phoneBox: (i: HTMLInputElement) => { wrap: HTMLElement; value: () => string };
  // The page's own extra questions, drawn into the buyer's box.
  custom: (into: HTMLElement) => void;
  // What the pay button says before the price is known.
  payLabel: string;
};

const STATES = [
  "Johor",
  "Kedah",
  "Kelantan",
  "Melaka",
  "Negeri Sembilan",
  "Pahang",
  "Perak",
  "Perlis",
  "Pulau Pinang",
  "Sabah",
  "Sarawak",
  "Selangor",
  "Terengganu",
  "Kuala Lumpur",
  "Labuan",
  "Putrajaya",
];
const HRDC_URL = "https://thelead.io/hrdc/";

const BILLING = [
  "companyName",
  "registrationNo",
  "tin",
  "street",
  "postcode",
  "city",
  "state",
  "billingEmail",
  "sstNo",
];

type ClassFacts = {
  price: number | null;
  seatsLeft: number | null;
  full: boolean;
  rule: PaxRule | null;
  dates: string;
  info: string;
};

export function buildCheckout(d: CheckoutDeps) {
  const { el, s, lang, inputs, errs, phones } = d;
  const say = (k: string, vars: Record<string, string | number> = {}) =>
    Object.entries(vars).reduce(
      (out, [key, v]) => out.split(`{${key}}`).join(String(v)),
      t(lang, k),
    );
  const money = (n: number) =>
    "RM" +
    n.toLocaleString("en-MY", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
  const short = (n: number) => money(n).replace(/\.00$/, "");
  const errorBox = (name: string) => {
    const err = el("div", { role: "alert", className: "lead-err" });
    errs[name] = err;
    return err;
  };

  const facts: Record<string, ClassFacts> = {};
  const wanted = askedClass(location.search);
  let classCode =
    s.classCodes.find((c) => c && c === wanted) ??
    s.classCodes.find((c) => c) ??
    "";
  // What the visitor last chose; the picker may show fewer (seats, rules).
  let wantedPax = askedPax(location.search);
  let company = false;
  let applied: {
    code: string;
    percentOff: number | null;
    amountOffSen: number | null;
  } | null = null;
  let button: HTMLButtonElement | null = null;

  const maxFor = () => {
    const f = facts[classCode];
    return paxMax(s, classCode, f?.seatsLeft ?? null, f?.rule ?? null);
  };
  const pax = () => Math.max(1, Math.min(wantedPax, maxFor()));

  const box = (title: string, ...kids: Node[]) => {
    const section = el("div", { className: "lead-box" });
    if (title) section.append(el("div", { className: "lead-h" }, title));
    section.append(...kids);
    d.form.append(section);
    return section;
  };

  // One labelled field.
  const field = (
    into: HTMLElement,
    name: string,
    label: string,
    control: FormControl,
    phone = false,
  ) => {
    control.name = name;
    inputs[name] = control;
    let shown: HTMLElement = control;
    if (phone && control instanceof HTMLInputElement) {
      const tel = d.phoneBox(control);
      phones[name] = tel.value;
      shown = tel.wrap;
    }
    into.append(
      el("label", { className: "lead-f" }, label, shown),
      errorBox(name),
    );
    return control;
  };

  // Name, email, WhatsApp number: the buyer or one other person.
  const person = (
    into: HTMLElement,
    names: [string, string, string],
    mine: boolean,
  ) => {
    const auto = (v: string) => (mine ? v : "off");
    return [
      field(
        into,
        names[0],
        say("fullName"),
        el("input", {
          type: "text",
          autocomplete: auto("name"),
          placeholder: say(mine ? "yourName" : "certName"),
        }),
      ),
      field(
        into,
        names[1],
        say("email"),
        el("input", {
          type: "email",
          autocomplete: auto("email"),
          placeholder: "name@example.com",
        }),
      ),
      field(
        into,
        names[2],
        say("whatsappNumber"),
        el("input", {
          type: "tel",
          autocomplete: auto("tel-national"),
          placeholder: "12 345 6789",
        }),
        true,
      ),
    ];
  };

  // ---- class date and pax ----------------------------------------------------
  const dateSel = el("select", { className: "lead-big" });
  dateSel.name = "classCode";
  const info = el("div", { className: "lead-info" });
  const paxSel = el("select", { className: "lead-big lead-pax" });
  const paxWrap = el("label", { className: "lead-f" }, say("pax"), paxSel);
  box(
    "",
    el("label", { className: "lead-f" }, say("classDate"), dateSel),
    info,
    errorBox("classCode"),
    paxWrap,
  );

  // ---- who is paying ----------------------------------------------------------
  const choice = (label: string, value: boolean) => {
    const b = el("button", { type: "button" }, label);
    b.addEventListener("click", () => {
      company = value;
      draw();
    });
    return b;
  };
  const selfBtn = choice(say("paySelf"), false);
  const companyBtn = choice(say("payCompany"), true);
  const selfNote = el("div", { className: "lead-info" }, say("selfNote"));
  const companyBox = el("div", { className: "lead-inner" });
  const companyNote = el(
    "div",
    { className: "lead-info" },
    say("companyNote") + " ",
    el("a", { href: HRDC_URL }, say("applyHrdc")),
  );
  const required: FormControl[] = [];
  for (const key of BILLING) {
    const control =
      key === "state"
        ? el(
            "select",
            {},
            el("option", { value: "" }, "—"),
            ...STATES.map((x) => el("option", { value: x }, x)),
          )
        : el("input", {
            type: key === "billingEmail" ? "email" : "text",
          });
    if (control instanceof HTMLInputElement) {
      if (key === "postcode")
        Object.assign(control, { inputMode: "numeric", pattern: "[0-9]{5}" });
      if (key === "tin") control.pattern = "[A-Za-z0-9 \\-]{11,18}";
      if (key === "companyName") control.autocomplete = "organization";
    }
    field(companyBox, "billing_" + key, say("b_" + key), control);
    if (key !== "sstNo") required.push(control);
  }
  box(
    say("whoPays"),
    el("div", { className: "lead-seg" }, selfBtn, companyBtn),
    selfNote,
    companyBox,
    companyNote,
  );

  // ---- who is attending ---------------------------------------------------------
  // A company's contact person has a box of their own, so that someone who is
  // not coming never sits under "Who is attending?".
  const contactBox = box(say("contactPerson"));
  const detailsBox = box(say("yourDetails"));
  const heading = detailsBox.firstElementChild as HTMLElement;
  const buyerCard = el("div", { className: "lead-inner" });
  const buyerTitle = el("div", { className: "lead-h3" });
  buyerCard.append(buyerTitle);
  const buyer = person(buyerCard, ["fullName", "email", "phone"], true);
  if (s.fields.includes("company"))
    field(buyerCard, "companyName", say("companyName"), el("input", {}));
  if (s.fields.includes("jobTitle"))
    field(buyerCard, "jobTitle", say("jobTitle"), el("input", {}));
  if (s.fields.includes("message"))
    field(buyerCard, "message", say("message"), el("textarea", { rows: 3 }));
  d.custom(buyerCard);
  const attendingBox = el("input", { type: "checkbox" });
  const attendingRow = el(
    "label",
    { className: "lead-check" },
    attendingBox,
    say("alsoAttending"),
  );
  buyerCard.append(attendingRow);
  // With 1 pax the contact person is usually the one coming, so the box starts
  // ticked; more pax start unticked. Once touched, it stays as they left it.
  let attendingSet = false;
  attendingBox.addEventListener("change", () => {
    attendingSet = true;
    draw();
  });
  const list = el("div", { className: "lead-people" });
  detailsBox.append(buyerCard, list);

  // Field names as the server reads them (companionField in checkout.ts).
  const nameOf = (base: string, n: number) => (n === 2 ? base : `${base}_${n}`);
  const namesOf = (n: number): [string, string, string] => [
    nameOf("companionFullName", n),
    nameOf("companionEmail", n),
    nameOf("companionPhone", n),
  ];
  type Card = { node: HTMLElement; inputs: FormControl[] };
  const cards = new Map<string, Card>();
  // Pax 1 of a company order is open; everyone else is folded until tapped.
  const card = (n: number): Card => {
    const key = String(n);
    let c = cards.get(key);
    if (c) return c;
    const body = el("div", { className: "lead-body" });
    const node =
      n === 1
        ? el(
            "div",
            { className: "lead-inner" },
            el("div", { className: "lead-h3" }, say("paxN", { n })),
            body,
          )
        : el(
            "details",
            { className: "lead-inner" },
            el(
              "summary",
              {},
              say("paxN", { n }) + " ",
              el("span", {}, say("tapFill")),
            ),
            body,
          );
    c = { node, inputs: person(body, namesOf(n), false) };
    cards.set(key, c);
    // Kept in pax order whatever order they were first asked for.
    const after = [...cards.keys()]
      .map(Number)
      .filter((k) => k > n)
      .sort((a, b) => a - b)[0];
    list.insertBefore(
      node,
      after === undefined ? null : cards.get(String(after))!.node,
    );
    return c;
  };
  const attending = () => !company || attendingBox.checked;
  const attendees = () => {
    const out: number[] = [];
    for (let n = attending() ? 2 : 1; n <= pax(); n++) out.push(n);
    return out;
  };

  // ---- pay ---------------------------------------------------------------------
  const lines = el("div", { className: "lead-paybox" });
  const pay = box(say("payTitle"), lines);
  const couponMsg = el("div", { role: "status", className: "lead-info" });
  if (s.coupon) {
    const code = el("input", {
      type: "text",
      placeholder: say("coupon"),
      maxLength: 40,
      autocomplete: "off",
    });
    code.setAttribute("aria-label", say("coupon"));
    const apply = el("button", { type: "button" }, say("apply"));
    const run = async () => {
      const v = code.value.trim();
      if (!v) return;
      apply.disabled = true;
      let message = "coupon_unavailable";
      applied = null;
      try {
        const r = await fetch("/api/site/coupon", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ code: v }),
        });
        const b = await r.json().catch(() => ({}));
        if (r.ok && b) {
          const pct = typeof b.percentOff === "number" ? b.percentOff : null;
          const amt =
            typeof b.amountOffSen === "number" ? b.amountOffSen : null;
          if (pct !== null || amt !== null)
            applied = { code: v, percentOff: pct, amountOffSen: amt };
          message = applied ? "coupon_ok" : "coupon_invalid";
        } else if (r.status === 404) message = "coupon_invalid";
      } catch {
        /* message already says it could not be checked */
      }
      couponMsg.textContent = say(message);
      apply.disabled = false;
      draw();
    };
    apply.addEventListener("click", run);
    code.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        e.stopPropagation();
        void run();
      }
    });
    pay.append(
      el(
        "details",
        { className: "lead-coupon-fold" },
        el("summary", {}, say("haveCoupon")),
        el("div", { className: "lead-coupon" }, code, apply),
        couponMsg,
      ),
    );
  }

  // ---- drawing --------------------------------------------------------------------
  const drawDates = () => {
    const names = s.classCodes.map(
      (c, i) => facts[c]?.dates || s.labels?.[i] || c,
    );
    dateSel.replaceChildren(
      ...s.classCodes.map((code, i) => {
        const f = facts[code];
        // Two classes on one day are told apart by their language and place.
        const twin = names.filter((x) => x === names[i]).length > 1;
        const text = !code
          ? `${s.labels?.[i] ?? ""} ${say("notOpen")}`.trim()
          : names[i] +
            (twin && f?.info ? ` · ${f.info}` : "") +
            (f?.full ? ` (${say("classFull")})` : "");
        return el(
          "option",
          { value: code, disabled: !code || !!f?.full },
          text,
        );
      }),
    );
    dateSel.value = classCode;
  };

  const draw = () => {
    drawDates();
    const f = facts[classCode];
    info.textContent = f?.info ?? "";
    const pair = classCode ? pairFor(s, classCode) : null;
    const rule = f?.rule ?? null;
    const price = f?.price ?? null;
    const max = maxFor();
    paxSel.replaceChildren();
    for (let n = 1; n <= max; n++) {
      const sum = paxTotals(price, pair, n, rule, s.many);
      let label = say("paxCount", { n });
      if (sum) {
        // Mastery classes (a rule with no discount) show the order total only
        // (Shawn, 29 Dec); the others also say the price each.
        const mastery = !!rule && !rule.offMyr.some(Boolean);
        label +=
          n > 1 && !mastery && !(n === 2 && pair !== null)
            ? ` · ${say("totalEach", { total: short(sum.total), price: short(sum.total / n) })}`
            : ` · ${short(sum.total)}`;
      }
      paxSel.append(el("option", { value: String(n) }, label));
    }
    const count = pax();
    paxSel.value = String(count);
    paxWrap.hidden = max < 2;

    selfBtn.setAttribute("aria-pressed", String(!company));
    companyBtn.setAttribute("aria-pressed", String(company));
    selfNote.hidden = company;
    companyBox.hidden = companyNote.hidden = !company;
    for (const c of required) c.required = company;

    heading.textContent = say(company ? "whoAttending" : "yourDetails");
    buyerTitle.textContent = say("paxYou");
    buyerTitle.hidden = company;
    contactBox.hidden = !company;
    if (company && buyerCard.parentElement !== contactBox)
      contactBox.append(buyerCard);
    else if (!company && buyerCard.parentElement !== detailsBox)
      detailsBox.insertBefore(buyerCard, list);
    attendingRow.hidden = !company;
    if (!attendingSet) attendingBox.checked = count === 1;
    for (const c of buyer) c.required = true;
    const shown = attendees();
    // A contact person who is the only one coming leaves nobody else to list.
    detailsBox.hidden = company && !shown.length;
    for (const n of shown) card(n);
    for (const [key, c] of cards) {
      const on = shown.includes(Number(key));
      c.node.hidden = !on;
      for (const i of c.inputs) i.required = on;
    }

    // The amount.
    const sum = paxTotals(price, pair, count, rule, s.many);
    const row = (a: string, b: string, cls = "lead-sl") =>
      el("div", { className: cls }, el("span", {}, a), el("span", {}, b));
    let total: number | null = null;
    lines.replaceChildren();
    if (sum && price !== null) {
      const coupon = applied ? couponOff(sum.gross, applied) : 0;
      // The bigger of the two, never both.
      const useCoupon = !!applied && (!sum.off || coupon > sum.off);
      total =
        Math.round((sum.gross - (useCoupon ? coupon : sum.off)) * 100) / 100;
      lines.append(
        row(
          count === 2 && pair !== null
            ? say("paxCount", { n: 2 })
            : `${money(price)} × ${s.many ? count : 1}`,
          money(sum.gross),
        ),
      );
      if (useCoupon)
        lines.append(
          row(
            `${say("discount")} (${applied!.code})`,
            "−" + money(coupon),
            "lead-sl lead-off",
          ),
        );
      else if (sum.off)
        lines.append(
          row(
            say("paxOff", { x: sum.off / count, n: count }),
            "−" + money(sum.off),
            "lead-sl lead-off",
          ),
        );
      // SST is inside the price.
      const sst = Math.round((total - total / 1.08) * 100) / 100;
      const tot = row(say("total"), money(total), "lead-tot");
      tot.firstElementChild!.append(
        el("small", {}, " " + say("inclSst", { x: money(sst) })),
      );
      lines.append(tot);
      if (applied && !useCoupon)
        lines.append(
          el("div", { className: "lead-info" }, say("couponSmaller")),
        );
    }
    lines.hidden = total === null;
    if (button)
      button.textContent =
        total === null ? d.payLabel : say("payAmount", { x: money(total) });
  };

  dateSel.addEventListener("change", () => {
    classCode = dateSel.value;
    errs.classCode.textContent = "";
    draw();
  });
  paxSel.addEventListener("change", () => {
    wantedPax = Number(paxSel.value);
    draw();
  });

  s.classCodes.forEach((code) => {
    if (!code) return;
    fetch("/api/site/class/" + encodeURIComponent(code))
      .then((x) => (x.ok ? x.json() : null))
      .then((c) => {
        if (!c || typeof c !== "object") return;
        const price = Number(c.priceMyr);
        const r = c.paxRule;
        facts[code] = {
          price: c.priceMyr != null && Number.isFinite(price) ? price : null,
          seatsLeft: typeof c.seatsLeft === "number" ? c.seatsLeft : null,
          full: c.status === "full",
          rule:
            r && typeof r.maxPax === "number" && Array.isArray(r.offMyr)
              ? r
              : null,
          dates: classDates(
            lang,
            String(c.startDate ?? ""),
            String(c.endDate ?? ""),
          ),
          info: [
            c.language === "en" || c.language === "zh"
              ? say("lang_" + c.language)
              : "",
            typeof c.venue === "string" ? c.venue : "",
          ]
            .filter(Boolean)
            .join(" · "),
        };
        if (facts[code].full && classCode === code) {
          const open = s.classCodes.find((x) => x && !facts[x]?.full);
          classCode = open ?? "";
          // The date the visitor came for is gone: say so.
          if (code === wanted)
            errs.classCode.textContent = `${facts[code].dates}: ${say("full")}`;
        }
        draw();
      })
      .catch(() => {});
  });
  draw();

  return {
    // Where the consent box, the pay button and the note go.
    pay,
    setButton(b: HTMLButtonElement) {
      button = b;
      draw();
    },
    // Opens a folded box holding this field, so its message can be seen.
    reveal(control: FormControl) {
      const fold = control.closest("details");
      if (fold) fold.open = true;
    },
    // What the order is, read at submit time.
    state(v: Record<string, string>): {
      classCode: string;
      pax: number;
      couponCode: string;
      attending: boolean;
      billing?: Record<string, string>;
      companions: Companion[];
    } {
      return {
        classCode,
        pax: pax(),
        couponCode: applied?.code ?? "",
        attending: attending(),
        ...(company
          ? {
              billing: Object.fromEntries(
                BILLING.map((k) => [k, v["billing_" + k] ?? ""]),
              ),
            }
          : {}),
        companions: attendees().map((n) => {
          const [name, email, phone] = namesOf(n);
          return {
            fullName: v[name] ?? "",
            email: v[email] ?? "",
            phone: v[phone] ?? "",
          };
        }),
      };
    },
  };
}
