// The HRDC checklist's order. Participants come before the quotation and the
// email: companies using the website form give them at the start (Zixuan,
// 24 Dec 2026).
const PARTICIPANTS = 1;
const FILES = 2;
const EMAIL = 3;

// Which step to do next, or -1.
export function nextHrdcStep(
  done: boolean[],
  s: {
    closed: boolean;
    // The website form is still to be checked. It can hold the company too.
    formWaiting: boolean;
    emailed: boolean;
    // The quotation is out, here or outside the CRM.
    applied: boolean;
  },
): number {
  if (s.closed) return -1;
  if (s.formWaiting) return PARTICIPANTS;
  return done.findIndex(
    (d, i) =>
      !d &&
      // Not given yet: the email asks the company for them.
      !(i === PARTICIPANTS && !s.emailed) &&
      !((i === FILES || i === EMAIL) && s.applied),
  );
}
