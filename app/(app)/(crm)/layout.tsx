import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { Search } from "lucide-react";
import { FlashToast } from "@/components/flash-toast";
import { JobTicker } from "@/components/job-ticker";
import { NewVersion } from "@/components/new-version";
import { getCurrentUser } from "@/lib/auth/current-user";
import { tickEnabled } from "@/lib/jobs/tick";
import { navFor } from "@/lib/auth/nav";
import { attentionCount, COUNTED } from "@/lib/sales/home/attention";
import { TopNav } from "./top-nav";
import { UserMenu } from "./user-menu";
import { Sidebar } from "./sidebar";
import { MobileMenu } from "./mobile-menu";
import { SIDEBAR_COLLAPSED, SIDEBAR_COOKIE } from "./sidebar-state";

const roleLabel = (role: string) => {
  const s = role.replace(/_/g, " ");
  return s.charAt(0).toUpperCase() + s.slice(1);
};

// Shell per spec Section 9: role-filtered sidebar (lib/auth/nav.ts) + top bar
// (global people search, signed-in user, sign out). Styled after design.pen
// "Navigation": a floating ink sidebar card and a pill top bar on the canvas.
export default async function CrmLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const user = await getCurrentUser();
  // No session, an expired one, or a deactivated account.
  if (!user) redirect("/sign-in");

  const sidebarCollapsed =
    (await cookies()).get(SIDEBAR_COOKIE)?.value === SIDEBAR_COLLAPSED;
  // A team member sees Inbox and Enquiries whatever their role (019).
  const inTeam = user.inTeam;

  const nav = navFor(user, inTeam);
  const of = (g: string) => nav.filter((i) => i.group === g);
  // Red numbers for things waiting on a person (failed automations, payments
  // to match, social posts to act on). Each count fails to 0, never the page.
  const counts = new Map<string, number>(
    await Promise.all(
      nav
        .filter((i) => (COUNTED as readonly string[]).includes(i.href))
        .map(
          async (i) =>
            [i.href, await attentionCount(user, i.href)] as [string, number],
        ),
    ),
  );
  const topGroups = ["Programmes", "Marketing"]
    .map((name) => ({
      name,
      items: of(name).map((i) => ({ ...i, count: counts.get(i.href) ?? 0 })),
    }))
    .filter((g) => g.items.length > 0);

  const mobileSections = [
    { name: "Main", items: of("Main") },
    ...topGroups,
    { name: "Account", items: of("Account") },
  ].filter((s) => s.items.length > 0);

  return (
    <div className="bg-surface flex min-h-screen gap-4 p-4">
      {/* Below md the drawer in the top bar replaces the sidebar rail. */}
      <div className="max-md:hidden">
        <Sidebar items={of("Main")} initialCollapsed={sidebarCollapsed} />
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-4">
        <header className="border-line bg-surface-raised flex items-center justify-between gap-4 rounded-full border py-2.5 pr-2.5 pl-3.5">
          <MobileMenu sections={mobileSections} />
          <div className="max-md:hidden">
            <TopNav groups={topGroups} />
          </div>
          <form
            action="/people"
            method="get"
            className="relative hidden min-w-0 flex-1 sm:block"
          >
            <Search
              aria-hidden="true"
              className="text-ink-subtle pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2"
            />
            <input
              type="search"
              name="q"
              required
              pattern=".*\S.*"
              aria-label="Search people"
              placeholder="Search people by name, email or phone…"
              className="bg-surface-sunken text-ink placeholder:text-ink-subtle focus-visible:outline-focus-ring w-full max-w-80 rounded-full py-2 pr-3 pl-9 text-[13px] focus-visible:outline-2 focus-visible:outline-offset-2"
            />
          </form>
          <div className="text-ink flex shrink-0 items-center gap-3 text-sm">
            <UserMenu
              fullName={user.fullName}
              email={user.email}
              roleLabel={roleLabel(user.role)}
              links={of("Account")}
            />
          </div>
        </header>
        {/* On a phone the search sits under the bar, as wide as the screen. */}
        <form action="/people" method="get" className="relative sm:hidden">
          <Search
            aria-hidden="true"
            className="text-ink-subtle pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2"
          />
          <input
            type="search"
            name="q"
            required
            pattern=".*\S.*"
            aria-label="Search people"
            placeholder="Search people by name, email or phone…"
            className="border-line bg-surface-raised text-ink placeholder:text-ink-subtle focus-visible:outline-focus-ring w-full rounded-full border py-2 pr-3 pl-9 text-[13px] focus-visible:outline-2 focus-visible:outline-offset-2"
          />
        </form>
        <main className="text-ink min-w-0 flex-1">{children}</main>
        <FlashToast />
        {/* Starts overdue background jobs; absent until the token is set. */}
        {tickEnabled(process.env) ? <JobTicker /> : null}
        <NewVersion />
      </div>
    </div>
  );
}
