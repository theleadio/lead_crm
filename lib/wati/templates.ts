import { type WatiOpts } from "./client.ts";
import { guardedFetch } from "./guard.ts";
import { placeholders, type WatiTemplate } from "./templates-shared.ts";

export {
  fillTemplate,
  placeholders,
  type WatiTemplate,
} from "./templates-shared.ts";

// The approved WhatsApp templates WATI holds, for the inbox's template box
// (GET /api/ext/v3/messageTemplates, docs.wati.io). Read when staff open the
// box and kept for a few minutes, so a busy inbox asks WATI rarely. Only
// approved templates are offered. Names, wording and parameter names only: no
// customer data passes through here.

const CACHE_MS = 5 * 60_000;
const PAGE_SIZE = 100;
const MAX_PAGES = 5;

let cache: { at: number; key: string; list: WatiTemplate[] } | null = null;

type Raw = Record<string, unknown>;
const str = (v: unknown) => (typeof v === "string" ? v : "");

function jsonField(v: unknown): Raw | null {
  if (v && typeof v === "object") return v as Raw;
  if (typeof v !== "string") return null;
  try {
    const j = JSON.parse(v) as unknown;
    return j && typeof j === "object" ? (j as Raw) : null;
  } catch {
    return null;
  }
}

// One entry of WATI's list. Null for anything that is not an approved template
// with a name the CRM can send.
export function parseTemplate(raw: Raw): WatiTemplate | null {
  const name = str(raw.name);
  if (!name || str(raw.status).toLowerCase() !== "approved") return null;
  // body_original keeps WATI's own variable names ({{webinar}}); body has the
  // numbers WhatsApp sees. Parameters are sent by the original names.
  const body = str(raw.body_original) || str(raw.body);
  if (!body) return null;
  const headerObj = jsonField(raw.header);
  const header =
    str(headerObj?.header_original) || str(headerObj?.text) || null;
  const language = str(jsonField(raw.language_option)?.value);
  const params = placeholders(`${header ?? ""}\n${body}`);
  return {
    name,
    language,
    category: str(raw.category),
    header,
    body,
    footer: str(raw.footer) || null,
    params,
  };
}

// Pages through WATI's list. Throws when WATI does not answer clearly; the
// message carries the status only.
async function fetchAll(o: WatiOpts): Promise<WatiTemplate[]> {
  const origin = new URL(o.host).origin;
  const out: WatiTemplate[] = [];
  for (let page = 1; page <= MAX_PAGES; page++) {
    const res = await guardedFetch(
      "read",
      o.fetchImpl ?? fetch,
      `${origin}/api/ext/v3/messageTemplates?page_size=${PAGE_SIZE}&page_number=${page}`,
      {
        headers: {
          Authorization: `Bearer ${o.token.replace(/^Bearer\s+/i, "")}`,
        },
        signal: AbortSignal.timeout(15_000),
      },
    );
    if (!res.ok) throw new Error(`WATI answered ${res.status}`);
    const j = (await res.json().catch(() => null)) as {
      templates?: unknown;
      total?: unknown;
    } | null;
    const items = Array.isArray(j?.templates) ? (j.templates as Raw[]) : [];
    for (const r of items) {
      const t = parseTemplate(r);
      if (t) out.push(t);
    }
    const total = typeof j?.total === "number" ? j.total : items.length;
    if (page * PAGE_SIZE >= total || items.length === 0) break;
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

export async function approvedTemplates(
  o: WatiOpts,
  now: number = Date.now(),
): Promise<WatiTemplate[]> {
  const key = o.host;
  if (cache && cache.key === key && now - cache.at < CACHE_MS)
    return cache.list;
  const list = await fetchAll(o);
  cache = { at: now, key, list };
  return list;
}

export function clearTemplateCache(): void {
  cache = null;
}

export type TemplateCheck =
  | {
      kind: "ok";
      template: WatiTemplate;
      params: { name: string; value: string }[];
    }
  | { kind: "unknown_template" }
  | { kind: "missing"; names: string[] };

// Before sending: the name must be an approved WATI template and every one of
// its variables must have a value. Only the template's own variables go on.
export function checkTemplate(
  list: WatiTemplate[],
  name: string,
  given: { name: string; value: string }[],
): TemplateCheck {
  const template = list.find((t) => t.name === name);
  if (!template) return { kind: "unknown_template" };
  const values = new Map(given.map((p) => [p.name, p.value.trim()]));
  const missing = template.params.filter((p) => !values.get(p));
  if (missing.length) return { kind: "missing", names: missing };
  return {
    kind: "ok",
    template,
    params: template.params.map((p) => ({ name: p, value: values.get(p)! })),
  };
}
