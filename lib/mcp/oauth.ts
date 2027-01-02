import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { clientIp, writeAudit } from "../audit.ts";
import { permissionFor, type Viewer } from "../auth/permissions.ts";
import { messagePage } from "../auth/flow.ts";
import {
  SESSION_COOKIE,
  readCookie,
  redirectWith,
  verifySession,
} from "../auth/session.ts";
import { isUuid } from "../people/service.ts";
import { db } from "../sql.ts";

// "Connect Claude to the CRM": a staff member's own Claude reads the ads and
// sales figures (lib/mcp/server.ts) as that staff member. Claude speaks OAuth
// 2.1 with PKCE (https://claude.com/docs/connectors/building/authentication).
// The CRM is the sign-in: /auth/claude/authorize needs a CRM session, asks the
// person once, and sends Claude a one-minute code; /auth/claude/token trades
// it for tokens.
//
// Tokens are signed, not stored, so this needs no table and no new setting.
// Every call still looks the person up, so switching a user off in Settings,
// or changing their role, cuts their Claude off at once.
// shortcut: one connection can't be ended on its own; add a table of grants if
// that is ever needed.

const CODE_TTL = 60;
const ACCESS_TTL = 60 * 60;
const REFRESH_TTL = 30 * 24 * 60 * 60;
// However often it is refreshed, a connection asks for a new sign-in after this.
const GRANT_TTL = 180 * 24 * 60 * 60;

// Claude on the web, desktop and phone all return here. This list, not the
// client id, is what keeps a code from going to anyone else.
export const CLAUDE_CALLBACK = "https://claude.ai/api/mcp/auth_callback";
export const CLIENT_ID = "claude";
// Our own id from /register, or the address of Claude's published client details.
const isClient = (id: string) =>
  id === CLIENT_ID || /^https:\/\/claude\.(ai|com)\/[\w./-]+$/.test(id);

// Fixed in production: Claude compares these addresses exactly, so they must
// not follow whatever host name a proxy put on the request.
export function crmOrigin(request: Request): string {
  const url = new URL(request.url);
  return ["localhost", "127.0.0.1"].includes(url.hostname)
    ? url.origin
    : "https://crm.thelead.io";
}
export const mcpUrl = (request: Request) => `${crmOrigin(request)}/api/mcp`;

// ---- Signed values ----------------------------------------------------------

type Claims = {
  typ: "code" | "access" | "refresh";
  uid: string;
  exp: number;
  // When the person said yes; carried through every refresh.
  since: number;
  // Code only: what the token request must repeat.
  client?: string;
  challenge?: string;
};

// A key of its own, made from SESSION_SECRET, so none of these values can pass
// as a CRM session cookie, nor a cookie as one of these. Fails closed.
function key(): Buffer | null {
  const secret = process.env.SESSION_SECRET ?? "";
  return secret.length >= 32
    ? createHmac("sha256", secret).update("crm-claude-connector-v1").digest()
    : null;
}

const mac = (k: Buffer, payload: string) =>
  createHmac("sha256", k).update(payload).digest();

export function sign(claims: Claims): string {
  const k = key();
  if (!k)
    throw new Error("SESSION_SECRET is missing or shorter than 32 characters");
  const payload = Buffer.from(
    JSON.stringify({ ...claims, n: crypto.randomUUID() }),
  ).toString("base64url");
  return `${payload}.${mac(k, payload).toString("base64url")}`;
}

export function verify(
  token: string | null | undefined,
  typ: Claims["typ"],
  now = Date.now(),
): Claims | null {
  const k = key();
  const [payload, sig, extra] = token?.split(".") ?? [];
  if (!k || !payload || !sig || extra !== undefined) return null;
  const want = mac(k, payload);
  const got = Buffer.from(sig, "base64url");
  if (got.length !== want.length || !timingSafeEqual(got, want)) return null;
  const c = JSON.parse(Buffer.from(payload, "base64url").toString()) as Claims;
  return c.typ === typ && c.exp > now / 1000 ? c : null;
}

// The active staff member behind a token or session, as they are now.
async function activeUser(
  uid: string,
): Promise<(Viewer & { name: string }) | null> {
  if (!isUuid(uid)) return null;
  const [u] = await db()`SELECT id, full_name, role_code FROM app_user
                         WHERE id = ${uid} AND is_active`;
  return u ? { id: u.id, role: u.role_code, name: u.full_name } : null;
}

