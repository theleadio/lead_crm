import { handleMcp } from "@/lib/mcp/server";

// POST /api/mcp — the look-only connector for staff members' own Claude
// (lib/mcp/server.ts). GET is not offered: nothing is ever pushed.
export const POST = (request: Request) => handleMcp(request);
