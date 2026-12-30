"use client";

import { useState } from "react";
import { flushSync } from "react-dom";
import { Button } from "@/components/ui/button";
import { billingLines } from "@/lib/quotations/address";
import { quotationFromPaste, type Filled } from "@/lib/quotations/paste";
import styles from "./paste-fill.module.css";

// The boxes a paste always leaves filled or empty, and the label staff see.
const NEEDED: Record<string, string> = {
  companyName: "Company name",
  street: "Billing address",
  postcode: "Postcode",
  city: "City",
  state: "State",
  contactName: "Contact name",
  contactEmail: "Contact email",
  pax: "Number of pax",
};

// React only sees a value set this way as typing, so the pax price follows.
function type(box: HTMLInputElement, value: string) {
  Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    "value",
  )!.set!.call(box, value);
  box.dispatchEvent(new Event("input", { bubbles: true }));
}

function fill(form: HTMLFormElement, values: Filled["values"]) {
  const box = (name: string) => form.elements.namedItem(name);
  const put = (name: string, value: string) => {
    const el = box(name);
    if (el instanceof HTMLInputElement) type(el, value);
  };
  // Pax first, and on screen at once: it decides how many name boxes there are.
  // (Called from a timeout, outside React's click, so it can flush.)
  flushSync(() => put("pax", values.pax));
  for (let i = 0; box(`fullName_${i}`); i++)
    for (const k of ["fullName", "email", "phone"])
      put(`${k}_${i}`, values[`${k}_${i}`] ?? "");
  for (const [name, value] of Object.entries(values))
    if (name !== "pax" && !name.includes("_")) put(name, value);
  const names = form.querySelector("details");
  if (names && values.fullName_0) names.open = true;
}

const read = (form: HTMLFormElement, name: string) => {
  const box = form.elements.namedItem(name);
  return box instanceof HTMLInputElement ? box.value.trim() : "";
};

// Shown at once, and kept while staff work in it.
const keep = (form: HTMLFormElement, name: string) => {
  const box = form.elements.namedItem(name);
  if (box instanceof HTMLInputElement)
    box.closest<HTMLElement>("[data-field]")!.dataset.missing = "";
};

export function PasteFill({
  children,
  filled = false,
}: {
  children: React.ReactNode;
  // Already filled from a moved deal: straight to checking.
  filled?: boolean;
}) {
  const [step, setStep] = useState<"paste" | "check">(
    filled ? "check" : "paste",
  );
  const [all, setAll] = useState(filled);
  const [text, setText] = useState("");
  const [result, setResult] = useState<string[] | null>(null);
  // The needed boxes still empty, kept up to date as staff type.
  const [empty, setEmpty] = useState<string[]>([]);
  const [who, setWho] = useState({
    company: "",
    contact: "",
    address: [] as string[],
  });

  function summary(form: HTMLFormElement) {
    setWho({
      company: read(form, "companyName"),
      contact: [read(form, "contactName"), read(form, "contactEmail")]
        .filter(Boolean)
        .join(" · "),
      address: billingLines({
        street: read(form, "street"),
        postcode: read(form, "postcode"),
        city: read(form, "city"),
        state: read(form, "state"),
      }),
    });
  }

  function typed(area: HTMLElement) {
    const form = area.querySelector("form");
    if (!form) return;
    summary(form);
    setEmpty((keys) => keys.filter((k) => !read(form, k)));
  }

  function sort(area: HTMLElement) {
    const form = area.querySelector("form");
    if (!form) return;
    const { values, notes } = quotationFromPaste(text);
    if (
      !Object.entries(values).some(([k, v]) => k !== "pax" && v) &&
      !values.pax
    ) {
      setResult(["Nothing found. Fill in the boxes by hand."]);
      return;
    }
    const missing = Object.keys(NEEDED).filter((k) => !values[k]);
    setTimeout(() => {
      fill(form, values);
      for (const k of missing) keep(form, k);
      summary(form);
    });
    setEmpty(missing);
    setResult(notes);
    setStep("check");
  }

  return (
    <div
      className={`${styles.steps} space-y-4`}
      data-paste
      data-step={step}
      data-all={all}
      onInput={(e) => typed(e.currentTarget)}
      onFocus={(e) => {
        const field = (e.target as HTMLElement).closest<HTMLElement>(
          "[data-field]",
        );
        if (field) field.dataset.missing = "";
      }}
    >
      <ol className="grid grid-cols-3 gap-2 text-sm">
        {["1 Paste", "2 Check", "3 Send"].map((name, i) => (
          <li
            key={name}
            aria-current={(step === "paste") === (i === 0) && i < 2}
            className="border-line text-ink-muted aria-[current=true]:border-primary aria-[current=true]:text-ink border-t-4 pt-1 aria-[current=true]:font-semibold"
          >
            {name}
          </li>
        ))}
      </ol>
      {step === "paste" ? (
        <div className="space-y-3">
          <label
            htmlFor="quotation-paste"
            className="block text-sm font-medium"
          >
            Paste the company&apos;s message
          </label>
          <textarea
            id="quotation-paste"
            rows={8}
            maxLength={20000}
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Company, address, contact person, participants…"
            className="border-line-strong bg-surface block w-full rounded-md border-2 border-dashed px-3 py-2"
          />
          <Button
            type="button"
            size="lg"
            className="w-full"
            disabled={!text.trim()}
            onClick={(e) => sort(e.currentTarget.closest("[data-paste]")!)}
          >
            Sort details
          </Button>
          <Button
            type="button"
            variant="link"
            onClick={() => {
              setStep("check");
              setAll(true);
            }}
          >
            Type it in by hand instead
          </Button>
          {result && <p role="status">{result[0]}</p>}
        </div>
      ) : (
        <div className="space-y-2">
          {who.company && (
            <p className="text-lg font-semibold">
              {who.company}
              <span className="text-ink-muted block text-sm font-normal">
                {who.contact}
              </span>
              {who.address.length > 0 && (
                <span className="text-ink-muted block text-sm font-normal">
                  {who.address.join(", ")}
                </span>
              )}
            </p>
          )}
          {result && result.length > 0 && (
            <ul role="status" className="text-ink-muted text-sm">
              {result.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          )}
          {empty.length > 0 && (
            <p role="status" className="text-warning text-sm font-medium">
              Still empty: {empty.map((k) => NEEDED[k]).join(", ")}.
            </p>
          )}
          {result && empty.length === 0 && (
            <p role="status" className="text-sm font-medium">
              ✓ All set
            </p>
          )}
          <div className="flex flex-wrap gap-x-4">
            <Button type="button" variant="link" onClick={() => setAll(!all)}>
              {all ? "Show less" : "Show or edit all details"}
            </Button>
            <Button
              type="button"
              variant="link"
              onClick={() => setStep("paste")}
            >
              Paste again
            </Button>
          </div>
        </div>
      )}
      {children}
    </div>
  );
}
