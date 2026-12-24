// January and February 2027 classes that SalesProcess still sells (24 Dec 2026).
// The nightly enrolment import used to find a class by COURSE and DATE, which
// does not fit these: their products are missing from PRODUCT_COURSE or share a
// product name with another class (the 19 Jan Gemini class is sold under
// "[LIVE] Claude AI Mastery"), and a missing course match would make the job
// create a second class. Each line below is product + class date -> the exact
// CRM class code. Nothing here ever creates a class.
export type JanuaryRule = { product: string; start: string; classCode: string };

export const JANUARY_FROM = "2027-01-01";

export const JANUARY_RULES: JanuaryRule[] = [
  {
    product: "[LIVE] Claude AI Mastery",
    start: "2027-01-09",
    classCode: "claude-ai-mastery-2027-01-09-zh",
  },
  {
    product: "[LIVE] Claude AI Mastery",
    start: "2027-01-13",
    classCode: "claude-ai-mastery-2027-01-13-en",
  },
  {
    product: "[LIVE] Claude AI Mastery",
    start: "2027-01-19",
    classCode: "gemini-antigravity-mastery-2027-01-19-en",
  },
  {
    product: "AI Agents 线下实作课",
    start: "2027-01-16",
    classCode: "ai-agent-workshop-2027-01-16-zh-jb",
  },
  {
    product:
      ".02 LEAD - CN - AI Full-Stack Building Certification Landing Page",
    start: "2027-01-16",
    classCode: "ai-full-stack-building-certification-2027-01-16-zh",
  },
  {
    product:
      ".02 LEAD - CN - AI Full-Stack Building Certification Landing Page",
    start: "2027-02-17",
    classCode: "full-stack-2027-02-17-zh",
  },
  {
    product: ".05 LEAD - AI Agents Foundation Certification",
    start: "2027-01-20",
    classCode: "ai-agents-foundation-2027-01-20-zh",
  },
  {
    product: ".05 LEAD - AI Agents Foundation Certification",
    start: "2027-01-25",
    classCode: "ai-agents-foundation-2027-01-25-en",
  },
  {
    product: ".03 LEAD - Professional AI Engineering Certification",
    start: "2027-01-27",
    classCode: "professional-ai-engineering-certification-2027-01-27-en",
  },
  {
    product: ".03 LEAD - Professional AI Engineering Certification",
    start: "2027-02-22",
    classCode: "professional-ai-engineering-2027-02-22-zh",
  },
  {
    product: ".01 LEAD - AI Agentic Automation Certification Landing Page",
    start: "2027-02-25",
    classCode: "ai-agentic-automation-2027-02-25-en",
  },
];

export const JANUARY_PRODUCTS: ReadonlySet<string> = new Set(
  JANUARY_RULES.map((r) => r.product),
);

/** The rule for this product on this class date, or null (date missing or different). */
export function pickJanuary(
  product: string | null | undefined,
  start: string | null | undefined,
): JanuaryRule | null {
  if (!product || !start) return null;
  return (
    JANUARY_RULES.find((r) => r.product === product && r.start === start) ??
    null
  );
}

/** A pair ticket ("@2Pax", "2人"): the job seats only the buyer, so it reports the second person. */
export function isPairOrder(texts: (string | null | undefined)[]): boolean {
  return texts.some((t) => /@\s*2\s*pax|2\s*pax|2人/i.test(t ?? ""));
}
