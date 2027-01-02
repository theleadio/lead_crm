import { protectedResource } from "@/lib/mcp/oauth";

// Also answers /.well-known/oauth-protected-resource/api/mcp, where Claude
// looks first.
export const GET = (request: Request) => protectedResource(request);
