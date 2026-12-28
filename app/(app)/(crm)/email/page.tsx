import { NoAccess } from "../ui";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Copy, Plus } from "lucide-react";
import { getCurrentUser } from "@/lib/sales/auth/current-user";
import {
  canEditEmail,
  consentSummary,
  listCampaigns,
  listUserTemplates,
} from "@/lib/sales/email/marketing";
import { EMAIL_TEMPLATES } from "@/lib/sales/email/templates";
import { RowLink } from "../row-link";
import {
  button,
  EmptyState,
  myt,
  page,
  PageHeader,
  searchField,
  Segmented,
  StatTile,
  table as t,
  tiles,
  Toolbar,
} from "../ui";
import { SortTh, sortRows } from "../sort-th";
import { duplicateAction, newCampaignAction } from "./actions";
import { ResultNote, StatusBadge } from "./shared";

// Email marketing (build plan phase 3): newsletter campaigns. A campaign only
// goes to people who agreed to marketing email (PDPA), so the first thing
// this page shows is how many people that is.

type Filter = "all" | "drafts" | "sent";
const FILTERS: { key: Filter; label: string }[] = [
  { key: "all", label: "All" },
  { key: "drafts", label: "Drafts" },
  { key: "sent", label: "Sent" },
];
const EMAIL_SORTS = ["name", "status", "recipients", "sent", "created"].flatMap(
  (c) => [c, `-${c}`],
);
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

