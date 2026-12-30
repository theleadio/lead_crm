"use client";

import Link from "next/link";
import { useState } from "react";
import { sortRows } from "@/app/(app)/(crm)/sort-th";
import { LinkRow } from "@/components/link-row";
import { SortableHead, TableCard } from "@/components/list-kit";
import {
  Table,
  TableBody,
  TableCell,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatDateTime } from "@/lib/format/date";
import type { SignupSource, WorkshopSignup } from "@/lib/home/workshops";

const SOURCE: Record<SignupSource, string> = {
  ad: "Ad",
  organic: "Website, not an ad",
  unknown: "Unknown",
};

const sourceLabel = (p: WorkshopSignup) =>
  p.adName ? `${SOURCE[p.source]} · ${p.adName}` : SOURCE[p.source];

// What each heading sorts by. A session sorts by time of day, not by name.
const KEYS: Record<
  string,
  (p: WorkshopSignup) => string | number | null | undefined
> = {
  name: (p) => p.fullName,
  phone: (p) => p.phone,
  email: (p) => p.email,
  session: (p) =>
    p.session && `${/^(morning|上午)/i.test(p.session) ? 0 : 1} ${p.session}`,
  source: sourceLabel,
  signedUp: (p) => new Date(p.signedUpAt).getTime(),
};

// Sorts and opens rows the way a class's student list does.
export function SignupTable({ people }: { people: WorkshopSignup[] }) {
  // Unset until a heading is clicked: newest sign-up first.
  const [sort, setSort] = useState<string>();
  const head = (label: string, column: string) => (
    <SortableHead label={label} column={column} sort={sort} onSort={setSort} />
  );
  return (
    <TableCard>
      <Table>
        <TableHeader>
          <TableRow>
            {head("Name", "name")}
            {head("Phone", "phone")}
            {head("Email", "email")}
            {head("Session", "session")}
            {head("Source", "source")}
            {head("Signed up", "signedUp")}
          </TableRow>
        </TableHeader>
        <TableBody>
          {sortRows(people, sort, KEYS).map((p) => (
            <LinkRow key={p.id} href={`/people/${p.id}`}>
              <TableCell className="font-semibold">
                <Link href={`/people/${p.id}`} className="hover:text-blue-ink">
                  {p.fullName}
                </Link>
              </TableCell>
              <TableCell className="text-ink-muted whitespace-nowrap">
                {p.phone ?? "—"}
              </TableCell>
              <TableCell className="text-ink-muted">{p.email ?? "—"}</TableCell>
              <TableCell className="whitespace-nowrap">
                {p.session ?? "—"}
              </TableCell>
              <TableCell className="whitespace-nowrap">
                {sourceLabel(p)}
              </TableCell>
              <TableCell className="text-ink-muted whitespace-nowrap">
                {formatDateTime(p.signedUpAt)}
              </TableCell>
            </LinkRow>
          ))}
        </TableBody>
      </Table>
    </TableCard>
  );
}
