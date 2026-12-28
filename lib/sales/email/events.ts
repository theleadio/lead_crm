import { createHmac, timingSafeEqual } from "node:crypto";
import { db } from "../sql.ts";

// Resend's delivery events for marketing emails (delivered, opened, clicked,
// bounced, complained), received on /api/webhooks/resend. Resend signs every
// call with Svix: HMAC-SHA256 over "<svix-id>.<svix-timestamp>.<raw body>",
// keyed with the base64 part of the "whsec_..." signing secret, sent as
// "v1,<base64>" (several, space-separated, while a secret is being rotated).

const TOLERANCE_S = 5 * 60;

export function verifySvixSignature(
  raw: string,
  headers: {
    id: string | null;
    timestamp: string | null;
    signature: string | null;
  },
  secret: string,
  nowMs = Date.now(),
): boolean {
  const { id, timestamp, signature } = headers;
  if (!id || !timestamp || !signature || !secret) return false;
  const ts = Number(timestamp);
  if (!Number.isFinite(ts) || Math.abs(nowMs / 1000 - ts) > TOLERANCE_S)
    return false;
  const key = Buffer.from(secret.replace(/^whsec_/, ""), "base64");
  const want = createHmac("sha256", key)
    .update(`${id}.${timestamp}.${raw}`)
    .digest();
  return signature.split(" ").some((part) => {
    const [version, sig] = part.split(",");
    if (version !== "v1" || !sig) return false;
    const got = Buffer.from(sig, "base64");
    return got.length === want.length && timingSafeEqual(got, want);
  });
}

const TYPES: Record<string, string> = {
  "email.delivered": "delivered",
  "email.opened": "opened",
  "email.clicked": "clicked",
  "email.bounced": "bounced",
  "email.complained": "complained",
};

export type ResendEvent = {
  type?: unknown;
  created_at?: unknown;
  data?: { email_id?: unknown; click?: { link?: unknown } };
};

// Records one event against the marketing email it belongs to. Events for
// emails that are not campaign sends (automation emails, tests) and repeats
// of a delivery are ignored. Returns what happened, for the log and tests.
export async function recordResendEvent(
  svixId: string,
  event: ResendEvent,
): Promise<"recorded" | "ignored"> {
  const type = typeof event.type === "string" ? TYPES[event.type] : undefined;
  const emailId = event.data?.email_id;
  if (!type || typeof emailId !== "string") return "ignored";
  const at =
    typeof event.created_at === "string" &&
    !Number.isNaN(Date.parse(event.created_at))
      ? new Date(event.created_at)
      : new Date();
  const link =
    type === "clicked" && typeof event.data?.click?.link === "string"
      ? event.data.click.link.slice(0, 2000)
      : null;
  const sql = db();
  // A class onboarding email that bounced, so the class page can show it.
  if (type === "bounced") {
    const own = await sql`
      UPDATE onboarding_email SET status = 'bounced'
      WHERE resend_id = ${emailId} AND status = 'sent'
      RETURNING id`.catch((err: { code?: string }) => {
      if (err.code === "42P01") return []; // 048 not run yet
      throw err;
    });
    if (own.length) return "recorded";
  }
  // A class onboarding email: when it was delivered, opened and clicked. The
  // first time of each is kept, so a repeat changes nothing.
  if (type === "delivered" || type === "opened" || type === "clicked") {
    const column = sql(`${type}_at`);
    const own = await sql`
      UPDATE onboarding_email SET ${column} = COALESCE(${column}, ${at})
      WHERE resend_id = ${emailId}
      RETURNING id`.catch((err: { code?: string }) => {
      // 048 or 049 not run yet.
      if (err.code === "42P01" || err.code === "42703") return [];
      throw err;
    });
    if (own.length) return "recorded";
  }
  const rows = await sql`
    INSERT INTO sales.email_event (svix_id, send_id, type, occurred_at, link)
    SELECT ${svixId}, s.id, ${type}, ${at}, ${link}
    FROM sales.email_send s WHERE s.resend_id = ${emailId}
    ON CONFLICT (svix_id) DO NOTHING
    RETURNING svix_id`;
  return rows.length ? "recorded" : "ignored";
}
