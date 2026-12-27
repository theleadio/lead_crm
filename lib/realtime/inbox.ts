import { createHmac } from "node:crypto";

// "Something changed in the inbox", pushed to open Inbox pages instead of every
// page asking the server every 15 seconds (Dr Lau, 27 Dec: use the webhook).
//
// Supabase Realtime Broadcast, which the project already has: after a message
// is saved the server posts one small signal over HTTP; Inbox pages hold one
// WebSocket open to Supabase and, when the signal comes, load their data once.
// The signal carries nothing (no names, numbers or text), so a page that
// can't be trusted learns only that something changed.
//
// The channel is public (Supabase private channels need a Supabase login, the
// CRM has its own), so its name is a secret: an HMAC of SESSION_SECRET, handed
// only to signed-in staff in the Inbox page, never written in the JS bundle.
//
// Settings: the server already has NEXT_PUBLIC_SUPABASE_URL and
// SUPABASE_SERVICE_ROLE_KEY (proof uploads). The public (publishable) key is
// built in below, so no new setting is needed; NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
// overrides it. Read here at run time and passed to the page. Without the URL
// everything still works: the page loads on open, on focus and after a send.
//
// Why the key may sit in the code (checked 27 Dec 2026, sql-pending/130, run
// by Shawn on LEAD CRM SG): it is public by design, the Data API exposes only
// `public`, and no table there is open to anon. tests/anon-access.test.ts
// keeps that true for new tables. NEVER put the secret / service_role key here.
// The project's address (LEAD CRM SG), seen on the live landing pages' picture
// links (page-images bucket). Env NEXT_PUBLIC_SUPABASE_URL overrides it.
export const DEFAULT_SUPABASE_URL = "https://umfmddqwnibpjbwlejdg.supabase.co";
export const DEFAULT_PUBLISHABLE_KEY =
  "sb_publishable_WE6oP_Lx2vywDvbHK6Y0ZA_7iYAs8FR";

export type InboxRealtime = { url: string; key: string; topic: string };

export function inboxTopic(secret = process.env.SESSION_SECRET): string | null {
  if (!secret || secret.length < 32) return null;
  return (
    "inbox-" +
    createHmac("sha256", secret)
      .update("inbox-live-v1")
      .digest("hex")
      .slice(0, 32)
  );
}

// What the Inbox page needs to listen, or null when it isn't set up.
export function inboxRealtime(
  env: NodeJS.ProcessEnv = process.env,
): InboxRealtime | null {
  const url = env.NEXT_PUBLIC_SUPABASE_URL?.trim() || DEFAULT_SUPABASE_URL;
  const key =
    env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY?.trim() || DEFAULT_PUBLISHABLE_KEY;
  const topic = inboxTopic(env.SESSION_SECRET);
  if (!url || !key || !topic || !/^https:\/\//.test(url)) return null;
  return { url: url.replace(/\/+$/, ""), key, topic };
}

// Sent after a message or an assignment is saved and committed. Never throws
// and never waits long: the inbox still works without it (pages load on open
// and on focus), so a failed signal costs nothing but a delay.
export async function announceInboxChange(
  env: NodeJS.ProcessEnv = process.env,
  doFetch: typeof fetch = fetch,
): Promise<void> {
  const url = env.NEXT_PUBLIC_SUPABASE_URL?.trim() || DEFAULT_SUPABASE_URL;
  const key = env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  const topic = inboxTopic(env.SESSION_SECRET);
  if (!url || !key || !topic || !/^https:\/\//.test(url)) return;
  try {
    await doFetch(`${url.replace(/\/+$/, "")}/realtime/v1/api/broadcast`, {
      method: "POST",
      headers: { apikey: key, "Content-Type": "application/json" },
      body: JSON.stringify({
        messages: [{ topic, event: "changed", payload: {}, private: false }],
      }),
      signal: AbortSignal.timeout(1500),
    });
  } catch {
    // A missed signal is covered by the next focus or send.
  }
}
