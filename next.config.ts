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

const nextConfig: NextConfig = {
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
