import { z } from "zod";
import { clientIp, writeAudit } from "../audit.ts";
import type { Viewer } from "../auth/permissions.ts";
import { adsReportQuerySchema, kualaLumpurDay } from "../validation/report.ts";
import { bearerViewer, crmOrigin, mayReadReports } from "./oauth.ts";
import {
  adPerformance,
  adsAndSalesSummary,
  campaignPerformance,
} from "./reports.ts";

// The CRM as a connector for a staff member's own Claude: three look-only
// tools over the ads report. MCP over HTTP, one JSON answer per POST, nothing
// kept between calls. It speaks the versions with the `initialize` step; a
// client on 2026-07-28 or later is told so and falls back.
// Add a tool only if it returns totals and changes nothing.

const VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26"];

const day = z.iso.date();
const range = { from: day, to: day };

const DATES = {
  from: {
    type: "string",
    format: "date",
    description: "First day, YYYY-MM-DD, Malaysia time",
  },
  to: {
    type: "string",
    format: "date",
    description: "Last day, included. For one day, the same as from.",
  },
};

const schema = (extra: Record<string, unknown> = {}) => ({
  type: "object",
  properties: { ...DATES, ...extra },
  required: ["from", "to"],
  additionalProperties: false,
});

type Tool = {
  title: string;
  description: string;
  inputSchema: object;
  args: z.ZodType<{ from: string; to: string; campaign_id?: string }>;
  run: (
    viewer: Viewer,
    q: ReturnType<typeof adsReportQuerySchema.parse>,
    args: { campaign_id?: string },
  ) => Promise<unknown>;
};

const TOOLS: Record<string, Tool> = {
  ads_and_sales_summary: {
    title: "Ads and sales summary",
    description:
      "LEAD's ad spend, ad results, revenue, orders and sign-ups for a period (up to 400 days), with the period before for comparison, a line per day, per class and per source. Start here for a daily or weekly report.",
    inputSchema: schema(),
    args: z.strictObject(range),
    run: (v, q) => adsAndSalesSummary(v, q),
  },
  campaign_performance: {
    title: "Campaign performance",
    description:
      "Every Meta ad campaign in a period: spend, clicks, WhatsApp chats, checkouts, and the sign-ups and revenue the CRM credits to it.",
    inputSchema: schema(),
    args: z.strictObject(range),
    run: (v, q) => campaignPerformance(v, q),
  },
  ad_performance: {
    title: "Ad performance",
    description:
      "Every single Meta ad in a period: spend, clicks, WhatsApp chats, checkouts and paid sign-ups. Give campaign_id (from campaign_performance) for one campaign only.",
    inputSchema: schema({
      campaign_id: {
        type: "string",
        description: "Optional. Only this campaign's ads.",
      },
    }),
    args: z.strictObject({ ...range, campaign_id: z.string().optional() }),
    run: (v, q, a) => adPerformance(v, q, a.campaign_id),
  },
};

const text = (value: unknown, isError = false) => ({
  content: [
    {
      type: "text",
      text: typeof value === "string" ? value : JSON.stringify(value),
    },
  ],
  isError,
});

async function callTool(
  viewer: Viewer,
  tool: Tool,
  name: string,
  raw: unknown,
  ip: string | null,
) {
  const invalid = (err: z.ZodError) =>
    text(
      `${err.issues[0].path.join(".") || "Request"}: ${err.issues[0].message}`,
      true,
    );
  const args = tool.args.safeParse(raw ?? {});
  if (!args.success) return invalid(args.error);
  const q = adsReportQuerySchema.safeParse(args.data);
  if (!q.success) return invalid(q.error);
  // Figures leave the CRM here, so who read what is kept.
  await writeAudit({
    userId: viewer.id,
    action: "view",
    entity: "ads_report",
    entityId: null,
    before: null,
    after: { by: "claude", tool: name, ...args.data },
    ip,
  });
  try {
    return text(await tool.run(viewer, q.data, args.data));
  } catch (err) {
    console.error(`[claude connector] ${name} failed`, err);
    return text(
      "The CRM couldn't read these figures just now. Try again in a minute; don't guess the numbers.",
      true,
    );
  }
}

const reply = (body: unknown, status = 200, headers = {}) =>
  Response.json(body, {
    status,
    headers: { "cache-control": "no-store", ...headers },
  });
const rpcError = (id: unknown, code: number, message: string, status = 200) =>
  reply({ jsonrpc: "2.0", id: id ?? null, error: { code, message } }, status);

export async function handleMcp(request: Request): Promise<Response> {
  const viewer = await bearerViewer(request);
  if (!viewer)
    return reply({ error: "invalid_token" }, 401, {
      "www-authenticate": `Bearer resource_metadata="${crmOrigin(request)}/.well-known/oauth-protected-resource/api/mcp"`,
    });
  if (!mayReadReports(viewer))
    return rpcError(
      null,
      -32000,
      "Your CRM role can't open the ads report.",
      403,
    );

  const version = request.headers.get("mcp-protocol-version");
  if (version && !VERSIONS.includes(version))
    return rpcError(
      null,
      -32000,
      `Unsupported protocol version (supported versions: ${VERSIONS.join(", ")})`,
      400,
    );

  const msg = await request.json().catch(() => undefined);
  if (msg === undefined) return rpcError(null, -32700, "Parse error", 400);
  if (typeof msg?.method !== "string" || Array.isArray(msg))
    return rpcError(null, -32600, "Invalid request", 400);
  const { id, method, params } = msg;
  // A notification (no id) gets no answer.
  if (id === undefined) return new Response(null, { status: 202 });
  const ok = (result: unknown) => reply({ jsonrpc: "2.0", id, result });

  switch (method) {
    case "initialize":
      return ok({
        protocolVersion: VERSIONS.includes(params?.protocolVersion)
          ? params.protocolVersion
          : VERSIONS[0],
        capabilities: { tools: {} },
        serverInfo: { name: "lead-crm", title: "LEAD CRM", version: "1.0.0" },
        instructions: `Look-only ads and sales figures from LEAD's CRM. Money is Malaysian ringgit (MYR); days are Malaysia time, and today is ${kualaLumpurDay()}. Follow how_to_read and ad_data in every answer, and name any day whose ad figures are not in yet.`,
      });
    case "ping":
      return ok({});
    case "tools/list":
      return ok({
        tools: Object.entries(TOOLS).map(([name, t]) => ({
          name,
          title: t.title,
          description: t.description,
          inputSchema: t.inputSchema,
          annotations: {
            title: t.title,
            readOnlyHint: true,
            destructiveHint: false,
            idempotentHint: true,
            openWorldHint: false,
          },
        })),
      });
    case "tools/call": {
      const name = String(params?.name);
      if (!Object.hasOwn(TOOLS, name))
        return rpcError(id, -32602, `Unknown tool: ${name}`);
      return ok(
        await callTool(
          viewer,
          TOOLS[name],
          name,
          params.arguments,
          clientIp(request.headers.get("x-forwarded-for")),
        ),
      );
    }
    default:
      return rpcError(id, -32601, "Method not found");
  }
}
