import assert from "node:assert/strict";
import { test } from "node:test";
import { idleTimeout, isServerless, poolSize } from "../lib/sql.ts";

test("a serverless function on the session pooler keeps one connection", () => {
  assert.equal(poolSize("postgres://u@h.example:5432/db", true), 1);
});

test("a serverless function on the transaction pooler may overlap queries", () => {
  assert.equal(poolSize("postgres://u@h.example:6543/db", true), 4);
});

test("a long-running server keeps its pool of five", () => {
  assert.equal(poolSize("postgres://u@h.example:5432/db", false), 5);
});

test("DB_POOL_MAX lowers a job's pool, and bad values are ignored", () => {
  const url = "postgres://u@h.example:5432/db";
  const before = process.env.DB_POOL_MAX;
  try {
    process.env.DB_POOL_MAX = "1";
    assert.equal(poolSize(url, false), 1);
    for (const bad of ["0", "-2", "2.5", "abc", ""]) {
      process.env.DB_POOL_MAX = bad;
      assert.equal(poolSize(url, false), 5, bad);
    }
    process.env.DB_POOL_MAX = "1";
    assert.equal(poolSize(url, true), 1);
  } finally {
    if (before === undefined) delete process.env.DB_POOL_MAX;
    else process.env.DB_POOL_MAX = before;
  }
});

test("isServerless: Lambda, or Next in production; jobs and next dev are not", () => {
  assert.equal(isServerless({ AWS_LAMBDA_FUNCTION_NAME: "x" } as never), true);
  assert.equal(
    isServerless({ NEXT_RUNTIME: "nodejs", NODE_ENV: "production" } as never),
    true,
  );
  assert.equal(
    isServerless({ NEXT_RUNTIME: "nodejs", NODE_ENV: "development" } as never),
    false,
  );
  assert.equal(isServerless({ NODE_ENV: "production" } as never), false);
});

test("idleTimeout: a serverless instance closes idle connections almost at once", () => {
  assert.equal(idleTimeout(true), 0.2);
  assert.equal(idleTimeout(false), 20);
});
