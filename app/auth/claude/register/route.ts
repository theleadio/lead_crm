import { register } from "@/lib/mcp/oauth";

// POST /auth/claude/register — Claude asks for its client id.
export const POST = (request: Request) => register(request);
