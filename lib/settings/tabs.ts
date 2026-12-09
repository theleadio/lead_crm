import { permissionFor, type Role } from "../auth/permissions.ts";
import { canEditEnquirySettings } from "../enquiries/settings.ts";

// Spec §9.15 settings-screen: the Settings tabs, in order. super_admin (the §6
// settings row) sees every tab; management, who may edit enquiry settings,
// sees only Enquiries. Integrations waits on proposal question 6. Audit log
// (§9.16) is last and follows the §6 audit_log row: super_admin only.
export type SettingsTab =
  "users" | "lost-reasons" | "tags" | "templates" | "enquiries" | "audit-log";

const TABS: { id: SettingsTab; label: string }[] = [
  { id: "users", label: "Users" },
  { id: "lost-reasons", label: "Lost reasons" },
  { id: "tags", label: "Tags" },
  { id: "templates", label: "Templates" },
  { id: "enquiries", label: "Enquiries" },
  { id: "audit-log", label: "Audit log" },
];

export function settingsTabsFor(role: Role) {
  const viewer = { id: "", role };
  const settings = permissionFor(viewer, "settings", "read").allowed;
  const audit = permissionFor(viewer, "audit_log", "read").allowed;
  return TABS.filter((t) =>
    t.id === "audit-log"
      ? audit
      : settings || (t.id === "enquiries" && canEditEnquirySettings(role)),
  );
}

// `?tab=` the viewer may open, else their first tab. Call only with tabs.
export function pickSettingsTab(
  tabs: { id: SettingsTab }[],
  wanted: string | string[] | undefined,
): SettingsTab {
  return tabs.find((t) => t.id === wanted)?.id ?? tabs[0].id;
}
