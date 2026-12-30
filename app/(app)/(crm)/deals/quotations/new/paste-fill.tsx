"use client";

import { useState } from "react";
import { flushSync } from "react-dom";
import { Button } from "@/components/ui/button";
import { quotationFromPaste, type Filled } from "@/lib/quotations/paste";

// The boxes a paste always leaves filled or empty, and the label staff see.
const NEEDED: Record<string, string> = {
  companyName: "Company name",
  street: "Billing address",
  postcode: "Postcode",
  city: "City",
  state: "State",
  contactName: "Contact name",
  contactEmail: "Contact email",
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

export function PasteFill({ children }: { children: React.ReactNode }) {
  const [text, setText] = useState("");
  const [result, setResult] = useState<string[] | null>(null);
  // The needed boxes still empty, kept up to date as staff type.
  const [empty, setEmpty] = useState<string[]>([]);

  function typed(area: HTMLElement) {
    const form = area.querySelector("form");
    if (!form || !empty.length) return;
    setEmpty((keys) =>
      keys.filter((k) => {
        const box = form.elements.namedItem(k);
        return box instanceof HTMLInputElement && !box.value.trim();
      }),
    );
  }

  function sort(area: HTMLElement) {
    const form = area.querySelector("form");
    if (!form) return;
    const { values, notes } = quotationFromPaste(text);
    if (
      !Object.entries(values).some(([k, v]) => k !== "pax" && v) &&
      !values.pax
    ) {
      setEmpty([]);
      setResult(["Nothing found. Fill in the boxes by hand."]);
      return;
    }
    setTimeout(() => fill(form, values));
    setEmpty(Object.keys(NEEDED).filter((k) => !values[k]));
    setResult(["Filled in below. Check every box before saving.", ...notes]);
  }

  return (
    <div
      className="space-y-4"
      data-paste
      onInput={(e) => typed(e.currentTarget)}
    >
      <div className="space-y-2 text-sm">
        <label htmlFor="quotation-paste" className="font-medium">
          Paste the company&apos;s message (optional)
        </label>
        <textarea
          id="quotation-paste"
          rows={5}
          maxLength={20000}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Company, address, contact person, participants…"
          className="border-line-strong bg-surface block w-full rounded-md border px-3 py-2"
        />
        <Button
          type="button"
          variant="outline"
          disabled={!text.trim()}
          onClick={(e) => sort(e.currentTarget.closest("[data-paste]")!)}
        >
          Sort details
        </Button>
        {result && (
          <ul role="status" className="text-ink-muted">
            {result.map((line) => (
              <li key={line}>{line}</li>
            ))}
            {empty.length > 0 && (
              <li>Still empty: {empty.map((k) => NEEDED[k]).join(", ")}.</li>
            )}
          </ul>
        )}
      </div>
      {children}
    </div>
  );
}