// The same people who may open Reports > Ads (requireReportReader).
export function mayReadReports(viewer: Viewer): boolean {
  const { allowed, assignedOnly } = permissionFor(viewer, "person", "read");
  return allowed && !assignedOnly;
}

export async function bearerViewer(request: Request): Promise<Viewer | null> {
  const token = /^Bearer (\S+)$/i.exec(
    request.headers.get("authorization") ?? "",
  )?.[1];
  const claims = verify(token, "access");
  return claims ? activeUser(claims.uid) : null;
}

// ---- Discovery ----------------------------------------------------------------

const json = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { "cache-control": "no-store" } });

export const protectedResource = (request: Request) =>
  json({
    resource: mcpUrl(request),
    authorization_servers: [crmOrigin(request)],
    bearer_methods_supported: ["header"],
    resource_name: "LEAD CRM",
  });

export function authorizationServer(request: Request): Response {
  const origin = crmOrigin(request);
  return json({
    issuer: origin,
    authorization_endpoint: `${origin}/auth/claude/authorize`,
    token_endpoint: `${origin}/auth/claude/token`,
    registration_endpoint: `${origin}/auth/claude/register`,
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: ["none"],
    client_id_metadata_document_supported: true,
    authorization_response_iss_parameter_supported: true,
  });
}

// POST /auth/claude/register. Nothing is stored: every Claude gets the same
// public id, and only Claude's own return address is accepted.
export async function register(request: Request): Promise<Response> {
  const body = await request.json().catch(() => null);
  const uris: unknown = body?.redirect_uris;
  if (
    !Array.isArray(uris) ||
    uris.length === 0 ||
    uris.some((u) => u !== CLAUDE_CALLBACK)
  )
    return json({ error: "invalid_redirect_uri" }, 400);
  return json(
    {
      client_id: CLIENT_ID,
      client_name: "Claude",
      redirect_uris: [CLAUDE_CALLBACK],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
    },
    201,
  );
}

// ---- The question to the person -------------------------------------------------

const FIELDS = [
  "response_type",
  "client_id",
  "redirect_uri",
  "code_challenge",
  "code_challenge_method",
  "state",
  "resource",
] as const;

const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

// GET shows the question, POST is the "Allow" button. The proxy refuses a POST
// from any other site (lib/auth/same-origin.ts), and the page can't be framed.
export async function authorize(request: Request): Promise<Response> {
  const post = request.method === "POST";
  const sent = post
    ? await request.formData().catch(() => new FormData())
    : new URL(request.url).searchParams;
  const p = Object.fromEntries(
    FIELDS.map((f) => [f, String(sent.get(f) ?? "")]),
  ) as Record<(typeof FIELDS)[number], string>;

  // Never redirect on a bad request: the address itself may be the bad part.
  if (
    p.response_type !== "code" ||
    !isClient(p.client_id) ||
    p.redirect_uri !== CLAUDE_CALLBACK ||
    p.code_challenge_method !== "S256" ||
    !/^[\w-]{43}$/.test(p.code_challenge) ||
    (p.resource && p.resource !== mcpUrl(request))
  )
    return messagePage(
      "This link doesn't work",
      "Start again from Claude: Customize, Connectors, then Connect next to LEAD CRM.",
      400,
    );

  const session = await verifySession(readCookie(request, SESSION_COOKIE));
  const user = session && (await activeUser(session.uid));
  if (!user) {
    const query = new URLSearchParams(
      Object.entries(p).filter(([, v]) => v),
    ).toString();
    const signIn = new URL("/sign-in", request.url);
    signIn.searchParams.set("next", `/auth/claude/authorize?${query}`);
    return redirectWith(signIn, [], post ? 303 : 302);
  }
  const allowed = mayReadReports(user);
  if (!allowed || post)
    await writeAudit({
      userId: user.id,
      action: allowed ? "sso_handoff" : "sso_handoff_denied",
      entity: "app_user",
      entityId: user.id,
      before: null,
      after: { app: "claude" },
      ip: clientIp(request.headers.get("x-forwarded-for")),
    });
  if (!allowed)
    return messagePage(
      "You don't have access to this",
      "Your role in Lead CRM can't open the ads report. Ask a super admin if you need it.",
      403,
    );
  if (!post) return consentPage(user.name, p);

  const now = Math.floor(Date.now() / 1000);
  const to = new URL(CLAUDE_CALLBACK);
  to.searchParams.set(
    "code",
    sign({
      typ: "code",
      uid: user.id,
      exp: now + CODE_TTL,
      since: now,
      client: p.client_id,
      challenge: p.code_challenge,
    }),
  );
  if (p.state) to.searchParams.set("state", p.state);
  to.searchParams.set("iss", crmOrigin(request));
  const res = redirectWith(to, [], 303);
  res.headers.set("referrer-policy", "no-referrer");
  return res;
}

