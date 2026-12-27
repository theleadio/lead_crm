// The inbox's "new message" check: how often to ask, and when to reload the
// page's data. Pure, so the timing rules are tested without a browser.

export const POLL_MS = 15_000;
export const MAX_POLL_MS = 120_000;

// After a good answer, the normal gap. After an error, double the last gap up
// to two minutes, so a struggling server or database is left alone.
export function nextDelay(ok: boolean, previousMs: number): number {
  if (ok) return POLL_MS;
  return Math.min(Math.max(previousMs, POLL_MS) * 2, MAX_POLL_MS);
}

// Reload only when the stamp changed since the last one this page saw. The
// first stamp is the baseline: the page was just rendered with that data.
export function shouldRefresh(
  seen: string | null,
  latest: string | null,
): boolean {
  return seen !== null && latest !== null && seen !== latest;
}
