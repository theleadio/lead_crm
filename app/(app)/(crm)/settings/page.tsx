import { NoAccess } from "../ui";
import Link from "next/link";
import { notFound } from "next/navigation";
import { TabStrip } from "@/components/tab-strip";
import {
  ACTION_OPTIONS,
  actionLabel,
  changedFields,
  ENTITY_LABELS,
  entityLabel,
  listAuditLog,
  PAGE_SIZE,
  parseAuditFilters,
  recordLinks,
} from "@/lib/audit-log";
import { getCurrentUser } from "@/lib/auth/current-user";
import { formatDateTime } from "@/lib/format/date";
import { settingsView } from "@/lib/enquiries/settings";
import { ENQUIRY_CHANNELS } from "@/lib/enquiries/types";
import { listAllLostReasons } from "@/lib/settings/lost-reasons";
import { listAllTags } from "@/lib/settings/tags";
import { pickSettingsTab, settingsTabsFor } from "@/lib/settings/tabs";
import { listUsers } from "@/lib/users/service";
import { AuditLogTab } from "./audit-log-tab";
import { EnquirySettings } from "./enquiries/enquiry-settings";
import { LostReasonsTab } from "./lost-reasons-tab";
import { TagsTab } from "./tags-tab";
import { TemplatesTab } from "./templates-tab";
import { UsersTab } from "./users-tab";

// Spec §9.15 Settings (design 1): one server page, the tab in `?tab=`.
// super_admin sees every tab, management only Enquiries, anyone else gets
// not-found. Only the selected tab's data is loaded; every API route behind
// the tabs checks the role again.
export default async function SettingsPage(props: PageProps<"/settings">) {
  const user = await getCurrentUser();
  const tabs = user ? settingsTabsFor(user.role) : [];
  if (!user) notFound();
  if (!tabs.length) return <NoAccess />;
  const searchParams = await props.searchParams;
  const tab = pickSettingsTab(tabs, searchParams.tab);

  return (
    // Full width like the other list pages: the Users table needs the room.
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-semibold">Settings</h1>
        {/* Courses keeps its own page (§9.7); every Settings viewer reads it. */}
        <Link
          href="/courses"
          className="text-ink-muted hover:text-ink text-sm underline"
        >
          Courses
        </Link>
      </div>
      <TabStrip tabs={tabs} active={tab} label="Settings sections" />
      <section
        role="tabpanel"
        id={`panel-${tab}`}
        aria-labelledby={`tab-${tab}`}
      >
        {tab === "users" && (
          <UsersTab users={await listUsers()} viewerId={user.id} />
        )}
        {tab === "lost-reasons" && (
          <LostReasonsTab reasons={await listAllLostReasons()} />
        )}
        {tab === "tags" && <TagsTab tags={await listAllTags()} />}
        {tab === "templates" && <TemplatesTab />}
        {tab === "enquiries" && (
          // The width it had on its own page.
          <div className="max-w-4xl">
            <EnquirySettings
              view={await settingsView()}
              channels={[...ENQUIRY_CHANNELS]}
            />
          </div>
        )}
        {tab === "audit-log" && <AuditLog searchParams={searchParams} />}
      </section>
    </div>
  );
}

// §9.16: rows labelled here, on the server, so the browser gets text only.
async function AuditLog({
  searchParams,
}: {
  searchParams: Record<string, string | string[] | undefined>;
}) {
  const f = parseAuditFilters(searchParams);
  const [{ rows, total }, users] = await Promise.all([
    listAuditLog(f),
    listUsers(),
  ]);
  const links = await recordLinks(rows);
  const options = (labels: Record<string, string>) =>
    Object.entries(labels).sort((a, b) => a[1].localeCompare(b[1]));
  return (
    <AuditLogTab
      rows={rows.map((r) => ({
        id: r.id,
        when: formatDateTime(r.at),
        who: r.who,
        action: actionLabel(r.action),
        recordType: r.entity ? entityLabel(r.entity) : "",
        hasRecord: !!r.entityId,
        link: links[r.id] ?? null,
        ip: r.ip,
        changes:
          r.before == null && r.after == null
            ? null
            : changedFields(r.before, r.after),
      }))}
      total={total}
      page={f.page}
      limit={PAGE_SIZE}
      filters={{
        user: f.userId ?? "",
        entity: f.entity ?? "",
        action: f.action ?? "",
        from: f.fromDate,
        to: f.toDate,
      }}
      datesReversed={f.datesReversed}
      users={users.map((u) => [u.id, u.fullName])}
      entities={options(ENTITY_LABELS)}
      actions={ACTION_OPTIONS}
    />
  );
}