function consentPage(name: string, p: Record<string, string>): Response {
  const hidden = Object.entries(p)
    .map(([k, v]) => `<input type="hidden" name="${k}" value="${esc(v)}">`)
    .join("");
  return new Response(
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Connect Claude to Lead CRM</title></head>
<body style="margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;font-family:system-ui,sans-serif;background:#f5f6f8;color:#111827;padding:16px;box-sizing:border-box">
<main style="max-width:26rem;background:#fff;border:1px solid #e5e7eb;border-radius:8px;padding:32px">
<h1 style="font-size:1.25rem;margin:0 0 12px">Let Claude read the ads and sales figures?</h1>
<p style="font-size:.9375rem;line-height:1.5;color:#374151;margin:0 0 12px">You are signed in as <strong>${esc(name)}</strong>. Claude will see ad spend, results, sign-ups and sales totals from Lead CRM.</p>
<p style="font-size:.9375rem;line-height:1.5;color:#374151;margin:0 0 20px">Claude can't change anything here, and it doesn't get customer names, phone numbers or emails.</p>
<form method="post" action="/auth/claude/authorize">${hidden}<button style="width:100%;border:0;border-radius:999px;background:#1d4ed8;color:#fff;font:inherit;font-weight:600;padding:12px;cursor:pointer">Allow</button></form>
<p style="font-size:.8125rem;line-height:1.5;color:#4b5563;margin:16px 0 0">You will go back to claude.ai. If you didn't start this from Claude, close this page.</p>
</main></body></html>`,
    {
      headers: {
        "content-type": "text/html; charset=utf-8",
        "cache-control": "no-store",
        "content-security-policy":
          "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'",
      },
    },
  );
}

// ---- Tokens -------------------------------------------------------------------

// Each code and refresh token is good once. Counted in the rate-limit table,
// which forgets after an hour: enough for a code (it lives a minute), and for a
// refresh token it stops a copy racing the real one.
async function firstUse(token: string): Promise<boolean> {
  const bucket = `claude:${createHash("sha256").update(token).digest("hex")}`;
  const [r] = await db()`SELECT rate_limit_take(${bucket}, 3600) AS hits`;
  return r.hits === 1;
}

// POST /auth/claude/token
export async function token(request: Request): Promise<Response> {
  const form = new URLSearchParams(await request.text());
  const grant = form.get("grant_type");
  const bad = (error: string) => json({ error }, 400);
  let claims: Claims | null;
  let used: string;
  if (grant === "authorization_code") {
    used = form.get("code") ?? "";
    claims = verify(used, "code");
    const challenge = createHash("sha256")
      .update(form.get("code_verifier") ?? "")
      .digest("base64url");
    if (
      !claims ||
      claims.challenge !== challenge ||
      claims.client !== form.get("client_id") ||
      form.get("redirect_uri") !== CLAUDE_CALLBACK
    )
      return bad("invalid_grant");
  } else if (grant === "refresh_token") {
    used = form.get("refresh_token") ?? "";
    claims = verify(used, "refresh");
    if (!claims) return bad("invalid_grant");
  } else return bad("unsupported_grant_type");

  const user = await activeUser(claims.uid);
  if (!user || !mayReadReports(user) || !(await firstUse(used)))
    return bad("invalid_grant");

  const now = Math.floor(Date.now() / 1000);
  const { uid, since } = claims;
  const end = since + GRANT_TTL;
  return json({
    access_token: sign({
      typ: "access",
      uid,
      since,
      exp: Math.min(now + ACCESS_TTL, end),
    }),
    token_type: "Bearer",
    expires_in: Math.max(0, Math.min(ACCESS_TTL, end - now)),
    refresh_token: sign({
      typ: "refresh",
      uid,
      since,
      exp: Math.min(now + REFRESH_TTL, end),
    }),
  });
}
