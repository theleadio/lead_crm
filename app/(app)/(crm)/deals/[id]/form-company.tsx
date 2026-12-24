"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import type { CompanyListItem } from "@/lib/companies/types";
import type { ListResponse } from "@/lib/people/types";
import { messageOf } from "./save-field";

// The company from the website form or a pasted reply, to save on the deal: one already in the
// CRM by a similar name, or a new one with the form's address.
export function FormCompany({
  name,
  address,
  pasted,
  onSave,
  onOther,
}: {
  name: string;
  address: string;
  pasted: boolean;
  // Puts the company on the deal. Returns what stopped it.
  onSave: (companyId: string) => Promise<string | void>;
  onOther: () => void;
}) {
  // Null until looked up: until then "Add new" could make a duplicate.
  const [companies, setCompanies] = useState<CompanyListItem[] | null>(null);
  // "" adds it as new.
  const [companyId, setCompanyId] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let ignore = false;
    fetch(
      `/api/companies?filter[similarTo]=${encodeURIComponent(name)}&limit=10`,
    )
      .then(async (res) => {
        if (!res.ok) throw new Error();
        const { data } = (await res.json()) as ListResponse<CompanyListItem>;
        if (ignore) return;
        setCompanies(data);
        setCompanyId(data[0]?.id ?? "");
      })
      .catch(() => {
        if (!ignore)
          setError("Couldn't check the company list. Reload the page.");
      });
    return () => {
      ignore = true;
    };
  }, [name]);

  async function save() {
    setSaving(true);
    setError(null);
    try {
      let id = companyId;
      if (!id) {
        const res = await fetch("/api/companies", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            legalName: name,
            ...(address && { billingAddress: address }),
          }),
        });
        if (!res.ok) {
          setError(await messageOf(res, "Couldn't add this company."));
          return;
        }
        id = (await res.json()).id as string;
        // Kept, so a retry doesn't add it twice.
        setCompanies((all) => [
          ...(all ?? []),
          { id, legalName: name } as CompanyListItem,
        ]);
        setCompanyId(id);
      }
      const message = await onSave(id);
      if (message) setError(message);
    } catch {
      setError("Couldn't save — check your connection.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="border-line space-y-3 rounded-md border p-3 text-sm">
      <p className="text-ink-muted text-xs">
        {pasted
          ? "Found in the pasted reply."
          : "The company filled this in on the website."}{" "}
        Check it, then press Save company.
      </p>
      <label className="block">
        Company
        <select
          value={companyId}
          disabled={saving || !companies}
          onChange={(e) => setCompanyId(e.target.value)}
          className="border-line-strong bg-surface-sunken text-ink mt-1 h-9 w-full rounded-sm border px-3 text-sm"
        >
          <option value="">Add new: {name}</option>
          {companies?.map((c) => (
            <option key={c.id} value={c.id}>
              {c.legalName}
            </option>
          ))}
        </select>
      </label>
      {address && (
        <p>
          <span className="text-ink-muted block text-xs">
            Company address (saved only when the company is added new)
          </span>
          {address}
        </p>
      )}
      {error && (
        <p role="alert" className="text-danger">
          {error}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button type="button" disabled={saving || !companies} onClick={save}>
          {saving ? "Saving…" : "Save company"}
        </Button>
        <Button
          type="button"
          variant="outline"
          disabled={saving}
          onClick={onOther}
        >
          Choose another company
        </Button>
      </div>
    </div>
  );
}
