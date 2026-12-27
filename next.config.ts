import type { NextConfig } from "next";

// The public schedule and enquiry pages moved to the website on 8 Dec 2026.
// Old links (search results, emails, WhatsApp messages, bookmarks) land on the
// website's pages instead of a 404. Not on the Sites host, where every path is
// a funnel page (lib/sales/sites/host.ts PUBLIC_HOST): a funnel may use these
// paths too.
const SITES_HOST = [
  {
    type: "host" as const,
    value: "(ai\\.thelead\\.io|site\\.localhost)(:\\d+)?",
  },
];
const WEBSITE = "https://thelead.io";
const moved: [string, string][] = [
  ["/schedule", "/programmes-events/"],
  ["/zh/schedule", "/programmes-events/"],
  ["/enquiry/:path*", "/contact-us-lead/"],
  ["/zh/enquiry/:path*", "/contact-us-lead/"],
  // There is no Chinese landing page; /zh used to redirect to the schedule.
  ["/zh", "/"],
];

// Baseline browser protections on every response (review of 12 Dec 2026).
// Pages that need more set their own (the public pages send a full CSP).
//   nosniff         — a file is only run as what its Content-Type says.
//   Referrer-Policy — the browser default, stated so a change can't widen it.
//   X-Frame-Options — no other site may show a CRM screen in a frame
//                     (clickjacking). Embed blocks are left out: their own CSP
//                     already says which pages may frame them.
const SECURITY_HEADERS = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
];

// Which build this is, so an open tab can tell the site has been updated
// (components/new-version.tsx, GET /api/version). Netlify sets DEPLOY_ID in
// every build; without it (local runs) no note is ever shown.
const BUILD_ID = process.env.DEPLOY_ID || process.env.COMMIT_REF || "";

const nextConfig: NextConfig = {
  env: { NEXT_PUBLIC_BUILD_ID: BUILD_ID },
  // The help form's optional receipt or HRDC letter goes up with the form: up
  // to 5MB (lib/public/help.ts), so the action's body limit is a little more.
  experimental: { serverActions: { bodySizeLimit: "6mb" } },
  async headers() {
    return [
      { source: "/:path*", headers: SECURITY_HEADERS },
      {
        source: "/:path((?!api/site/embed/|api/website/embed/).*)",
        headers: [{ key: "X-Frame-Options", value: "SAMEORIGIN" }],
      },
    ];
  },
  async redirects() {
    return moved.map(([source, to]) => ({
      source,
      destination: `${WEBSITE}${to}`,
      permanent: true,
      missing: SITES_HOST,
    }));
  },
};

export default nextConfig;
