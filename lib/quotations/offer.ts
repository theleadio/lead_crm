// What the browser may import: lib/quotations/clash.ts is server only.
export type Offer = {
  dealId: string;
  side: "HRDC" | "non-HRDC";
  company: string;
  classId: string | null;
  courseId: string | null;
  number: string | null;
  registrationNo: string | null;
};

export const offerText = (o: Offer) => {
  if (o.number) return `${o.side} quotation ${o.number}`;
  return o.side === "HRDC"
    ? "HRDC deal, no quotation yet"
    : "non-HRDC quotation, not sent yet";
};
