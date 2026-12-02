import type { Role } from "./permissions.ts";
import { fromB64url, hmacKey, toB64url } from "./session.ts";

// The CRM as the sign-in for LEAD's other staff tools (thelead.io/admin).
// A signed-in, permitted user is sent back to the tool with a code:
// "<payload>.<signature>", the same shape as the session cookie, where the
// payload is base64url JSON { uid, role, app, state, iat, exp } and the
// signature is HMAC-SHA256 with that tool's own secret (never SESSION_SECRET,
// which would let the tool forge CRM sessions). The tool kept `state` in a
// cookie before sending the browser here, so a code is only good in that
// browser, once: the tool clears the cookie on first use.
// shortcut: replay is blocked per browser by the state cookie, not by a server
// record; add a used-code table if a code is ever seen replayed.

export const HANDOFF_TTL = 60;
// Clock difference allowed between the CRM and the tool on `iat`.
const IAT_LEEWAY = 30;

export const HANDOFF_APPS = {
  website: {
    secretEnv: "CRM_HANDOFF_SECRET_WEBSITE",
    returnEnv: "HANDOFF_RETURN_WEBSITE",
    // Decided 2 Dec: the roles that may edit pages.
    roles: ["super_admin", "management", "marketing"] as readonly Role[],
  },
};
export type HandoffApp = keyof typeof HANDOFF_APPS;

export const isHandoffApp = (app: unknown): app is HandoffApp =>
  typeof app === "string" && Object.hasOwn(HANDOFF_APPS, app);

export const mayHandOff = (app: HandoffApp, role: string): boolean =>
  HANDOFF_APPS[app].roles.includes(role as Role);

// The random value the tool made; base64url, long enough not to be guessed.
export const isHandoffState = (state: unknown): state is string =>
  typeof state === "string" && /^[A-Za-z0-9_-]{16,128}$/.test(state);

export type HandoffClaims = {
  uid: string;
  role: string;
  app: HandoffApp;
  state: string;
  iat: number;
  exp: number;
};

// Fails closed: a secret under 32 characters, or the same as SESSION_SECRET,
// or a return address that is not an absolute http(s) URL means no hand-off
// for that app. A code has the session cookie's shape, so with one shared
// secret whoever holds the tool's copy could mint CRM sessions.
export function handoffConfig(
  app: HandoffApp,
  env: Record<string, string | undefined> = process.env,
): { secret: string; returnUrl: URL } | null {
  const secret = env[HANDOFF_APPS[app].secretEnv]?.trim() ?? "";
  if (secret.length < 32) return null;
  const session = env.SESSION_SECRET ?? "";
  if (secret === session || secret === session.trim()) return null;
  try {
    const returnUrl = new URL(env[HANDOFF_APPS[app].returnEnv]?.trim() ?? "");
    // https only: the code in the address must not travel in the clear
    // (http allowed for a local test site).
    const local = ["localhost", "127.0.0.1", "[::1]"].includes(
      returnUrl.hostname,
    );
    return returnUrl.protocol === "https:" ||
      (local && returnUrl.protocol === "http:")
      ? { secret, returnUrl }
      : null;
  } catch {
    return null;
  }
}

const enc = new TextEncoder();

export async function signHandoff(
  claims: { uid: string; role: string; app: HandoffApp; state: string },
  secret: string,
  now = Date.now(),
): Promise<string> {
  const key = hmacKey(secret);
  if (!key) throw new Error("hand-off secret is missing or too short");
  const iat = Math.floor(now / 1000);
  const payload = toB64url(
    enc.encode(JSON.stringify({ ...claims, iat, exp: iat + HANDOFF_TTL })),
  );
  const sig = await crypto.subtle.sign("HMAC", await key, enc.encode(payload));
  return `${payload}.${toB64url(new Uint8Array(sig))}`;
}

// What a receiving tool does with a code (thelead-site's admin-auth.mjs has
// the same checks in plain Node). Null for anything not exactly right.
export async function verifyHandoff(
  code: string | null | undefined,
  expect: { app: HandoffApp; state: string; secret: string },
  now = Date.now(),
): Promise<HandoffClaims | null> {
  const key = hmacKey(expect.secret);
  const [payload, sig, extra] = code?.split(".") ?? [];
  if (!key || !payload || !sig || extra !== undefined) return null;
  try {
    const ok = await crypto.subtle.verify(
      "HMAC",
      await key,
      fromB64url(sig),
      enc.encode(payload),
    );
    if (!ok) return null;
    const c = JSON.parse(new TextDecoder().decode(fromB64url(payload)));
    const t = now / 1000;
    return typeof c?.uid === "string" &&
      typeof c.role === "string" &&
      c.app === expect.app &&
      c.state === expect.state &&
      Number.isInteger(c.iat) &&
      Number.isInteger(c.exp) &&
      c.exp > t &&
      c.iat <= t + IAT_LEEWAY
      ? c
      : null;
  } catch {
    return null; // bad base64 or JSON
  }
}
