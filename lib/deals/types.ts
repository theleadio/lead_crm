// API shapes for spec §9.5 Deals board (GET /api/deals, POST
// /api/deals/:id/stage). Stage lists mirror the deal CHECK constraint in
// migration 001 (spec §5, §12.5).

import type { PageInfo } from "../people/types.ts";

export const PIPELINES = ["individual", "corporate"] as const;
export type Pipeline = (typeof PIPELINES)[number];

// In board column order.
export const STAGES = {
  individual: ["new", "engaged", "qualified", "checkout_sent", "won", "lost"],
  corporate: ["new", "quotation_sent", "approved", "claim", "won", "lost"],
} as const;
export type Stage = (typeof STAGES)[Pipeline][number];
export const ALL_STAGES = [
  ...new Set<Stage>([...STAGES.individual, ...STAGES.corporate]),
];

// The corporate pipeline is the HRDC board (migration 042). Its closed stage is
// stored as `won`, so open-deal counts work the same on both boards, but staff
// only ever see "Money in".
export function pipelineLabel(
  pipeline: Pipeline,
): "Individual and company" | "HRDC" {
  // Company-paid deals sit with the individual ones (Shawn, 30 Dec 2026).
  return pipeline === "corporate" ? "HRDC" : "Individual and company";
}

const STAGE_LABELS: Record<Pipeline, Record<string, string>> = {
  individual: {
    new: "New",
    engaged: "Engaged",
    qualified: "Qualified",
    checkout_sent: "Checkout sent",
    won: "Won",
    lost: "Lost",
  },
  corporate: {
    new: "New",
    quotation_sent: "Quotation sent",
    approved: "Grant approved",
    claim: "Claim",
    won: "Money in",
    lost: "Lost",
  },
};

// A stage outside the pipeline comes back as stored, so an error about it
// doesn't borrow a name the board uses for another stage.
export function stageLabel(pipeline: Pipeline, stage: string): string {
  return STAGE_LABELS[pipeline]?.[stage] ?? stage;
}

export const FUNDING_TYPES = ["self", "company", "hrdc", "other"] as const;
export type FundingType = (typeof FUNDING_TYPES)[number];

// The ad a lead came from (lib/deals/ad-info.ts). Anything Meta did not tell
// us is null.
export type DealAd = {
  source: string;
  campaign: string | null;
  adSet: string | null;
  ad: string | null;
  adId: string | null;
  form: string | null;
  link: string | null;
};

export type DealCard = {
  id: string;
  pipeline: Pipeline;
  stage: Stage;
  person: { id: string; fullName: string };
  course: { id: string; name: string } | null;
  // numeric(12,2) as text; never added in JS (spec §4, §12.7).
  amountMyr: string | null;
  owner: { id: string; fullName: string } | null;
  stageChangedAt: string;
  fundingType: FundingType | null;
  // Which of companyId, headcount, fundingType are empty (§12.5), in the
  // order the stage route's corporate_fields_missing uses. Empty for
  // individual deals and for any corporate deal outside INCOMPLETE_STAGES.
  missingFields: string[];
  version: number;
  ad: DealAd | null;
};

export type StageTotal = { stage: Stage; count: number; totalMyr: string };

export type DealListQuery = {
  pipeline: Pipeline;
  stage?: Stage;
  owner?: string;
  course?: string;
  funding?: FundingType;
  createdFrom?: string;
  createdTo?: string;
  mine?: boolean;
  incomplete?: boolean;
  page: number;
  limit: number;
};

export type DealListResponse = {
  data: DealCard[];
  page: PageInfo;
  stageTotals: StageTotal[];
};

export type LostReasonOption = { id: string; code: string; labelEn: string };

// Spec §9.6 Deal detail (GET /api/deals/:id, §7.1: deal + stageHistory +
// tasks + linked enquiry). Money stays a string end to end (§12.7).

export type Ref = { id: string; name: string };

export type StageHistoryEntry = {
  id: string;
  fromStage: Stage | null;
  toStage: Stage;
  changedAt: string;
  changedBy: string | null;
};

export type DealTask = {
  id: string;
  type: string;
  title: string;
  dueAt: string | null;
  assignedTo: string | null;
  doneAt: string | null;
};

export type DealEnrolment = {
  id: string;
  className: string | null;
  status: string;
  pricePaidMyr: string | null;
  fundingType: string | null;
  sheetPayment: string | null;
  // Display only: the buyer whose payment covers this RM0 seat.
  groupPayer: string | null;
  startDate: string | null;
  freeClass: boolean;
  otherCopy: boolean;
  personId: string;
  personName: string;
  personVersion: number;
  // From the person page (041). Masked with their contact details.
  icNumber: string | null;
};

// One tick on an HRDC deal: when, and who by name.
export type HrdcTickState = { at: string; by: string | null };

export type LinkedEnquiry = {
  id: string;
  channel: string;
  category: string | null;
  status: string;
  firstMessageAt: string | null;
};

export type HrdcRequest = {
  companyName: string;
  companyAddress: string;
  people: {
    key: string;
    fullName: string;
    icNumber: string;
    designation: string;
    email: string;
    phone: string;
  }[];
};

export type DealDetail = {
  id: string;
  pipeline: Pipeline;
  stage: Stage;
  person: Ref;
  company: Ref | null;
  course: Ref | null;
  // Class is read-only here until the 9.8 picker exists.
  class: Ref | null;
  owner: Ref | null;
  headcount: number | null;
  amountMyr: string | null;
  fundingType: FundingType | null;
  hrdcGrantRef: string | null;
  // Plain YYYY-MM-DD (§4).
  hrdcApprovalDate: string | null;
  hrdcDeadlineDate: string | null;
  // The person's own row, edited from an HRDC deal; `version` is theirs.
  contact: { email: string | null; phone: string | null; version: number };
  hrdc: {
    jd14: HrdcTickState | null;
    claimed: HrdcTickState | null;
    hasQuotation: boolean;
    // The quotation in Bukku, once made or picked there.
    quote: { id: number; number: string; link: string | null } | null;
    hasBrochure: boolean;
    // On the deal's course.
    hasUserGuide: boolean;
    // The class it belongs to: the deal's, or its participants'.
    brochureClass: { id: string; startDate: string; endDate: string } | null;
    emailSentAt: string | null;
    // From the website's form, not checked yet. Finance and super admin only.
    request: HrdcRequest | null;
  };
  lostReason: LostReasonOption | null;
  wonAt: string | null;
  lostAt: string | null;
  stageChangedAt: string;
  checkoutUrl: string | null;
  checkoutSentAt: string | null;
  createdAt: string;
  // Integer row version (migration 005); send back as If-Match (§7 v1.7).
  version: number;
  stageHistory: StageHistoryEntry[];
  tasks: DealTask[];
  enquiry: LinkedEnquiry | null;
  ad: DealAd | null;
  enrolments: DealEnrolment[];
};

// The fields 9.6 may write (proposal Q1). Absent means untouched;
// null means clear.
export type DealUpdate = {
  companyId?: string | null;
  courseId?: string | null;
  classId?: string | null;
  headcount?: number | null;
  amountMyr?: string | null;
  fundingType?: FundingType | null;
  hrdcGrantRef?: string | null;
  hrdcApprovalDate?: string | null;
  hrdcDeadlineDate?: string | null;
  ownerId?: string | null;
  lostReasonId?: string | null;
};
