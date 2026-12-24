import { writeAudit } from "../audit.ts";
import type { Viewer } from "../auth/permissions.ts";
import { classFullName } from "../classes/types.ts";
import { isUuid } from "../people/service.ts";
import { displayName } from "../people/types.ts";
import { db } from "../sql.ts";
import { enquiryAccessSql } from "./access.ts";
import { enquiryRow } from "./list.ts";
import type { EnquiryRow } from "./types.ts";

// GET /enquiries/:id — one enquiry with its history, notes and the messages
// of its conversation (migration 019). Access is the queue's
// (lib/enquiries/access.ts): an enquiry the viewer may not see is null, as if
// missing, and the refusal is audited.

export type EnquiryDetail = {
  row: EnquiryRow;
  summary: string | null;
  resolution: string | null;
  person: {
    id: string;
    name: string;
    email: string | null;
    phone: string | null;
  };
  conversationId: string | null;
  previous: { id: string; number: string } | null;
  followUps: { id: string; number: string }[];
  // Migration 035: the class a student support ticket is about and, when the
  // student's email or phone matched one, their enrolment in it. Null on
  // enquiries that name no class.
  studentRecord: {
    classId: string;
    classLabel: string;
    enrolment: {
      id: string;
      status: string;
      completedAt: string | null;
      certificateNo: string | null;
      progressPct: number | null;
    } | null;
  } | null;
  events: {
    id: string;
    at: string;
    kind: string;
    userName: string | null;
    // For an `assigned` event: who it was handed from and to, by name.
    fromName: string | null;
    toName: string | null;
    before: Record<string, unknown> | null;
    after: Record<string, unknown> | null;
    note: string | null;
  }[];
  messages: {
    id: string;
    direction: "in" | "out";
    body: string | null;
    sentAt: string;
    senderName: string | null;
    attachments: number;
  }[];
};

export async function enquiryDetail(
  viewer: Viewer,
  id: string,
): Promise<EnquiryDetail | null> {
  if (!isUuid(id)) return null;
  const sql = db();
  const [e] = await sql`
    SELECT e.id, e.summary, e.resolution, e.conversation_id,
           e.previous_enquiry_id, prev.number AS previous_number,
           e.class_id, e.enrolment_id,
           p.id AS person_id, p.full_name, p.email, p.phone_e164, p.phone
    FROM enquiry e
    JOIN person p ON p.id = e.person_id
    LEFT JOIN enquiry prev ON prev.id = e.previous_enquiry_id
    WHERE e.id = ${id} AND ${enquiryAccessSql(sql, viewer, "read")}`;
  if (!e) {
    const [exists] = await sql`SELECT 1 FROM enquiry WHERE id = ${id}`;
    if (exists)
      await writeAudit({
        userId: viewer.id,
        action: "permission_denied",
        entity: "enquiry",
        entityId: id,
        before: null,
        after: null,
      });
    return null;
  }
  const [rec] = e.class_id
    ? await sql`
        SELECT cl.code, cl.start_date::text AS start_date, co.name_en,
               cl.end_date::text AS end_date, cl.language::text AS language,
               en.id AS enrolment_id, en.status, en.completed_at,
               en.certificate_no, en.progress_pct
        FROM class cl
        JOIN course co ON co.id = cl.course_id
        LEFT JOIN enrolment en ON en.id = ${e.enrolment_id}
        WHERE cl.id = ${e.class_id}`
    : [];
  const [row, events, messages, followUps] = await Promise.all([
    enquiryRow(id),
    sql`
      SELECT ev.id, ev.created_at, ev.kind, ev.before, ev.after, ev.note,
             u.full_name AS user_name,
             fu.full_name AS from_name, tu.full_name AS to_name
      FROM enquiry_event ev LEFT JOIN app_user u ON u.id = ev.user_id
      LEFT JOIN app_user fu ON ev.kind = 'assigned'
                           AND fu.id::text = ev.before ->> 'assignedUserId'
      LEFT JOIN app_user tu ON ev.kind = 'assigned'
                           AND tu.id::text = ev.after ->> 'assignedUserId'
      WHERE ev.enquiry_id = ${id}
      ORDER BY ev.created_at, ev.id`,
    e.conversation_id
      ? sql`
          SELECT m.id, m.direction, m.body, m.sent_at,
                 cardinality(m.attachment_paths) AS attachments,
                 u.full_name AS sender_name
          FROM conversation_message m
          LEFT JOIN app_user u ON u.id = m.sent_by_user_id
          WHERE m.conversation_id = ${e.conversation_id}
          ORDER BY m.sent_at, m.created_at`
      : [],
    sql`
      SELECT id, number FROM enquiry WHERE previous_enquiry_id = ${id}
      ORDER BY created_at`,
  ]);
  const iso = (d: unknown) => new Date(d as string).toISOString();
  return {
    row: row!,
    summary: (e.summary as string | null) ?? null,
    resolution: (e.resolution as string | null) ?? null,
    person: {
      id: e.person_id as string,
      name: displayName(e.full_name as string, e.phone as string | null),
      email: (e.email as string | null) ?? null,
      phone: ((e.phone_e164 ?? e.phone) as string | null) ?? null,
    },
    conversationId: (e.conversation_id as string | null) ?? null,
    previous: e.previous_enquiry_id
      ? {
          id: e.previous_enquiry_id as string,
          number: e.previous_number as string,
        }
      : null,
    studentRecord: rec
      ? {
          classId: e.class_id as string,
          classLabel: classFullName({
            code: rec.code,
            courseName: rec.name_en,
            language: rec.language,
            startDate: rec.start_date,
            endDate: rec.end_date,
          }),
          enrolment: rec.enrolment_id
            ? {
                id: rec.enrolment_id as string,
                status: rec.status as string,
                completedAt: rec.completed_at ? iso(rec.completed_at) : null,
                certificateNo: (rec.certificate_no as string | null) ?? null,
                progressPct:
                  rec.progress_pct === null || rec.progress_pct === undefined
                    ? null
                    : Number(rec.progress_pct),
              }
            : null,
        }
      : null,
    followUps: followUps.map((f) => ({
      id: f.id as string,
      number: f.number as string,
    })),
    events: events.map((ev) => ({
      id: ev.id as string,
      at: iso(ev.created_at),
      kind: ev.kind as string,
      userName: (ev.user_name as string | null) ?? null,
      fromName: (ev.from_name as string | null) ?? null,
      toName: (ev.to_name as string | null) ?? null,
      before: (ev.before as Record<string, unknown> | null) ?? null,
      after: (ev.after as Record<string, unknown> | null) ?? null,
      note: (ev.note as string | null) ?? null,
    })),
    messages: messages.map((m) => ({
      id: m.id as string,
      direction: m.direction as "in" | "out",
      body: (m.body as string | null) ?? null,
      sentAt: iso(m.sent_at),
      senderName: (m.sender_name as string | null) ?? null,
      attachments: Number(m.attachments ?? 0),
    })),
  };
}
