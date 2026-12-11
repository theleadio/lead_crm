// Spec §12.1 seat rules. This used to be a copy for lead_sales; both apps are
// one now, so it re-exports the CRM's own (lib/enrolments/service.ts, shared
// with the manual payment and the payment match) instead of keeping a second
// copy in step. The database (migration 006) stays the authority on seats.
export { SEAT_STATUSES } from "../../classes/seats.ts";
export {
  BLOCKED_STATUSES,
  SEAT_GUARD_EXEMPT,
  holdsSeat,
  isNoSeats,
  seatsTaken,
} from "../../enrolments/service.ts";