export default async function EmailPage({ searchParams }: PageProps<"/email">) {
  const user = await getCurrentUser();
  if (!user) redirect("/sign-in");
  if (!canEditEmail(user.role)) return <NoAccess />;
  const q = await searchParams;
  const result = one(q.result);
  const show: Filter =
    one(q.show) === "drafts"
      ? "drafts"
      : one(q.show) === "sent"
        ? "sent"
        : "all";
  const search = (one(q.q) ?? "").trim().slice(0, 200);
  const [all, consent, myTemplates] = await Promise.all([
    listCampaigns(),
    consentSummary(),
    listUserTemplates().catch(() => []),
  ]);
  const rawSort = one(q.sort);
  const sort = rawSort && EMAIL_SORTS.includes(rawSort) ? rawSort : undefined;
  const filtered = all.filter(
    (c) =>
      (show === "all" ||
        (show === "drafts"
          ? c.status === "draft" || c.status === "scheduled"
          : c.status === "sending" || c.status === "sent")) &&
      (!search ||
        `${c.name} ${c.subject}`.toLowerCase().includes(search.toLowerCase())),
  );
  // The whole filtered list is loaded, so sorting it here covers every row.
  const campaigns = sortRows(filtered, sort, {
    name: (c) => c.name.toLowerCase(),
    status: (c) => c.status,
    recipients: (c) => c.recipientCount,
    sent: (c) => c.counts.sent,
    created: (c) => c.createdAt.getTime(),
  });
  const sortHref = (next: string) => {
    const p = new URLSearchParams();
    if (show !== "all") p.set("show", show);
    if (search) p.set("q", search);
    p.set("sort", next);
    return `/email?${p}`;
  };
  const hrefFor = (f: Filter) => {
    const p = new URLSearchParams();
    if (f !== "all") p.set("show", f);
    if (search) p.set("q", search);
    if (sort) p.set("sort", sort);
    const s = p.toString();
    return s ? `/email?${s}` : "/email";
  };

  return (
    <section className={page}>
      <PageHeader
        title="Email marketing"
        lede="Newsletters go only to people who agreed to marketing email."
        action={
          <form action={newCampaignAction} className="flex items-center gap-2">
            <select
              name="template"
              aria-label="Start from"
              defaultValue=""
              className={searchField}
            >
              <option value="">Blank campaign</option>
              {EMAIL_TEMPLATES.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.label}
                </option>
              ))}
              {myTemplates.length > 0 && (
                <optgroup label="My templates">
                  {myTemplates.map((t) => (
                    <option key={t.id} value={`my:${t.id}`}>
                      {t.name}
                    </option>
                  ))}
                </optgroup>
              )}
            </select>
            <button type="submit" className={button}>
              <Plus className="size-[18px]" aria-hidden="true" />
              New campaign
            </button>
          </form>
        }
      />
      <ResultNote code={result} />

      <div className={tiles}>
        <StatTile
          label="Can be emailed"
          value={consent.consented.toLocaleString("en-MY")}
          note={`of ${consent.withEmail.toLocaleString("en-MY")} people with an email address`}
        />
      </div>
      {consent.consented === 0 && (
        <p className="text-ink-muted mt-2 max-w-[75ch] text-sm">
          No one has agreed to marketing email yet, so a campaign would reach no
          one. Website and Meta form sign-ups who tick the box are added
          automatically. For people who already opted in elsewhere, see
          docs/email-marketing.md (the consent import).
        </p>
      )}

      <Toolbar>
        <Segmented
          label="Filter"
          options={FILTERS.map((f) => ({
            label: f.label,
            href: hrefFor(f.key),
            current: f.key === show,
          }))}
        />
        <form action="/email" className="contents">
          {show !== "all" && <input type="hidden" name="show" value={show} />}
          {sort && <input type="hidden" name="sort" value={sort} />}
          <input
            type="search"
            name="q"
            defaultValue={search}
            placeholder="Search campaigns"
            aria-label="Search campaigns"
            className={searchField}
          />
        </form>
      </Toolbar>

      {campaigns.length === 0 ? (
        <EmptyState
          title={
            all.length === 0
              ? "No campaigns yet"
              : search
                ? "No campaigns match that search"
                : show === "sent"
                  ? "Nothing sent yet"
                  : "No drafts"
          }
        >
          {all.length === 0 &&
            "Start a new campaign, pick who it goes to and send yourself a test."}
        </EmptyState>
      ) : (
        <div className={t.wrap}>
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
                  label="Status"
                  column="status"
                  sort={sort}
                  hrefFor={sortHref}
                  className={t.th}
                />
                <SortTh
                  label="Recipients"
                  column="recipients"
                  sort={sort}
                  hrefFor={sortHref}
                  className={`${t.th} text-right`}
                />
                <SortTh
                  label="Sent"
                  column="sent"
                  sort={sort}
                  hrefFor={sortHref}
                  className={`${t.th} text-right`}
                />
                <SortTh
                  label="Created"
                  column="created"
                  sort={sort}
                  hrefFor={sortHref}
                  className={t.th}
                />
                <th className={`${t.th} w-px`}>
                  <span className="sr-only">Duplicate</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {campaigns.map((c) => (
                <RowLink key={c.id} href={`/email/${c.id}`} className={t.row}>
                  <td className={t.td}>
                    <Link href={`/email/${c.id}`} className="font-medium">
                      {c.name}
                    </Link>
                  </td>
                  <td className={t.td}>
                    <StatusBadge status={c.status} />
                    {c.status === "scheduled" && c.scheduledAt && (
                      <span className={`${t.sub} mt-0.5`}>
                        {myt(c.scheduledAt)}
                      </span>
                    )}
                  </td>
                  <td className={`${t.td} ${t.num}`}>
                    {c.recipientCount?.toLocaleString("en-MY") ?? "—"}
                  </td>
                  <td className={`${t.td} ${t.num}`}>
                    {c.status === "draft" || c.status === "scheduled" ? (
                      "—"
                    ) : (
                      <>
                        {c.counts.sent.toLocaleString("en-MY")}
                        {c.counts.failed > 0 && (
                          <span className={t.sub}>
                            {c.counts.failed} failed
                          </span>
                        )}
                      </>
                    )}
                  </td>
                  <td className={`${t.td} whitespace-nowrap`}>
                    {myt(c.createdAt)}
                  </td>
                  <td className={`${t.td} pl-0`}>
                    <form action={duplicateAction}>
                      <input type="hidden" name="id" value={c.id} />
                      <button
                        type="submit"
                        title="Duplicate"
                        aria-label={`Duplicate ${c.name}`}
                        className="text-ink-muted hover:text-ink hover:bg-hover-nav grid cursor-pointer place-items-center rounded-md p-1.5"
                      >
                        <Copy className="size-4" aria-hidden="true" />
                      </button>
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
