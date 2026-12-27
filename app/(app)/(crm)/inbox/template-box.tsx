"use client";

import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { fillTemplate, type WatiTemplate } from "@/lib/wati/templates-shared";

const FIELD =
  "border-line-strong bg-surface-sunken text-ink focus-visible:outline-focus-ring w-full rounded-sm border px-2.5 text-sm focus-visible:outline-2 focus-visible:outline-offset-2";

// An approved WATI template from the inbox (POST …/template): what staff
// send once the free-reply window has closed. The list comes from WATI when
// the box is opened (GET /api/inbox/templates, kept by the server for a few
// minutes). Staff pick one, fill its variables and see the finished message
// before sending; it cannot be sent while a variable is empty.
export function TemplateBox({
  conversationId,
  greetingName,
  windowOpen,
  consentWarning = false,
}: {
  conversationId: string;
  greetingName: string;
  windowOpen: boolean;
  // They never wrote to us and have no WhatsApp marketing consent: warn only.
  consentWarning?: boolean;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(!windowOpen);
  const [list, setList] = useState<WatiTemplate[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [values, setValues] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(
    null,
  );

  // Loaded once, when the box is opened.
  useEffect(() => {
    if (!open || list || loadError) return;
    let live = true;
    fetch("/api/inbox/templates", { cache: "no-store" })
      .then(async (res) => {
        const data = await res.json().catch(() => null);
        if (!live) return;
        if (!res.ok)
          setLoadError(
            data?.error?.message ?? "Couldn't load WATI's templates.",
          );
        else setList((data?.templates ?? []) as WatiTemplate[]);
      })
      .catch(() => live && setLoadError("Couldn't load WATI's templates."));
    return () => {
      live = false;
    };
  }, [open, list, loadError]);

  const template = useMemo(
    () => list?.find((t) => t.name === name) ?? null,
    [list, name],
  );
  const missing = template
    ? template.params.filter((p) => !values[p]?.trim())
    : [];
  const preview = template
    ? [template.header, template.body, template.footer]
        .filter(Boolean)
        .map((t) => fillTemplate(t as string, values))
        .join("\n\n")
    : "";

  if (!open)
    return (
      <Button variant="link" className="px-0" onClick={() => setOpen(true)}>
        Send a WhatsApp template instead
      </Button>
    );

  return (
    <form
      className="space-y-2 text-sm"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!template || missing.length) return;
        setBusy(true);
        setMessage(null);
        const res = await fetch(
          `/api/conversations/${conversationId}/template`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              template: template.name,
              params: template.params.map((p) => ({
                name: p,
                value: values[p].trim(),
              })),
            }),
          },
        ).catch(() => null);
        setBusy(false);
        if (!res) {
          setMessage({
            ok: false,
            text: "Couldn't send — check your connection. It may not have gone out.",
          });
          return;
        }
        if (!res.ok) {
          const data = await res.json().catch(() => null);
          setMessage({
            ok: false,
            text: data?.error?.message ?? "Couldn't send. Try again.",
          });
          router.refresh();
          return;
        }
        setName("");
        setValues({});
        setMessage({
          ok: true,
          text: "Sent to WATI. Delivery shows in the chat.",
        });
        router.refresh();
      }}
    >
      {message && (
        <p
          role={message.ok ? "status" : "alert"}
          className={
            message.ok
              ? "text-ink-muted"
              : "border-danger bg-danger-soft text-danger rounded-md border px-3 py-2"
          }
        >
          {message.text}
        </p>
      )}
      {loadError && (
        <p
          role="alert"
          className="border-danger bg-danger-soft text-danger rounded-md border px-3 py-2"
        >
          {loadError}
        </p>
      )}
      <label className="block space-y-1">
        <span className="font-medium">Template</span>
        <select
          className={`${FIELD} h-9`}
          value={name}
          disabled={!list}
          onChange={(e) => {
            const t = list?.find((x) => x.name === e.target.value);
            setName(e.target.value);
            // "name" is the customer's name; the rest staff fill in.
            setValues(
              Object.fromEntries(
                (t?.params ?? []).map((p) => [
                  p,
                  p === "name" ? greetingName : "",
                ]),
              ),
            );
          }}
        >
          <option value="">
            {list ? "Choose an approved template" : "Loading templates…"}
          </option>
          {list?.map((t) => (
            <option key={t.name} value={t.name}>
              {t.name}
              {t.language ? ` · ${t.language}` : ""}
              {t.category ? ` · ${t.category.toLowerCase()}` : ""}
            </option>
          ))}
        </select>
      </label>
      {template?.params.map((p) => (
        <label key={p} className="block space-y-1">
          <span className="font-medium">{p}</span>
          <input
            className={`${FIELD} h-9`}
            maxLength={1000}
            value={values[p] ?? ""}
            onChange={(e) => setValues({ ...values, [p]: e.target.value })}
          />
        </label>
      ))}
      {template && (
        <div className="border-line bg-surface-sunken rounded-md border p-3">
          <p className="text-ink-muted mb-1 text-xs">
            This is what they will receive
          </p>
          <p className="whitespace-pre-wrap">{preview}</p>
        </div>
      )}
      {template && missing.length > 0 && (
        <p className="text-ink-muted">Fill in: {missing.join(", ")}.</p>
      )}
      {consentWarning && (
        <p
          role="note"
          className="border-warning bg-warning-soft text-warning rounded-md border p-3"
        >
          This person has never messaged us and hasn&apos;t agreed to WhatsApp
          marketing. Only send a message they&apos;d expect, such as a reply to
          their enquiry or a class reminder.
        </p>
      )}
      <Button type="submit" disabled={busy || !template || missing.length > 0}>
        {busy ? "Sending…" : "Send template"}
      </Button>
    </form>
  );
}
