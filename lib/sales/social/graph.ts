// One call to Meta's Graph API, shared by the social planner's Facebook and
// Instagram code. No database here.

export type GraphConfig = {
  token: string;
  graphVersion: string;
  fetchImpl?: typeof fetch;
};

// The message is a short reason, never the token.
export class GraphError extends Error {
  // Worth another attempt later (Meta busy or unreachable, or a rate limit).
  readonly retry: boolean;
  // No clear refusal (cut off, or a server error): what was asked for may have
  // happened, so a call that publishes must not be repeated.
  readonly unsure: boolean;
  constructor(message: string, retry: boolean, unsure = false) {
    super(message);
    this.retry = retry;
    this.unsure = unsure;
  }
}

// Graph error codes Meta documents as passing: unknown/service errors and
// the rate limits.
const TRANSIENT = new Set([1, 2, 4, 17, 32, 341, 368]);

// `who` names the network in the error a person reads. A POST carries the
// token in its body; a GET has to carry it in the address, so a failed GET
// never reports the address.
export async function graph(
  cfg: GraphConfig,
  who: string,
  method: "GET" | "POST",
  path: string,
  fields: Record<string, string>,
  // The field a good answer carries.
  expect = "id",
): Promise<Record<string, unknown>> {
  const fetchImpl = cfg.fetchImpl ?? fetch;
  const params = new URLSearchParams({ ...fields, access_token: cfg.token });
  const url = `https://graph.facebook.com/${cfg.graphVersion}/${path}`;
  let res: Response;
  try {
    res = await (method === "POST"
      ? fetchImpl(url, { method, body: params })
      : fetchImpl(`${url}?${params}`, { method }));
  } catch {
    throw new GraphError(`${who} unreachable`, true, true);
  }
  let json: Record<string, unknown> = {};
  try {
    json = (await res.json()) as Record<string, unknown>;
  } catch {
    // Not JSON: the status says enough.
  }
  // A list answers with data instead.
  if (res.ok && (typeof json[expect] === "string" || Array.isArray(json.data)))
    return json;
  const err = (json.error ?? {}) as {
    message?: unknown;
    code?: unknown;
    is_transient?: unknown;
  };
  const code = typeof err.code === "number" ? err.code : null;
  // Meta's message, cut short, with anything token-shaped removed.
  const msg =
    typeof err.message === "string"
      ? err.message.replace(/EAA[A-Za-z0-9]+/g, "[token]").slice(0, 160)
      : "";
  const retry =
    res.status === 429 ||
    res.status >= 500 ||
    err.is_transient === true ||
    (code !== null && TRANSIENT.has(code));
  throw new GraphError(
    `${who} answered ${res.status}${code !== null ? ` (code ${code})` : ""}${msg ? `: ${msg}` : ""}`,
    retry,
    res.ok || res.status >= 500 || code === 1 || code === 2,
  );
}

// The result of a call that makes something public. After an unsure answer a
// person looks first.
export const publishFailed = (e: GraphError, where: string) => ({
  ok: false as const,
  error: e.unsure
    ? `${e.message}. Check ${where} before retrying: it may already be live.`
    : e.message,
  retry: e.retry && !e.unsure,
});
