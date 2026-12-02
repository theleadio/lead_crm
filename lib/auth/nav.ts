import { HANDOFF_APPS } from "./handoff.ts";
import {
  permissionFor,
  type Resource,
  type Role,
  type Viewer,
} from "./permissions.ts";

// The inbox has no §6 row (migration 019): these roles see every
// conversation, as decided for the ticket inbox on 4 Nov. Mirrors
// seesWholeInbox in lib/inbox/service.ts, kept here so the nav stays free of
// database imports.
const INBOX_ROLES: readonly Role[] = [
  "super_admin",
  "management",
  "support",
  "sales",
];

const ALL_STAFF: readonly Role[] = [
  "super_admin",
  "management",
  "marketing",
  "sales",
  "support",
  "operations",
  "part_time",
];

// Spec §9 Shell: the sidebar shows only areas the role can read (§6). Hiding a
// link is UX; every API route keeps its own check. Companies share `person`.
export type NavGroup =
  "Workspace" | "Customers" | "Programmes" | "Marketing" | "Admin";

// Sidebar section order.
export const NAV_GROUPS: readonly NavGroup[] = [
  "Workspace",
  "Customers",
  "Programmes",
  "Marketing",
  "Admin",
];

const NAV_ITEMS: {
  href: string;
  label: string;
  // The sidebar section it sits under.
  group?: NavGroup;
  resource: Resource | null;
  // Reports only: the resource's read is not enough, the part_time
  // assigned-only kind of read does not open it.
  fullReadOnly?: boolean;
  // Inbox only: INBOX_ROLES, or any team member.
  inbox?: boolean;
  // Also shown to a team member whatever their role (migration 019).
  team?: boolean;
  // Shown to these roles only, whatever the resource (no §6 row).
  roles?: readonly Role[];
}[] = [
  {
    href: "/dashboard",
    label: "Dashboard",
    group: "Workspace",
    resource: null,
  },
  { href: "/people", label: "People", group: "Customers", resource: "person" },
  {
    href: "/companies",
    label: "Companies",
    group: "Customers",
    resource: "person",
  },
  { href: "/deals", label: "Deals", group: "Customers", resource: "deal" },
  {
    href: "/classes",
    label: "Classes",
    group: "Programmes",
    resource: "class",
  },
  // §9.7 sits beside Classes, not inside Settings: §6 gives operations full
  // course access while Settings is super_admin only.
  {
    href: "/courses",
    label: "Courses",
    group: "Programmes",
    resource: "class",
  },
  {
    href: "/enrolments",
    label: "Enrolments",
    group: "Programmes",
    resource: "enrolment",
  },
  // Before Enquiries: conversations come in here and become enquiries.
  {
    href: "/inbox",
    label: "Inbox",
    group: "Workspace",
    resource: null,
    inbox: true,
  },
  {
    href: "/enquiries",
    label: "Enquiries",
    group: "Customers",
    resource: "enquiry",
    team: true,
  },
  { href: "/tasks", label: "Tasks", group: "Workspace", resource: "task" },
  // §9.18, reserved: the §6 matrix has no Reports row, so Reports rides on
  // person read minus part_time's assigned-only kind (O62). It sits after
  // Tasks because it holds aggregates, not records to work.
  {
    href: "/reports/ads",
    label: "Reports",
    group: "Admin",
    resource: "person",
    fullReadOnly: true,
  },
  // The website and landing-page editors: the roles that may be handed to
  // thelead.io/admin (lib/auth/handoff.ts).
  {
    href: "/website",
    label: "Website",
    group: "Marketing",
    resource: null,
    roles: HANDOFF_APPS.website.roles,
  },
  // Marketing and sales (merged from lead_sales). Each page checks the role
  // again; these lists only decide who sees the menu item.
  {
    href: "/home",
    label: "Sales overview",
    group: "Workspace",
    resource: null,
    roles: ALL_STAFF,
  },
  {
    href: "/email",
    label: "Email marketing",
    group: "Marketing",
    resource: null,
    roles: ["super_admin", "management", "marketing"],
  },
  {
    href: "/social",
    label: "Social planner",
    group: "Marketing",
    resource: null,
    roles: ["super_admin", "management", "marketing"],
  },
  {
    href: "/sites",
    label: "Sites & funnels",
    group: "Marketing",
    resource: null,
    roles: ["super_admin", "management", "marketing", "sales", "operations"],
  },
  {
    href: "/automations",
    label: "Automations",
    group: "Marketing",
    resource: null,
    roles: ["super_admin", "management", "sales"],
  },
  {
    href: "/payments",
    label: "Payments",
    group: "Programmes",
    resource: null,
    roles: ["super_admin", "management", "sales", "operations"],
  },
  {
    href: "/settings",
    label: "Settings",
    group: "Admin",
    resource: "settings",
  },
];

// `inTeam`: the viewer is a member of at least one enquiry team, read by the
// layout (a team member works their team's enquiries whatever their role).
export function navFor(viewer: Viewer, inTeam = false) {
  return NAV_ITEMS.filter((i) => {
    if (i.roles) return i.roles.includes(viewer.role);
    if (i.inbox) return inTeam || INBOX_ROLES.includes(viewer.role);
    if (i.team && inTeam) return true;
    if (!i.resource) return true;
    const { allowed, assignedOnly } = permissionFor(viewer, i.resource, "read");
    return allowed && !(i.fullReadOnly && assignedOnly);
  }).map(({ href, label, group }) => ({ href, label, group }));
}
