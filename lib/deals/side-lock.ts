// What ties a deal to its side, HRDC or company-paid. Once any of it exists,
// neither the Funding type field nor the move button changes sides (30 Dec 2026).
import { db } from "../sql.ts";
import { hasLivePayment } from "./stage-service.ts";

export async function sideLock(dealId: string): Promise<string | null> {
  const [d] = await db()`
    SELECT
      (d.hrdc_quote_id IS NOT NULL OR d.hrdc_quote_number IS NOT NULL
        OR d.hrdc_quote_link IS NOT NULL
        OR d.hrdc_document_key IS NOT NULL) AS hrdc,
      EXISTS (SELECT 1 FROM company_quotation q
        WHERE q.deal_id = d.id AND q.status <> 'void'
          AND (q.sent_number IS NOT NULL OR q.bukku_quote_number IS NOT NULL)) AS bukku,
      EXISTS (SELECT 1 FROM enrolment e
        WHERE e.deal_id = d.id
          AND e.status NOT IN ('transferred', 'cancelled', 'refunded')) AS seat
    FROM deal d WHERE d.id = ${dealId}`;
  if (!d) return null;
  if (d.hrdc) return "It already has an HRDC quotation.";
  if (d.bukku) return "It already has a quotation in Bukku.";
  if (await hasLivePayment(dealId)) return "It already has a payment.";
  if (d.seat) return "People already hold seats on it.";
  return null;
}
