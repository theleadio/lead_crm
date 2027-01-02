import { authorizationServer } from "@/lib/mcp/oauth";

export const GET = (request: Request) => authorizationServer(request);
