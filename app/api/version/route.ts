// GET /api/version — which build is running now. Open tabs compare it with
// the build they were loaded from (components/new-version.tsx). Public and
// harmless: an opaque id, never cached.
export function GET() {
  return Response.json(
    { build: process.env.NEXT_PUBLIC_BUILD_ID ?? "" },
    { headers: { "Cache-Control": "no-store" } },
  );
}
