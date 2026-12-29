import { safeReason, WatiBusy, WatiRefused } from "../wati/client.ts";

// Sending through WhatChimp's API (POST /v1/messages), for chats on a number
// connected there. The same three outcomes as WATI's client, so the inbox
// treats both alike: WatiRefused (not sent), WatiBusy (not sent, try again in
// a minute), anything else thrown (it may have gone out).

const API = "https://api.whatchimp.com/v1";

export type WhatChimpOpts = { key: string; fetchImpl?: typeof fetch };

// Our id for the message. It comes back on WhatChimp's events for it, so the
// saved row is found without comparing texts.
export const OUR_ID = "crm_message_id";

export async function sendWhatChimpText(
  o: WhatChimpOpts,
  m: { from: string; to: string; text: string; ourId: string },
): Promise<void> {
  const res = await (o.fetchImpl ?? fetch)(`${API}/messages`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${o.key.replace(/^Bearer\s+/i, "")}`,
      "Content-Type": "application/json",
      // One per call: "Try again" on a refused message must really send.
      "Idempotency-Key": crypto.randomUUID(),
    },
    body: JSON.stringify({
      from: `+${m.from}`,
      to: `+${m.to}`,
      text: m.text,
      metadata: { [OUR_ID]: m.ourId },
    }),
    signal: AbortSignal.timeout(15_000),
  });
  if (res.ok) return;
  const body = (await res.json().catch(() => null)) as {
    error?: unknown;
  } | null;
  // Its 503 means it is restarting and took nothing; a 502 may have gone out.
  if (
    res.status === 408 ||
    res.status === 429 ||
    (res.status === 503 && body?.error === "service_unavailable")
  )
    throw new WatiBusy(`WhatChimp is busy (${res.status})`);
  if (res.status >= 400 && res.status < 500) {
    const reason = safeReason(body);
    throw new WatiRefused(
      `WhatChimp refused it (${res.status})${reason ? `: ${reason}` : ""}`,
    );
  }
  throw new Error(`WhatChimp answered ${res.status}`);
}

export function whatChimpFromEnv(): WhatChimpOpts | undefined {
  const key = process.env.WHATCHIMP_API_KEY?.trim();
  return key ? { key } : undefined;
}
