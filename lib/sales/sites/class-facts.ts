// The class facts an order form reads, as sent by BOTH class routes: the CRM's
// own /api/site/class/<code> and /api/website/class/<code>, which thelead.io
// uses. One builder, so a new field cannot reach one and miss the other.
import type { CrmScheduleClass } from "./crm-api.ts";
import { paxRule } from "./pax-rules.ts";

export const classFacts = (c: CrmScheduleClass, seatsLeft: number | null) => ({
  code: c.code,
  name: c.courseName,
  startDate: c.startDate,
  endDate: c.endDate,
  priceMyr: c.priceMyr,
  seatsLeft,
  status: c.seatsLabel,
  // Pax limit and group discount on a many-people checkout, or null.
  paxRule: paxRule({ track: c.track, nameEn: c.courseNameEn }),
  // For the line under the date picker.
  language: c.language,
  venue: c.mode === "online" ? "Online" : (c.venueName ?? c.city),
});
