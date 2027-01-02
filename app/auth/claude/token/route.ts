import { token } from "@/lib/mcp/oauth";

// POST /auth/claude/token — Claude trades a code or refresh token for a new one.
export const POST = (request: Request) => token(request);
