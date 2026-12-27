// Turns a burst of "something changed" signals into one reload per page. The
// first signal starts a short wait; every signal inside it is covered by the
// reload that follows, and one that arrives while the reload runs earns exactly
// one more. Pure, so the rule is tested without a browser.
export function createCoalescer(
  run: () => Promise<void> | void,
  waitMs = 1000,
): { signal(): void; cancel(): void } {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let running = false;
  let again = false;
  const go = async () => {
    timer = null;
    running = true;
    try {
      await run();
    } finally {
      running = false;
      if (again) {
        again = false;
        timer = setTimeout(go, waitMs);
      }
    }
  };
  return {
    signal() {
      if (running) again = true;
      else if (!timer) timer = setTimeout(go, waitMs);
    },
    cancel() {
      if (timer) clearTimeout(timer);
      timer = null;
      again = false;
    },
  };
}
