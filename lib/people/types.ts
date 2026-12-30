// API shape for the People list (spec §7 GET /api/people, §9.1 columns).
// Mirrors spec §5 `person`; field names will be checked against Shawn's
// generated client once the schema lands.

import type { Pipeline } from "../deals/types.ts";

// Spec §11.2: a WhatsApp-only contact may reach us with no usable name, so
// every screen shows the phone in its place. One function, because the rule
// was written out at five call sites and they have to agree (§3).
export function displayName(
  fullName: string | null | undefined,
  phone: string | null | undefined,
): string {
  return fullName?.trim() || phone?.trim() || "Unnamed";
}

export type Language = "en" | "zh";
export type LifecycleStage = "lead" | "student";

export type PersonListItem = {
  id: string;
  fullName: string;
  preferredName: string | null;
  email: string | null;
  phone: string | null;
  phoneE164: string | null;
  preferredLanguage: Language;
  stage: LifecycleStage;
  owner: { id: string; fullName: string } | null;
  lastActivityAt: string | null;
  tags: string[];
  needsReview: boolean;
  needsReviewReason: string | null;
  createdAt: string;
};

export type PeopleSort =
  | "name"
  | "-name"
  | "created"
  | "-created"
  | "lastActivity"
  | "-lastActivity"
  | "language"
  | "-language"
  | "stage"
  | "-stage"
  | "owner"
  | "-owner"
  | "tags"
  | "-tags";

export type PeopleFilters = {
  q?: string;
  stage?: LifecycleStage;
  language?: Language;
  needsReview?: boolean;
  owner?: string; // app_user id, or "unassigned"
  tags?: string[]; // person has any of these
  hasOpenDeal?: boolean;
  createdFrom?: string; // YYYY-MM-DD, Asia/Kuala_Lumpur
  createdTo?: string;
  sort?: PeopleSort;
};

export type PeopleListQuery = PeopleFilters & { page: number; limit: number };

// Spec §7.1 shapes.
export type OwnerOption = { id: string; fullName: string };
export type TagOption = { id: string; name: string };

// Spec §9.2 Person detail (GET /api/people/:id). Each related section is
// null when the viewer's role can't read that resource (§6) — the UI hides
// the panel. Timeline and consent have their own routes (§7.1, §7).
export type PersonDetail = {
  person: {
    id: string;
    fullName: string;
    preferredName: string | null;
    email: string | null;
    phone: string | null;
    whatsapp: string | null;
    preferredLanguage: Language;
    jobTitle: string | null;
    icNumber: string | null;
    notes: string | null;
    stage: LifecycleStage;
    owner: { id: string; fullName: string } | null;
    companyId: string | null;
    companyName: string | null;
    // What the person typed on the latest public form (§9.2 "From form").
    companyNameGiven: string | null;
    needsReview: boolean;
    needsReviewReason: string | null;
    // Whether the flag proposes a pair (§12.2 rule 3) rather than naming a
    // defect in this record. False when not flagged. §9.2 offers "Not a
    // duplicate" only for a pair; the reason code itself stays on the server.
    needsReviewIsPair: boolean;
    // The record §12.2 matched them against, from the open §7.1
    // `review_duplicate` task. Null when no pair was recorded or the other
    // record is gone — the §9.2 banner then shows the reason alone.
    duplicateOf: { id: string; fullName: string } | null;
    lastActivityAt: string | null;
    createdAt: string;
    // Integer row version (migration 005); send back as If-Match (§7 v1.7).
    version: number;
  };
  attribution: {
    firstTouch: Touchpoint | null;
    latestTouch: Touchpoint | null;
  };
  deals: DealSummary[] | null;
  enrolments: EnrolmentSummary[] | null;
  payments: PaymentSummary[] | null;
  enquiries: EnquirySummary[] | null;
};

export type Touchpoint = {
  id: string;
  occurredAt: string;
  channel: string;
  utmSource: string | null;
  utmCampaign: string | null;
  // A GHL workshop registration (ghl:forms): "<workshop> · <date>", else null.
  registeredFor: string | null;
};

export type DealSummary = {
  id: string;
  pipeline: Pipeline;
  stage: string;
  courseName: string;
  amountMyr: string | null;
  owner: string | null;
};

export type EnrolmentSummary = {
  id: string;
  classCode: string;
  // classLabel() and the date range, ready to show.
  className: string;
  classDates: string;
  status: string;
  pricePaidMyr: string | null;
  fundingType: string | null;
  sheetPayment: string | null;
  groupPayer: string | null;
  startDate: string;
  freeClass: boolean;
  otherCopy: boolean;
};

export type PaymentSummary = {
  id: string;
  method: string;
  amountMyr: string;
  paidAt: string | null;
  status: string;
};

export type EnquirySummary = {
  id: string;
  channel: string;
  category: string;
  status: string;
  handledBy: "ai" | "user";
};

export type ConsentState = {
  purpose: "marketing_email" | "marketing_whatsapp";
  isGranted: boolean;
  recordedAt: string;
};

export type TimelineItem = {
  at: string;
  kind:
    | "touchpoint"
    | "stage_change"
    | "task"
    | "message"
    | "payment"
    | "enrolment_change";
  text: string;
};

export type PageInfo = { total: number; page: number; limit: number };

export type ListResponse<T> = { data: T[]; page: PageInfo };
