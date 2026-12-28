import { NoAccess } from "../ui";
import { SortTh, sortRows } from "../sort-th";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/sales/auth/current-user";
import {
  canEditAutomations,
  listAutomations,
} from "@/lib/sales/automations/admin";
import { TRIGGER_LABEL } from "@/lib/sales/automations/model";
import { RowLink } from "../row-link";
import { Plus } from "lucide-react";
import { Badge, button, EmptyState, page, PageHeader, table as t } from "../ui";
import { SubmitButton } from "../social/submit-button";
import { toggleAutomationAction } from "./actions";
import { ResultNote } from "./shared";

// Automations (spec §1): the rules that run by themselves. New ones start
// switched off. Only management, super_admin and sales may see and change
// them (decided 4 Nov).
const AUTOMATION_SORTS = [
  ...["name", "when", "steps", "inProgress", "failed", "status"].flatMap(
    (c) => [c, `-${c}`],
  ),
];

export default async function AutomationsPage({
  searchParams,
}: PageProps<"/automations">) {
  const user = await getCurrentUser();
  if (!user) redirect("/sign-in");
  if (!canEditAutomations(user.role)) return <NoAccess />;
  const q = await searchParams;
  const result = Array.isArray(q.result) ? q.result[0] : q.result;
  const rawSort = Array.isArray(q.sort) ? q.sort[0] : q.sort;
  const sort =
    rawSort && AUTOMATION_SORTS.includes(rawSort) ? rawSort : undefined;
  // The whole list is loaded (it is short), so sorting it here covers every row.
  const automations = sortRows(await listAutomations(), sort, {
    name: (a) => a.name.toLowerCase(),
    when: (a) => TRIGGER_LABEL[a.trigger] ?? a.trigger,
    steps: (a) => a.steps,
    inProgress: (a) => a.inProgress,
    failed: (a) => a.failed,
    status: (a) => (a.active ? 0 : 1),
  });
  const sortHref = (next: string) => `/automations?sort=${next}`;

  return (
    <section className={page}>
      <PageHeader
        title="Automations"
        lede={
          <>
            &ldquo;When this happens, do that.&rdquo; Switch one off to stop new
            runs and hold the ones waiting.
          </>
        }
        action={
          <Link href="/automations/new" className={button}>
            <Plus className="size-[18px]" aria-hidden="true" />
            New automation
          </Link>
        }
      />
      <ResultNote code={result} />

      {automations.length === 0 ? (
        <EmptyState title="No automations yet">
          Start with a new-lead follow-up: tag the lead and give sales a task.
        </EmptyState>
      ) : (
        <div className={`${t.wrap} mt-[22px]`}>
          <table className={t.table}>
            <thead>
              <tr>
                <SortTh
                  label="Name"
                  column="name"
                  sort={sort}
                  hrefFor={sortHref}
                  className={t.th}
                />
                <SortTh
                  label="When"
                  column="when"
                  sort={sort}
                  hrefFor={sortHref}
                  className={t.th}
                />
                <SortTh
                  label="Steps"
                  column="steps"
                  sort={sort}
                  hrefFor={sortHref}
                  className={`${t.th} text-right`}
                />
                <SortTh
                  label="In progress"
                  column="inProgress"
                  sort={sort}
                  hrefFor={sortHref}
                  className={`${t.th} text-right`}
                />
                <SortTh
                  label="Failed"
                  column="failed"
                  sort={sort}
                  hrefFor={sortHref}
                  className={`${t.th} text-right`}
                />
                <SortTh
                  label="Status"
                  column="status"
                  sort={sort}
                  hrefFor={sortHref}
                  className={t.th}
                />
              </tr>
            </thead>
            <tbody>
              {automations.map((a) => (
                <RowLink
                  key={a.id}
                  href={`/automations/${a.id}`}
                  className={t.row}
                >
                  <td className={t.td}>
                    <Link href={`/automations/${a.id}`} className="font-medium">
                      {a.name}
                    </Link>
                  </td>
                  <td className={t.td}>
                    {TRIGGER_LABEL[a.trigger] ?? a.trigger}
                  </td>
                  <td className={`${t.td} ${t.num}`}>{a.steps}</td>
                  <td className={`${t.td} ${t.num}`}>{a.inProgress}</td>
                  <td
                    className={`${t.td} ${t.num} ${a.failed ? "text-danger font-bold" : ""}`}
                  >
                    {a.failed}
                  </td>
                  <td className={t.td}>
                    <form action={toggleAutomationAction}>
                      <input type="hidden" name="id" value={a.id} />
                      <input
                        type="hidden"
                        name="active"
                        value={a.active ? "off" : "on"}
                      />
                      <input type="hidden" name="from" value="list" />
                      <SubmitButton
                        pending={<Badge tone="grey">Saving…</Badge>}
                        title={
                          a.active
                            ? "Click to switch off"
                            : "Click to switch on"
                        }
                        aria-label={`${a.name} is ${a.active ? "on" : "off"}. Switch ${a.active ? "off" : "on"}`}
                        className="cursor-pointer rounded-full hover:opacity-80"
                      >
                        <Badge tone={a.active ? "green" : "grey"}>
                          {a.active ? "On" : "Off"}
                        </Badge>
                      </SubmitButton>
                    </form>
                  </td>
                </RowLink>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
