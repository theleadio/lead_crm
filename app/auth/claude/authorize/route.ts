import { authorize } from "@/lib/mcp/oauth";

// /auth/claude/authorize — asks a signed-in staff member whether their Claude
// may read the ads and sales figures (lib/mcp/oauth.ts).
export const GET = (request: Request) => authorize(request);
export const POST = (request: Request) => authorize(request);
