// Spec §9.15 Templates, §6: templates have no table here, so this tab only
// says where they are edited. Read-only on purpose.
//
// shortcut: WATI's general sign-in address; swap in the account's own link
// once Shawn confirms it.
const WATI_URL = "https://app.wati.io/";

import Link from "next/link";
import { deleteTemplateAction } from "../email/actions";
import { listUserTemplates } from "@/lib/sales/email/marketing";
import { EMAIL_TEMPLATES } from "@/lib/sales/email/templates";

const RESEND_URL = "https://resend.com/templates";

// The automation emails live in Resend. The automation sends the template
// whose id is "<name>-<language>", so the names here must match Resend's.
const AUTOMATION_EMAILS = [
  {
    name: "class-confirmation",
    label: "Class confirmation",
    when: "When an enrolment is confirmed",
  },
  {
    name: "payment-reminder",
    label: "Payment reminder",
    when: "A day after a seat is reserved, if still unpaid",
  },
  {
    name: "class-reminder",
    label: "Class reminder",
    when: "7, 3 and 1 days before a class",
  },
];

export async function TemplatesTab() {
  const mine = await listUserTemplates().catch(() => []);
  return (
    <div className="border-line bg-surface-raised max-w-2xl space-y-4 rounded-md border p-5 text-sm">
      <section className="space-y-1">
        <h2 className="font-semibold">WhatsApp templates</h2>
        <p className="text-ink-muted">
          WhatsApp templates have to be approved by Meta, so they are written
          and edited in WATI. Changes there show up in the CRM inbox once Meta
          approves them.
        </p>
        <a
          href={WATI_URL}
          target="_blank"
          rel="noreferrer"
          className="text-blue-ink inline-block underline"
        >
          Open WATI
        </a>
      </section>
      <section className="space-y-2">
        <h2 className="font-semibold">Automation emails</h2>
        <p className="text-ink-muted">
          Sent by automations, in English and Chinese. The wording is edited in
          Resend; the automation picks the template by its name plus the
          person&apos;s language, so keep the names as they are.
        </p>
        <ul className="space-y-1">
          {AUTOMATION_EMAILS.map((t) => (
            <li key={t.name}>
              <span className="font-medium">{t.label}</span>{" "}
              <span className="text-ink-muted">
                ({t.name}-en, {t.name}-zh). {t.when}.
              </span>
            </li>
          ))}
        </ul>
        <a
          href={RESEND_URL}
          target="_blank"
          rel="noreferrer"
          className="text-blue-ink inline-block underline"
        >
          Open Resend templates
        </a>
      </section>
      <section className="space-y-2">
        <h2 className="font-semibold">Campaign email templates</h2>
        <p className="text-ink-muted">
          Starting points for a new campaign. They live in the CRM: pick one
          under &ldquo;Start from&rdquo; when you make a new email.
        </p>
        <ul className="space-y-1">
          {EMAIL_TEMPLATES.map((t) => (
            <li key={t.id}>
              <span className="font-medium">{t.label}</span>{" "}
              <span className="text-ink-muted">{t.note}</span>
            </li>
          ))}
        </ul>
        <h3 className="pt-2 font-medium">My templates</h3>
        {mine.length === 0 ? (
          <p className="text-ink-muted">
            None yet. In an email, type a name and press &ldquo;Save as my
            template&rdquo;.
          </p>
        ) : (
          <ul className="space-y-1">
            {mine.map((t) => (
              <li key={t.id} className="flex items-center gap-3">
                <span className="font-medium">{t.name}</span>
                <form action={deleteTemplateAction}>
                  <input type="hidden" name="id" value={t.id} />
                  <button
                    type="submit"
                    className="text-danger cursor-pointer text-xs underline"
                  >
                    Delete
                  </button>
                </form>
              </li>
            ))}
          </ul>
        )}
        <Link href="/email" className="text-blue-ink inline-block underline">
          Open Email
        </Link>
      </section>
    </div>
  );
}
