// The LMS-team starter (docs/superpowers/specs/lms-endpoint-starter) works as documented.
import { createHmac } from "node:crypto";
import test from "node:test";
import assert from "node:assert/strict";
import {
  exampleCohort,
  handleProvisionClass,
  type ProvisionBody,
  type Store,
} from "../../docs/superpowers/specs/lms-endpoint-starter/provision-class.ts";

const secret = "s".repeat(40);
const body: ProvisionBody = {
  clientRef: "00000000-0000-4000-8000-000000000001",
  name: "AI Agents Foundation Jan 2027",
  crmCode: "AAF-2027-01",
  course: { id: "c1", code: "aaf", name: "AAF" },
  startDate: "2027-01-10",
  endDate: "2027-01-11",
  language: "en",
  mode: "online",
};
const memory = () => {
  const rows = new Map<string, { id: string; slug: string; code: string; requestHash: string }>();
  const store: Store = {
    findByClientRef: async (r) => rows.get(r) ?? null,
    courseExists: async (c) => c.id === "c1",
    create: async (b, requestHashed) => {
      const c = exampleCohort(b.name, rows.size + 1);
      rows.set(b.clientRef, { ...c, requestHash: requestHashed });
      return c;
    },
  };
  return { rows, store };
};
const call = (b: unknown, store: Store, tamper = false) => {
  const raw = JSON.stringify(b);
  const ts = String(Math.floor(Date.now() / 1000));
  const sig = `v1=${createHmac("sha256", secret).update(`${ts}.${raw}`).digest("hex")}`;
  return handleProvisionClass(raw, { timestamp: ts, signature: tamper ? "v1=00" : sig }, { secret, store });
};

test("creates once, replays the same LMS ids, ignores the CRM code for the LMS code", async () => {
  const { rows, store } = memory();
  const a = await call(body, store);
  assert.equal(a.status, 201);
  const b = await call(body, store);
  assert.equal(b.status, 200);
  assert.deepEqual(b.body, a.body);
  assert.equal(rows.size, 1);
  assert.notEqual((a.body as { code: string }).code, "AAF-2027-01");
});

test("same clientRef with a different request is a conflict", async () => {
  const { store } = memory();
  await call(body, store);
  assert.equal((await call({ ...body, endDate: "2027-01-12" }, store)).status, 409);
});

test("bad signature 401, bad field 400, unknown course 404", async () => {
  const { store } = memory();
  assert.equal((await call(body, store, true)).status, 401);
  assert.equal((await call({ ...body, endDate: "2026-01-01" }, store)).status, 400);
  assert.equal((await call({ ...body, course: { id: "zz", code: "zz", name: "z" } }, store)).status, 404);
});
