import { handOff } from "@/lib/auth/flow";

// GET /auth/handoff?app=website&state= — sends a signed-in, permitted user
// back to another staff tool with a short-lived code (lib/auth/flow.ts).
export function GET(request: Request) {
  return handOff(request);
}
