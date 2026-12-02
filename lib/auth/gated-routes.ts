// Which paths on the app host need a signed session at the proxy. Pure, so
// tests can import it without Next. CRM screens first, then the sales
// screens that came in with the lead_sales merge. Anything not listed passes
// the proxy (public pages, the public API); every API route and each
// layout still checks the user itself.
export const GATED_PREFIXES = [
  // CRM
  "/people",
  "/companies",
  "/deals",
  "/classes",
  "/enrolments",
  "/enquiries",
  "/settings",
  "/dashboard",
  "/courses",
  "/tasks",
  "/inbox",
  "/reports",
  "/website",
  // Sales (was lead_sales)
  "/home",
  "/automations",
  "/email",
  "/payments",
  "/sites",
  "/social",
];

export function isGatedPath(pathname: string): boolean {
  return (
    pathname.startsWith("/(crm)") ||
    pathname.startsWith("/(sales)") ||
    GATED_PREFIXES.some((p) => pathname.startsWith(p))
  );
}
