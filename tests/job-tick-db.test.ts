// The in-page job starter (lib/jobs/tick.ts): only one caller per gap wins the
// claim, nothing starts without the token, and a failed start is retried
// soon. Each DB test rolls back. Skipped when DATABASE_URL isn't set.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import {
  claimJob,
  dispatchWorkflow,
  runTick,
  sameOrigin,
  tickEnabled,
  type FetchLike,
} from "../lib/jobs/tick.ts";
import { closeDb, db, rollbackAfter } from "../lib/sql.ts";

after(closeDb);

const it = (name: string, fn: () => Promise<void>) =>
  test(name, { skip: !process.env.DATABASE_URL && "no DATABASE_URL" }, () =>
    rollbackAfter(fn),
  );

const age = (name: string, minutes: number) =>
  db()`UPDATE job_tick SET started_at = now() - make_interval(mins => ${minutes})
       WHERE name = ${name}`;

test("without the token nothing is enabled", () => {
  assert.equal(tickEnabled({}), false);
  assert.equal(tickEnabled({ JOB_TICK_GITHUB_TOKEN: "  " }), false);
  assert.equal(tickEnabled({ JOB_TICK_GITHUB_TOKEN: "x" }), true);
});

test("a post from another site is refused, the site's own is fine", () => {
  assert.equal(sameOrigin(null, "crm.thelead.io"), true);
  assert.equal(sameOrigin("https://crm.thelead.io", "crm.thelead.io"), true);
  assert.equal(sameOrigin("https://evil.example", "crm.thelead.io"), false);
  assert.equal(sameOrigin("not a url", "crm.thelead.io"), false);
});

test("dispatch posts to the workflow's own URL with ref main", async () => {
  const seen: { url: string; body: string; auth: string }[] = [];
  const f: FetchLike = async (url, init) => {
    seen.push({ url, body: init.body, auth: init.headers.Authorization });
    return { status: 204 };
  };
  assert.equal(await dispatchWorkflow("wati", "tok", "o/r", f), true);
  assert.equal(
    seen[0].url,
    "https://api.github.com/repos/o/r/actions/workflows/wati.yml/dispatches",
  );
  assert.equal(seen[0].body, '{"ref":"main"}');
  assert.equal(seen[0].auth, "Bearer tok");
  assert.equal(
    await dispatchWorkflow("wati", "tok", "o/r", async () => ({ status: 403 })),
    false,
  );
});

test("no token: nothing is fetched", async () => {
  let calls = 0;
  const r = await runTick({}, async () => {
    calls++;
    return { status: 204 };
  });
  assert.deepEqual(r, { enabled: false, started: [], failed: [] });
  assert.equal(calls, 0);
});

it("only one of two simultaneous callers wins a job", async () => {
  await age("wati", 10);
  const [a, b] = await Promise.all([claimJob("wati"), claimJob("wati")]);
  assert.equal([a, b].filter(Boolean).length, 1);
  assert.equal(await claimJob("wati"), false);
});

it("a job is overdue again after the gap", async () => {
  await age("sales-jobs", 10);
  assert.equal(await claimJob("sales-jobs"), true);
  await age("sales-jobs", 4);
  assert.equal(await claimJob("sales-jobs"), false);
  await age("sales-jobs", 6);
  assert.equal(await claimJob("sales-jobs"), true);
});

it("overdue jobs are started once; a second tick starts nothing", async () => {
  await age("wati", 10);
  await age("sales-jobs", 10);
  const urls: string[] = [];
  const f: FetchLike = async (url) => {
    urls.push(url);
    return { status: 204 };
  };
  const env = { JOB_TICK_GITHUB_TOKEN: "tok", JOB_TICK_REPO: "o/r" };
  const first = await runTick(env, f);
  assert.deepEqual(first.started.sort(), ["sales-jobs", "wati"]);
  assert.equal(urls.length, 2);
  const second = await runTick(env, f);
  assert.deepEqual(second.started, []);
  assert.equal(urls.length, 2);
});

it("a failed start is tried again in about a minute, not after a full gap", async () => {
  await age("wati", 10);
  await age("sales-jobs", 0);
  const env = { JOB_TICK_GITHUB_TOKEN: "tok" };
  const r = await runTick(env, async () => ({ status: 500 }));
  assert.deepEqual(r.failed, ["wati"]);
  assert.equal(await claimJob("wati"), false); // too soon
  const [row] = await db()`
    SELECT extract(epoch FROM now() - started_at) / 60 AS mins
    FROM job_tick WHERE name = 'wati'`;
  // 4 minutes old: it becomes claimable again after one more minute.
  assert.ok(Math.abs(Number(row.mins) - 4) < 0.1, String(row.mins));
});

it("a thrown fetch never escapes", async () => {
  await age("wati", 10);
  await age("sales-jobs", 0);
  const r = await runTick({ JOB_TICK_GITHUB_TOKEN: "tok" }, async () => {
    throw new Error("network down");
  });
  assert.deepEqual(r.failed, ["wati"]);
});
