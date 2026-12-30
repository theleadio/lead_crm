// API shapes for spec §9.4 Companies (GET /api/companies, GET /api/companies/:id).

import type { Pipeline } from "../deals/types.ts";

export type CompanyListItem = {
  id: string;
  legalName: string;
  industry: string | null;
  sizeBand: string | null;
  hrdcDeal: boolean;
  peopleCount: number;
  openDeals: number;
  // When the company was added; the list opens newest first.
  createdAt: string;
};

export type CompanyListQuery = {
  q?: string;
  hrdcDeal?: boolean;
  hasOpenDeal?: boolean;
  similarTo?: string;
  registrationNo?: string;
  excludeId?: string;
  sort?:
    | "name"
    | "-name"
    | "created"
    | "-created"
    | "hrdc"
    | "-hrdc"
    | "people"
    | "-people"
    | "openDeals"
    | "-openDeals";
  page: number;
  limit: number;
};

// Each related section is null when the viewer's role can't read that
// resource (§6) — the UI hides the panel.
export type CompanyDetail = {
  company: {
    id: string;
    legalName: string;
    registrationNo: string | null;
    industry: string | null;
    sizeBand: string | null;
    hrdcDeal: boolean;
    billingAddress: string | null;
    billingEmail: string | null;
    owner: { id: string; fullName: string } | null;
    // Integer row version (migration 005); send back as If-Match (§7 v1.7).
    version: number;
  };
  members: {
    membershipId: string;
    startDate: string | null;
    personId: string;
    fullName: string;
    jobTitle: string | null;
    isHrContact: boolean;
    isBillingContact: boolean;
  }[];
  pastMembers: {
    membershipId: string;
    personId: string;
    fullName: string;
    jobTitle: string | null;
    startDate: string | null;
    endDate: string;
  }[];
  deals:
    | {
        id: string;
        pipeline: Pipeline;
        stage: string;
        courseName: string | null;
        amountMyr: string | null;
        owner: string | null;
      }[]
    | null;
  enrolments:
    | {
        id: string;
        personName: string;
        className: string;
        status: string;
        pricePaidMyr: string | null;
        fundingType: string | null;
        sheetPayment: string | null;
        groupPayer: string | null;
        startDate: string;
        freeClass: boolean;
        otherCopy: boolean;
      }[]
    | null;
  // Net of refunds; null for roles that can't read payments (§6).
  totalRevenueMyr: string | null;
};
