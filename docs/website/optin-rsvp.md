# Free event opt-in pages: send RSVPs straight to the CRM

Free workshop / masterclass / open-day RSVPs are **leads only**: the CRM records the person and one touchpoint named after the event. No deal, no enrolment, no automation. The Home dashboard's "Free workshops" section counts them within seconds. No Google Sheet is needed.

## Endpoint

`POST https://crm.thelead.io/api/public/leads` (the existing public leads API, spec section 8.2).

Headers: `Content-Type: application/json` and `X-Api-Key: <PUBLIC_API_KEY>` (the same public key the website forms use).

### One-time setup (Netlify env on the CRM site, Jaman or Dr Lau)

- `PUBLIC_ALLOWED_ORIGINS` must list every page origin that posts, e.g. `https://claude-auto.theleadapps.com` (comma separated, https only). Otherwise the browser gets `origin_not_allowed`.
- `PUBLIC_API_KEY` and `RATE_LIMIT_SECRET` are already set. No CAPTCHA is needed (Turnstile is off).

### Body

```json
{
  "idempotencyKey": "rsvp-<random 16+ chars, one per form load>",
  "formName": "LEAD - Claude Business Automations - 17 Dec 2026",
  "fullName": "Aisha Rahman",
  "email": "aisha@example.com",
  "phone": "012-345 6789",
  "companyName": "Acme Sdn Bhd",
  "jobTitle": "Operations Manager",
  "preferredLanguage": "en",
  "consentMarketing": true,
  "createDeal": false,
  "attribution": {
    "utmSource": "facebook",
    "utmMedium": "paid",
    "utmCampaign": "...",
    "landingUrl": "https://claude-auto.theleadapps.com/..."
  }
}
```

- `formName` MUST be `LEAD - <event title> - <D Mon YYYY>`. That exact pattern is what makes it a workshop RSVP and what the dashboard counts. Use the same title for every page of one event.
- `fullName` plus one of `email` or `phone` is required. Everything else is optional.
- `consentMarketing` should be `true` only if the page shows an unticked-by-default consent checkbox the visitor ticked.
- Answer: `201 {"ok":true,"personId":"...","dealId":null}`. Sending the same `idempotencyKey` again returns the same answer and adds nothing, so a double click is safe. A person already in the CRM (same email or phone) is matched, not duplicated.
- Errors: `422` field problems (`error.fields`), `429` rate limit, `403 origin_not_allowed`, `401 unauthorized`.

### Snippet for the page

```html
<script>
  const CRM_URL = "https://crm.thelead.io/api/public/leads";
  const CRM_KEY = "PUBLIC_API_KEY_HERE"; // the public key, not a secret
  const EVENT_FORM = "LEAD - Claude Business Automations - 17 Dec 2026";

  async function sendRsvp(f) {
    const p = new URLSearchParams(location.search);
    const res = await fetch(CRM_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Api-Key": CRM_KEY },
      body: JSON.stringify({
        idempotencyKey:
          f.dataset.key || (f.dataset.key = "rsvp-" + crypto.randomUUID()),
        formName: EVENT_FORM,
        fullName: f.fullName.value,
        email: f.email.value,
        phone: f.phone.value,
        companyName: f.company ? f.company.value : undefined,
        jobTitle: f.jobTitle ? f.jobTitle.value : undefined,
        consentMarketing: !!(f.consent && f.consent.checked),
        createDeal: false,
        attribution: {
          utmSource: p.get("utm_source"),
          utmMedium: p.get("utm_medium"),
          utmCampaign: p.get("utm_campaign"),
          utmContent: p.get("utm_content"),
          utmTerm: p.get("utm_term"),
          fbclid: p.get("fbclid"),
          landingUrl: location.href,
          referrer: document.referrer || null,
        },
      }),
    });
    if (!res.ok) throw new Error("RSVP failed: " + res.status);
    return res.json();
  }
</script>
```

Call `sendRsvp(form)` on submit, then show the thank-you. Keep writing to the Google Sheet in parallel only until the first live RSVP shows on the dashboard.

## Staff backfill

RSVPs already in a sheet can be loaded with `POST /api/workshops/rsvp` (signed-in staff), see `lib/home/workshop-rsvp.ts`. It is idempotent.
