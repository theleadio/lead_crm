import Link from "next/link";
import { formatMoneyMyr } from "@/lib/format/money";
import { LinkRow } from "@/components/link-row";
import { EmptyRow, TableCard } from "@/components/list-kit";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { enumLabel, levelMix, type RosterRow } from "@/lib/classes/types";
import { formatDate } from "@/lib/format/date";
import { AddEnrolment } from "./add-enrolment";
import { EditRemark } from "./edit-remark";

// §9.10 Roster: who is in the class. Each row leads to the enrolment's own
// screen (§9.11), where its status, payments and transfer live; Add is here
// because a class is where staff enrol someone, and changing a status or
// transferring is not — those need the §12.4 moves and the target class's
// seats, which the enrolment screen shows. No phone and no email — the roster
// says who is coming, not how to reach them.

export function RosterTab({
  classId,
  rows,
  canExport,
  canWriteEnrolment,
}: {
  classId: string;
  rows: RosterRow[];
  // §6 export row: super_admin full, operations "class lists".
  canExport: boolean;
  // §6 enrolment row: super_admin and operations add; the route checks again.
  canWriteEnrolment: boolean;
}) {
  return (
    <div
      role="tabpanel"
      id="panel-roster"
      aria-labelledby="tab-roster"
      className="space-y-4"
    >
      <div className="flex items-center justify-between gap-4">
        <div className="space-y-1">
          <p className="text-ink-muted text-sm">
            {rows.length} {rows.length === 1 ? "enrolment" : "enrolments"},
            every status included.
          </p>
          <LevelMixLine rows={rows} />
        </div>
        <span className="flex flex-wrap gap-2">
          {canWriteEnrolment && <AddEnrolment classId={classId} />}
          {canExport && (
            <Button asChild variant="outline">
              {/* A download, not a navigation: the route answers with a CSV. */}
              <Link
                href={`/api/classes/${classId}/roster/export`}
                prefetch={false}
              >
                Export CSV
              </Link>
            </Button>
          )}
        </span>
      </div>

      <TableCard>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Name</TableHead>
              <TableHead>IC number</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>Seat</TableHead>
              <TableHead>Level</TableHead>
              <TableHead>Payer</TableHead>
              <TableHead>Price paid</TableHead>
              <TableHead>Remark</TableHead>
              <TableHead>Enrolled</TableHead>
              <TableHead>Booked by</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.length === 0 && (
              <EmptyRow columns={10}>
                Nobody is enrolled in this class yet.
              </EmptyRow>
            )}
            {rows.map((row) => (
              // §9.11: the row opens the enrolment itself, where its status,
              // payments and transfer live; the person is one click on.
              <LinkRow key={row.id} href={`/enrolments/${row.id}`}>
                <TableCell className="font-semibold">
                  <Link
                    href={`/enrolments/${row.id}`}
                    className="hover:text-blue-ink"
                  >
                    {row.personName}
                  </Link>
                </TableCell>
                <TableCell className="text-ink-muted">
                  {row.icNumber ?? "—"}
                </TableCell>
                <TableCell>{enumLabel(row.status)}</TableCell>
                <TableCell>
                  {/* §12.1: whether this row is holding a seat, decided by the
                      same predicate as the header's counts. */}
                  <Badge variant={row.holdsSeat ? "success" : "secondary"}>
                    {row.holdsSeat ? "Holding" : "No seat"}
                  </Badge>
                </TableCell>
                <TableCell>
                  {/* Level badges are labels, not a state, so no dot. */}
                  <span className="flex flex-wrap gap-1 [&>[data-slot=badge]]:before:hidden">
                    {row.firstTimer && <Badge>First-timer</Badge>}
                    {row.priorMastery && (
                      <Badge variant="secondary">Mastery</Badge>
                    )}
                    {row.priorCertification && (
                      <Badge variant="secondary">Certification</Badge>
                    )}
                    {row.leadersClub && <Badge variant="success">LC</Badge>}
                    {!row.firstTimer &&
                      !row.priorMastery &&
                      !row.priorCertification && (
                        <Badge variant="secondary">Returning</Badge>
                      )}
                  </span>
                </TableCell>
                <TableCell className="text-ink-muted">
                  {enumLabel(row.payerType)}
                </TableCell>
                <TableCell className="text-ink-muted">
                  {row.pricePaidMyr ? formatMoneyMyr(row.pricePaidMyr) : "—"}
                </TableCell>
                <TableCell className="text-ink-muted max-w-72 min-w-40 break-words whitespace-normal">
                  {canWriteEnrolment ? (
                    <EditRemark
                      id={row.id}
                      version={row.version}
                      personName={row.personName}
                      remark={row.remark}
                    />
                  ) : (
                    (row.remark ?? "—")
                  )}
                </TableCell>
                <TableCell className="text-ink-muted">
                  {formatDate(row.createdAt)}
                </TableCell>
                <TableCell className="text-ink-muted">
                  {row.bookerName ?? "—"}
                </TableCell>
              </LinkRow>
            ))}
          </TableBody>
        </Table>
      </TableCard>
    </div>
  );
}

// The level mix before the class runs, so the trainer can pitch the pace.
// Seat-holders only; one person can count in more than one group.
function LevelMixLine({ rows }: { rows: RosterRow[] }) {
  const mix = levelMix(rows);
  if (mix.seats === 0) return null;
  return (
    <p className="text-ink text-sm">
      <span className="font-semibold">
        {mix.seats} {mix.seats === 1 ? "seat" : "seats"}:
      </span>{" "}
      {mix.firstTimers} first-timer{mix.firstTimers === 1 ? "" : "s"} ·{" "}
      {mix.mastery} attended Mastery · {mix.certification} attended
      Certification ·{" "}
      {mix.leadersClub === null
        ? "LC unknown (LMS unreachable)"
        : `${mix.leadersClub} LC`}
    </p>
  );
}
