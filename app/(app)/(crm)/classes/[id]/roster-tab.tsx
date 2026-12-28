"use client";

import Link from "next/link";
import { useState } from "react";
import { formatMoneyMyr } from "@/lib/format/money";
import { LinkRow } from "@/components/link-row";
import { EmptyRow, SortableHead, TableCard } from "@/components/list-kit";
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
import {
  enumLabel,
  levelMix,
  isGoneSeat,
  sortRoster,
  type RosterRow,
  type RosterSortColumn,
} from "@/lib/classes/types";
import { formatDate } from "@/lib/format/date";
import { PAYMENT_STATUS_LABEL } from "@/lib/enrolments/payment-status-label";
import { SOLD_STATUSES } from "@/lib/classes/seats";
import { AddEnrolment } from "./add-enrolment";
import { AddSeveral } from "./add-several";
import { RemarkCell } from "./remark-cell";

// §9.10 Roster: who is in the class. Each row leads to the enrolment's own
// screen (§9.11), where its status, payments and transfer live; Add is here
// because a class is where staff enrol someone, and changing a status or
// transferring is not — those need the §12.4 moves and the target class's
// seats, which the enrolment screen shows. Phone and email appear only on the
// pending-payment view (?pending=1), as Email / WhatsApp links for staff to
// follow up by hand; nothing is sent from here (22 Dec 2026).

