import { describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import { createCoalescer } from "../lib/inbox/refresh-coalescer.ts";

describe("refresh coalescer", () => {
  it("a burst of signals reloads once", async () => {
    mock.timers.enable({ apis: ["setTimeout"] });
    let runs = 0;
    const c = createCoalescer(() => void runs++, 1000);
    for (let i = 0; i < 20; i++) c.signal();
    mock.timers.tick(999);
    assert.equal(runs, 0);
    mock.timers.tick(1);
    await Promise.resolve();
    assert.equal(runs, 1);
    mock.timers.reset();
  });

  it("a signal during a reload earns one more, not one per signal", async () => {
    mock.timers.enable({ apis: ["setTimeout"] });
    let runs = 0;
    let release: () => void = () => {};
    const c = createCoalescer(
      () =>
        new Promise<void>((r) => {
          runs++;
          release = r;
        }),
      1000,
    );
    c.signal();
    mock.timers.tick(1000);
    assert.equal(runs, 1);
    for (let i = 0; i < 5; i++) c.signal();
    release();
    await new Promise((r) => setImmediate(r));
    mock.timers.tick(1000);
    assert.equal(runs, 2);
    release();
    await new Promise((r) => setImmediate(r));
    mock.timers.tick(5000);
    assert.equal(runs, 2);
    mock.timers.reset();
  });

  it("cancel drops a pending reload", () => {
    mock.timers.enable({ apis: ["setTimeout"] });
    let runs = 0;
    const c = createCoalescer(() => void runs++, 1000);
    c.signal();
    c.cancel();
    mock.timers.tick(5000);
    assert.equal(runs, 0);
    mock.timers.reset();
  });
});
