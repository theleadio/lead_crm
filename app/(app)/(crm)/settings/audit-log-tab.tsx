"use client";

import { Fragment, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { ChevronRight } from "lucide-react";
import { DateField } from "@/components/date-field";
import {
  EmptyRow,
  FilterRow,
  FilterSelect,
  Pagination,
  TableCard,
} from "@/components/list-kit";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import type { FieldChange } from "@/lib/audit-log";

// Spec §9.16 Audit log (audit-log-viewer spec): read-only, super_admin only.
// The page loads the rows and labels them; this part only moves the filters
// and the page number in the URL and opens rows. No export, no delete.

export type AuditDisplayRow = {
  id: string;
  when: string;
  who: string;
  action: string;
  recordType: string;
  // Set when the row names one record: linked while it still exists.
  hasRecord: boolean;
  link: string | null;
  ip: string | null;
  // Null when the row stored neither before nor after: no expand control.
  changes: FieldChange[] | null;
};

const COLUMNS = 6;

export function AuditLogTab({
  rows,
  total,
  page,
  limit,
  filters,
  datesReversed,
  users,
  entities,
  actions,
}: {
  rows: AuditDisplayRow[];
  total: number;
  page: number;
  limit: number;
  filters: {
    user: string;
    entity: string;
    action: string;
    from: string;
    to: string;
  };
  datesReversed: boolean;
  users: [string, string][];
  entities: [string, string][];
  actions: [string, string][];
}) {
  const router = useRouter();
  const params = useSearchParams();
  const [open, setOpen] = useState<Set<string>>(new Set());

  // A filter change goes back to page 1; the tab stays in the URL.
  function go(key: string, value: string) {
    const next = new URLSearchParams(params.toString());
    next.set("tab", "audit-log");
    if (value) next.set(key, value);
    else next.delete(key);
    if (key !== "page") next.delete("page");
    router.push(`?${next.toString()}`, { scroll: false });
  }

  function toggle(id: string) {
    setOpen((prev) => {
      const next = new Set(prev);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }

  return (
    <div className="space-y-4">
      <FilterRow>
        <FilterSelect
          label="User"
          value={filters.user}
          onChange={(v) => go("user", v)}
          options={users}
        />
        <FilterSelect
          label="Record type"
          value={filters.entity}
          onChange={(v) => go("entity", v)}
          options={entities}
        />
        <FilterSelect
          label="Action"
          value={filters.action}
          onChange={(v) => go("action", v)}
          options={actions}
        />
        <DateField
          className="w-44"
          aria-label="From"
          placeholder="From (7 days ago)"
          value={filters.from}
          onChange={(v) => go("from", v)}
        />
        <DateField
          className="w-44"
          aria-label="To"
          placeholder="To (today)"
          value={filters.to}
          onChange={(v) => go("to", v)}
        />
      </FilterRow>

      {datesReversed && (
        <p role="alert" className="text-danger text-sm">
          The start date is after the end date.
        </p>
      )}

      <TableCard>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>When</TableHead>
              <TableHead>Who</TableHead>
              <TableHead>Action</TableHead>
              <TableHead>Record type</TableHead>
              <TableHead>Record</TableHead>
              <TableHead>IP</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.length === 0 && !datesReversed && (
              <EmptyRow columns={COLUMNS}>
                No activity matches these filters. Try a wider date range.
              </EmptyRow>
            )}
            {rows.map((r) => {
              const expanded = open.has(r.id);
              return (
                <Fragment key={r.id}>
                  <TableRow>
                    <TableCell className="whitespace-nowrap">
                      {r.changes ? (
                        <button
                          type="button"
                          onClick={() => toggle(r.id)}
                          aria-expanded={expanded}
                          aria-controls={`audit-${r.id}`}
                          className="hover:text-ink focus-visible:outline-focus-ring inline-flex cursor-pointer items-center gap-1 rounded-sm focus-visible:outline-2"
                        >
                          <ChevronRight
                            aria-hidden="true"
                            className={`size-4 transition-transform ${expanded ? "rotate-90" : ""}`}
                          />
                          {r.when}
                          <span className="sr-only">, show changes</span>
                        </button>
                      ) : (
                        <span className="pl-5">{r.when}</span>
                      )}
                    </TableCell>
                    <TableCell>{r.who}</TableCell>
                    <TableCell>{r.action}</TableCell>
                    <TableCell>{r.recordType}</TableCell>
                    <TableCell>
                      {r.link ? (
                        <a href={r.link} className="underline">
                          {r.recordType}
                        </a>
                      ) : (
                        r.hasRecord && r.recordType
                      )}
                    </TableCell>
                    <TableCell className="text-ink-muted">{r.ip}</TableCell>
                  </TableRow>
                  {r.changes && expanded && (
                    <TableRow id={`audit-${r.id}`}>
                      <TableCell
                        colSpan={COLUMNS}
                        className="bg-surface-sunken"
                      >
                        <Changes changes={r.changes} />
                      </TableCell>
                    </TableRow>
                  )}
                </Fragment>
              );
            })}
          </TableBody>
        </Table>
      </TableCard>

      <Pagination
        page={page}
        limit={limit}
        total={total}
        onPage={(p) => go("page", String(p))}
      />
    </div>
  );
}

function Changes({ changes }: { changes: FieldChange[] }) {
  if (!changes.length)
    return <p className="text-ink-muted text-sm">No field changed.</p>;
  return (
    <table className="w-full text-sm">
      <thead className="text-ink-muted text-left">
        <tr>
          <th className="w-48 py-1 pr-4 font-medium">Field</th>
          <th className="py-1 pr-4 font-medium">Before</th>
          <th className="py-1 font-medium">After</th>
        </tr>
      </thead>
      <tbody>
        {changes.map((c) => (
          <tr key={c.field} className="align-top">
            <td className="py-1 pr-4">{c.field}</td>
            <td className="py-1 pr-4 break-all whitespace-pre-wrap">
              {c.old ?? "—"}
            </td>
            <td className="py-1 break-all whitespace-pre-wrap">
              {c.new ?? "—"}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