export function RosterTab({
  classId,
  classPriceMyr,
  classLanguage,
  seatsLeft,
  rows,
  canExport,
  canWriteEnrolment,
  canAddPerson,
  pendingOnly,
}: {
  classId: string;
  classPriceMyr: string | null;
  classLanguage: "en" | "zh";
  seatsLeft: number | null;
  rows: RosterRow[];
  // §6 export row: super_admin full, operations "class lists".
  canExport: boolean;
  // §6 enrolment row: super_admin and operations add; the route checks again.
  canWriteEnrolment: boolean;
  // The People screen's rule: the Add search may then add a new person.
  canAddPerson: boolean;
  // ?pending=1: only the people holding a seat without having paid.
  pendingOnly: boolean;
}) {
  // Unset until a header is clicked: seat-holders first, then by name.
  const [sort, setSort] = useState<string>();
  // For the attendance sheet of an HRDC class: company, name and IC.
  const [hrdcOnly, setHrdcOnly] = useState(false);
  const [showGone, setShowGone] = useState(false);
  const all = rows;
  // Cancelled, refunded and moved seats stay out of the list until opened.
  const gone = rows.filter(isGoneSeat).length;
  if (!showGone && !pendingOnly) rows = rows.filter((r) => !isGoneSeat(r));
  if (pendingOnly) rows = rows.filter(isPending);
  const hrdc = rows.filter(isHrdc);
  if (hrdcOnly) rows = hrdc;
  // Mostly blank otherwise: only for HRDC, or a company that paid by itself.
  const showCompany =
    hrdcOnly ||
    rows.some(
      (r) =>
        r.payerType === "company" && r.fundingType !== "hrdc" && r.companyName,
    );
  rows = sortRoster(rows, sort);
  const head = (label: string, column: RosterSortColumn) => (
    <SortableHead label={label} column={column} sort={sort} onSort={setSort} />
  );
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
            {pendingOnly ? (
              <>
                {rows.length} not paid yet
                {rows.filter((r) => r.fundingType === "hrdc").length > 0 &&
                  ` (${rows.filter((r) => r.fundingType === "hrdc").length} HRDC)`}
                .{" "}
                <Link
                  href={`/classes/${classId}?tab=roster`}
                  className="text-blue-ink font-semibold"
                >
                  Show all {all.length}
                </Link>
              </>
            ) : (
              <>
                {rows.length} {rows.length === 1 ? "enrolment" : "enrolments"}
                {hrdcOnly
                  ? " by HRDC, without the cancelled ones."
                  : showGone
                    ? ", cancelled and moved ones shown."
                    : ", live seats."}
              </>
            )}
          </p>
          {!pendingOnly && <LevelMixLine rows={rows} />}
        </div>
        <span className="flex flex-wrap gap-2">
          {(hrdc.length > 0 || hrdcOnly) && (
            <Button
              type="button"
              variant={hrdcOnly ? "default" : "outline"}
              aria-pressed={hrdcOnly}
              onClick={() => setHrdcOnly(!hrdcOnly)}
            >
              HRDC only ({hrdc.length})
            </Button>
          )}
          {canWriteEnrolment && (
            <>
              <AddSeveral
                classId={classId}
                classPriceMyr={classPriceMyr}
                classLanguage={classLanguage}
                seatsLeft={seatsLeft}
              />
              <AddEnrolment classId={classId} canAddPerson={canAddPerson} />
            </>
          )}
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
              {head("Name", "name")}
              {showCompany && head("Company", "company")}
              {!pendingOnly && head("IC number", "icNumber")}
              {head("Status", "status")}
              {!pendingOnly && head("Seat", "seat")}
              {!pendingOnly && head("Level", "level")}
              {head("Price", "price")}
              {head("Payment", "payment")}
              {!pendingOnly && head("Enrolled", "enrolled")}
              {head("Remark", "remark")}
              {pendingOnly && <TableHead>Follow up</TableHead>}
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.length === 0 && (
              <EmptyRow columns={(pendingOnly ? 6 : 9) + (showCompany ? 1 : 0)}>
                {pendingOnly
                  ? "Nobody is waiting to pay."
                  : "Nobody is enrolled in this class yet."}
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
                  {pendingOnly && row.fundingType === "hrdc" && (
                    <Badge variant="secondary" className="ml-2">
                      HRDC
                    </Badge>
                  )}
                </TableCell>
                {showCompany && (
                  <TableCell className="text-ink-muted">
                    {row.companyName ?? "—"}
                  </TableCell>
                )}
                {!pendingOnly && (
                  <TableCell className="text-ink-muted">
                    {row.icNumber ?? "—"}
                  </TableCell>
                )}
                <TableCell>{enumLabel(row.status)}</TableCell>
                {!pendingOnly && (
                  <TableCell>
                    {/* §12.1: whether this row is holding a seat, decided by
                        the same predicate as the header's counts. */}
                    <Badge variant={row.holdsSeat ? "success" : "secondary"}>
                      {row.holdsSeat ? "Holding" : "No seat"}
                    </Badge>
                  </TableCell>
                )}
                {!pendingOnly && (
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
                )}
                <TableCell className="text-ink-muted">
                  {row.pricePaidMyr ? formatMoneyMyr(row.pricePaidMyr) : "—"}
                </TableCell>
                <TableCell className="text-ink-muted">
                  {row.paymentStatus
                    ? PAYMENT_STATUS_LABEL[row.paymentStatus]
                    : "—"}
                </TableCell>
                {!pendingOnly && (
                  <TableCell className="text-ink-muted">
                    {formatDate(row.createdAt)}
                  </TableCell>
                )}
                <TableCell>
                  <RemarkCell
                    id={row.id}
                    version={row.version}
                    remark={row.remark}
                    canEdit={canWriteEnrolment}
                  />
                </TableCell>
                {pendingOnly && (
                  <TableCell>
                    <FollowUp email={row.email} phone={row.phone} />
                  </TableCell>
                )}
              </LinkRow>
            ))}
          </TableBody>
        </Table>
      </TableCard>
      {!hrdcOnly && !pendingOnly && gone > 0 && (
        <button
          type="button"
          onClick={() => setShowGone(!showGone)}
          className="text-blue-ink text-sm font-semibold"
        >
          {showGone ? "Hide" : "Show"} {gone} cancelled or moved
        </button>
      )}
    </div>
  );
}

// Pending payment = holds a seat and has not paid (the seat bar's striped
// part, HRDC-reserved included).
function isPending(r: RosterRow) {
  return r.holdsSeat && !SOLD_STATUSES.includes(r.status);
}

function isHrdc(r: RosterRow) {
  return (
    r.fundingType === "hrdc" &&
    !["cancelled", "refunded", "transferred"].includes(r.status)
  );
}

// Email and WhatsApp for a person staff want to chase. Plain links: staff send
// the message themselves.
function FollowUp({
  email,
  phone,
}: {
  email: string | null;
  phone: string | null;
}) {
  const digits = phone ? phone.replace(/\D/g, "") : "";
  if (!email && !digits) return <span className="text-ink-muted">—</span>;
  return (
    <span className="flex gap-3 text-sm font-semibold">
      {email && (
        <a className="text-blue-ink" href={`mailto:${email}`}>
          Email
        </a>
      )}
      {digits && (
        <a
          className="text-blue-ink"
          href={`https://wa.me/${digits}`}
          target="_blank"
          rel="noreferrer"
        >
          WhatsApp
        </a>
      )}
    </span>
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
