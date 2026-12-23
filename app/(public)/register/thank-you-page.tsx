import Link from "next/link";
import { dictionary } from "../dictionaries";
import {
  WEBSITE_CONTACT,
  WEBSITE_EVENTS,
  websiteUrl,
} from "@/lib/public/links";
import type { Locale } from "../locale";
import { secretKey } from "@/lib/payments/checkout";
import { confirmSessionId } from "@/lib/sales/payments/stripe-reconcile";

// §10.4's last step: the page Stripe returns a payer to. The enrolment is
// confirmed by the payment webhook (§11.2); as a second route that does not
// depend on the webhook, a `session_id` that looks like Stripe's is looked up
// AT STRIPE with the secret key and recorded if Stripe says it is paid
// (lib/sales/payments/stripe-reconcile.ts, idempotent with the webhook). The
// page's own words still rest only on the URL carrying an id, never on what a
// visitor typed into the lookup.

export async function ThankYouPage({
  locale,
  searchParams,
}: {
  locale: Locale;
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const t = dictionary(locale);
  const sp = await searchParams;
  const one = (v: string | string[] | undefined) =>
    Array.isArray(v) ? v[0] : v;
  // An HRDC registration pays nothing here, so it lands with its own marker
  // and never a session id (§10.4 step 4). Checked first: a URL carrying
  // both is hand-made, and the claim we can stand behind is the smaller one.
  const hrdc = one(sp.hrdc) === "1";
  const raw = one(sp.session_id);
  // Stripe leaves the placeholder in place if the success URL was built
  // wrongly, which is a misconfiguration, not a payment.
  const paid = !hrdc && Boolean(raw?.trim()) && raw !== "{CHECKOUT_SESSION_ID}";
  if (paid && raw) {
    try {
      const key = secretKey(process.env);
      if (key) await confirmSessionId(raw.trim(), key);
    } catch (e) {
      // The reconcile job picks it up; the visitor still sees the thank-you.
      console.error(
        "thank-you confirm failed:",
        e instanceof Error ? e.message : String(e),
      );
    }
  }

  return (
    <main className="mx-auto w-full max-w-2xl px-4 py-10 sm:px-6">
      <h1 className="text-ink mb-3 text-2xl font-semibold sm:text-3xl">
        {hrdc
          ? t["register.hrdc.heading"]
          : paid
            ? t["thankYou.heading"]
            : t["thankYou.noSession.heading"]}
      </h1>
      <p className="text-ink-muted mb-8 text-sm">
        {hrdc
          ? t["register.hrdc.body"]
          : paid
            ? t["thankYou.body"]
            : t["thankYou.noSession.body"]}
      </p>
      {/* Every state offers the way on; none shows an identifier, an amount
          or anything else the page cannot stand behind (§13). */}
      <div className="flex flex-wrap gap-4 text-sm">
        <Link
          href={websiteUrl(WEBSITE_EVENTS)}
          className="text-ink underline underline-offset-4"
        >
          {t["register.toSchedule"]}
        </Link>
        <Link
          href={websiteUrl(WEBSITE_CONTACT)}
          className="text-ink-muted hover:text-ink underline underline-offset-4"
        >
          {t["chrome.enquiry"]}
        </Link>
      </div>
    </main>
  );
}
