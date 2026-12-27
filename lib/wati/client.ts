import { guardedFetch, WatiLimited } from "./guard.ts";
// Sending through WATI API v3 (docs.wati.io): the pieces the inbox reply
// (send.ts) uses. Host only,
// Bearer token. Errors carry the status only: a body can echo the phone
// number.

export type WatiOpts = {
  host: string;
  token: string;
  fetchImpl?: typeof fetch;
};

// WATI said no (a 4xx, or result:false), or the host is not a valid
// address: the message was not sent, and sending it again won't help.
// Anything else thrown (timeout, 5xx, network) leaves it unknown whether
// WATI sent it.
export class WatiRefused extends Error {}

// WATI is busy (429 rate limit, 408 timeout reading our request): not sent,
// and the same message can go again in a minute. Not the name or number.
export class WatiBusy extends WatiRefused {}

// What to show for a failed send: the status line only (never a body, which
// can echo the number). Anything else (network, timeout) is "no answer".
export function failureDetail(e: unknown): string {
  const m = e instanceof Error ? e.message : "";
  return e instanceof WatiRefused || /^WATI answered \d{3}$/.test(m)
    ? m
    : "no answer from WATI";
}

// WATI's own words for a refusal, made safe to show: only a short plain
// string from the usual message fields, with any run of 7 or more digits (a
// phone number) and anything shaped like a token masked.
export function safeReason(body: unknown): string | undefined {
  if (!body || typeof body !== "object") return undefined;
  const b = body as Record<string, unknown>;
  const pick = [
    b.message,
    b.error,
    b.info,
    b.title,
    b.detail,
    b.errorMessage,
  ].find((v) => typeof v === "string" && v.trim()) as string | undefined;
  if (!pick) return undefined;
  return pick
    .replace(/Bearer\s+\S+/gi, "[hidden]")
    .replace(/[A-Za-z0-9_-]{24,}/g, "[hidden]")
    .replace(/\+?\d[\d\s-]{5,}\d/g, "[number hidden]")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 200);
}

async function post(o: WatiOpts, path: string, body: unknown): Promise<void> {
  let origin: string;
  try {
    origin = new URL(o.host).origin;
  } catch {
    throw new WatiRefused("WATI_API_HOST is not a valid address");
  }
  let res: Response;
  try {
    res = await guardedFetch("staff", o.fetchImpl ?? fetch, origin + path, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${o.token.replace(/^Bearer\s+/i, "")}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(15_000),
    });
  } catch (e) {
    // Paused by our own limit guard: nothing was sent to WATI.
    if (e instanceof WatiLimited) throw new WatiBusy(e.message);
    throw e;
  }
  if (res.status === 408 || res.status === 429)
    throw new WatiBusy(`WATI is busy (${res.status})`);
  if (res.status >= 400 && res.status < 500) {
    const reason = safeReason(await res.json().catch(() => null));
    throw new WatiRefused(
      `WATI refused it (${res.status})${reason ? `: ${reason}` : ""}`,
    );
  }
  if (!res.ok) throw new Error(`WATI answered ${res.status}`);
  // WATI can answer 200 with result:false.
  const json = (await res.json().catch(() => null)) as {
    result?: unknown;
  } | null;
  if (json && json.result === false)
    throw new WatiRefused("WATI refused the message");
}

// Free text to a WhatsApp number (digits), inside the 24-hour window.
export const sendText = (o: WatiOpts, to: string, text: string) =>
  post(o, "/api/ext/v3/conversations/messages/text", { target: to, text });

// An approved template to a WhatsApp number (digits), at any time. Our id goes
// to WATI as local_message_id, so its status events can find the row.
export const sendTemplate = (
  o: WatiOpts,
  to: string,
  template: string,
  localId: string,
  params: { name: string; value: string }[],
) =>
  post(o, "/api/ext/v3/messageTemplates/send", {
    template_name: template,
    broadcast_name: `${template}-${new Date().toISOString().slice(0, 10)}`,
    recipients: [
      { target: to, local_message_id: localId, custom_params: params },
    ],
  });

// From env, or none (no reply box).
export function watiFromEnv(): WatiOpts | undefined {
  const host = process.env.WATI_API_HOST;
  const token = process.env.WATI_API_TOKEN;
  return host && token ? { host, token } : undefined;
}
