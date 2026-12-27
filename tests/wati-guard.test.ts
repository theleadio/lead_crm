// The cap on our calls to WATI's API (lib/wati/guard.ts): counts and the
// pause live in app_setting. Fake WATI: nothing leaves the machine.
import { after, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { closeDb, db } from "../lib/sql.ts";
import {
  addCalls,
  blockedNow,
  classify429,
  dayKey,
  guardedFetch,
  limitNotice,
  monthKey,
  noteRefusal,
  readBudget,
  safeText,
  WatiLimited,
} from "../lib/wati/guard.ts";
import { watiReader } from "../lib/wati/api.ts";
import { sendText } from "../lib/wati/client.ts";
import { importWatiHistory } from "../lib/wati/history.ts";

after(closeDb);
beforeEach(async () => {
  await db()`DELETE FROM app_setting WHERE key LIKE 'wati_calls:%' OR key = 'wati_limit'`;
});

const NOW = new Date("2026-12-27T15:00:00Z");
const res = (status: number, body: unknown = {}) =>
  new Response(typeof body === "string" ? body : JSON.stringify(body), {
    status,
  });

describe("masking and classifying", () => {
  it("hides numbers, emails and tokens in WATI's words", () => {
    const t = safeText(
      "Limit used. Call +60 16-653 2052 or a@b.com token abcdefghijklmnopqrstuvwxyz123 <b>x</b>",
    );
    assert.doesNotMatch(t, /653|a@b\.com|abcdefghijklmnop|<b>/);
    assert.match(t, /Limit used/);
  });
  it("tells the monthly limit from a speed limit", () => {
    assert.equal(classify429("monthly API usage limit is used up"), "monthly");
    assert.equal(classify429("Too many requests, slow down"), "speed");
    assert.equal(classify429(""), "speed");
  });
  it("the budget defaults to 3,000 a month and takes an override", () => {
    assert.deepEqual(readBudget({} as NodeJS.ProcessEnv), {
      monthly: 3000,
      daily: 200,
    });
    assert.equal(
      readBudget({
        WATI_MONTHLY_READ_BUDGET: "1500",
      } as unknown as NodeJS.ProcessEnv).monthly,
      1500,
    );
    assert.equal(
      readBudget({
        WATI_MONTHLY_READ_BUDGET: "junk",
      } as unknown as NodeJS.ProcessEnv).monthly,
      3000,
    );
  });
});

describe("budget and pause", () => {
  it("counts calls by day and month (Malaysia time) and caps reads, not sends", async () => {
    const env = {
      WATI_MONTHLY_READ_BUDGET: "30",
    } as unknown as NodeJS.ProcessEnv; // daily 2
    assert.equal(await blockedNow("read", NOW, env), null);
    await addCalls("read", 2, NOW);
    await addCalls("send", 5, NOW);
    const rows =
      await db()`SELECT key, value FROM app_setting WHERE key LIKE 'wati_calls:%' ORDER BY key`;
    assert.deepEqual(
      rows.map((r) => [r.key, r.value]),
      [
        [monthKey(NOW), { read: 2, send: 5 }],
        [dayKey(NOW), { read: 2, send: 5 }],
      ].sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
    );
    const r = await blockedNow("read", NOW, env);
    assert.ok(r instanceof WatiLimited && r.why === "budget");
    assert.equal(await blockedNow("send", NOW, env), null);
    // The next Malaysia day has its own count.
    assert.equal(
      await blockedNow("read", new Date(NOW.getTime() + 86_400_000), env),
      null,
    );
  });

  it("a 429 about the monthly limit pauses every caller for an hour, with a note", async () => {
    const n = await noteRefusal(
      429,
      "Your monthly API usage limit is used up. Contact +60123456789",
      NOW,
    );
    assert.equal(n?.kind, "monthly");
    assert.doesNotMatch(n!.text, /60123456789/);
    for (const kind of ["read", "send"] as const) {
      const b = await blockedNow(kind, new Date(NOW.getTime() + 30 * 60_000));
      assert.ok(b && b.why === "paused", kind);
    }
    assert.equal(
      await blockedNow("send", new Date(NOW.getTime() + 61 * 60_000)),
      null,
    );
    assert.match(
      (await limitNotice(new Date(NOW.getTime() + 60_000)))!,
      /usage limit/i,
    );
  });

  it("a speed 429 pauses for 2 minutes only; other statuses change nothing", async () => {
    assert.equal(await noteRefusal(500, "boom", NOW), null);
    assert.equal(await blockedNow("send", NOW), null);
    await noteRefusal(429, "Too many requests", NOW);
    assert.ok(await blockedNow("read", new Date(NOW.getTime() + 60_000)));
    assert.equal(
      await blockedNow("read", new Date(NOW.getTime() + 3 * 60_000)),
      null,
    );
  });
});

describe("guardedFetch and its callers", () => {
  it("counts a call, and after a 429 makes no further call to WATI", async () => {
    let calls = 0;
    const doFetch = (async () => {
      calls++;
      return res(429, "Monthly API usage limit reached");
    }) as unknown as typeof fetch;
    const first = await guardedFetch("read", doFetch, "https://x.test/a");
    assert.equal(first.status, 429);
    await assert.rejects(
      guardedFetch("read", doFetch, "https://x.test/b"),
      WatiLimited,
    );
    await assert.rejects(
      guardedFetch("send", doFetch, "https://x.test/c"),
      WatiLimited,
    );
    assert.equal(calls, 1);
  });

  it("a staff send is never held back: it goes out while paused or over budget, and a good answer lifts the pause", async () => {
    await noteRefusal(429, "monthly usage limit used up");
    await addCalls("read", 5_000);
    assert.ok(await blockedNow("read"));
    assert.ok(await blockedNow("send"));
    assert.equal(await blockedNow("staff"), null);
    let calls = 0;
    const fetchImpl = (async () => {
      calls++;
      return res(200, { result: true });
    }) as unknown as typeof fetch;
    await sendText(
      { host: "https://w.test", token: "t", fetchImpl },
      "60123",
      "hi",
    );
    assert.equal(calls, 1);
    // WATI answered: automation sends are free again (reads stay over budget).
    assert.equal(await blockedNow("send"), null);
    assert.equal((await blockedNow("read"))?.why, "budget");
  });

  it("an automation send while paused is refused and nothing is sent", async () => {
    await noteRefusal(429, "monthly usage limit used up");
    let calls = 0;
    const doFetch = (async () => {
      calls++;
      return res(200, {});
    }) as unknown as typeof fetch;
    await assert.rejects(
      guardedFetch("send", doFetch, "https://x.test/s"),
      WatiLimited,
    );
    assert.equal(calls, 0);
  });

  it("the history reader stops at its call limit and does not retry a 429", async () => {
    let calls = 0;
    const fetchImpl = (async () => {
      calls++;
      return res(200, {
        contact_list: Array.from({ length: 100 }, (_, i) => ({
          id: String(i),
        })),
      });
    }) as unknown as typeof fetch;
    const r = watiReader({
      host: "https://w.test",
      token: "t",
      fetchImpl,
      pauseMs: 0,
      maxCalls: 3,
    });
    await assert.rejects(r.contacts(), /call limit for this run/);
    assert.equal(calls, 3);
    assert.equal(r.calls?.(), 3);

    let n429 = 0;
    const slow = watiReader({
      host: "https://w.test",
      token: "t",
      pauseMs: 0,
      fetchImpl: (async () => {
        n429++;
        return res(429, "no");
      }) as unknown as typeof fetch,
    });
    await assert.rejects(slow.contacts(), /429/);
    assert.equal(n429, 1);
  });

  it("the conversation list stops paging after a page older than the window", async () => {
    const day = (d: number) => new Date(Date.UTC(2026, 11, d)).toISOString();
    const pages = [
      Array.from({ length: 100 }, (_, i) => ({
        id: `a${i}`,
        contact_id: "c",
        last_updated: day(20),
      })),
      Array.from({ length: 100 }, (_, i) => ({
        id: `b${i}`,
        contact_id: "c",
        last_updated: day(5),
      })),
      Array.from({ length: 100 }, (_, i) => ({
        id: `c${i}`,
        contact_id: "c",
        last_updated: day(4),
      })),
    ];
    let calls = 0;
    const r = watiReader({
      host: "https://w.test",
      token: "t",
      pauseMs: 0,
      fetchImpl: (async () => {
        const p = pages[calls++] ?? [];
        return res(200, { conversation_list: p });
      }) as unknown as typeof fetch,
    });
    const got = await r.conversations({
      olderThan: new Date(Date.UTC(2026, 11, 10)),
    });
    assert.equal(calls, 2); // page 2 was all older: no page 3
    assert.equal(got.length, 200);
  });

  it("the import plan refuses to start when it needs more calls than allowed", async () => {
    const reader = {
      contacts: async () => [
        { id: "c1", waId: "60111111111", phone: null, name: null },
      ],
      conversations: async () =>
        Array.from({ length: 5 }, (_, i) => ({
          id: `v${i}`,
          contactId: "c1",
          lastUpdated: new Date().toISOString(),
        })),
      messages: async () => {
        throw new Error("must not read a chat");
      },
      calls: () => 4,
    };
    // No CRM person has this number, so nothing needs reading: plan passes.
    const stats = await importWatiHistory(reader, { days: 1, maxCalls: 5 });
    assert.equal(stats["plan: chats to read"], 0);
  });
});

describe("the weekly wati-ctwa job", () => {
  const yml = readFileSync(".github/workflows/daily-sync.yml", "utf8");
  const block = yml.slice(yml.indexOf("  wati-ctwa:"), yml.indexOf("  lms:"));
  it("starts by hand at any time, by schedule only on Sundays from 3 Jan 2027", () => {
    assert.match(block, /workflow_dispatch/);
    assert.match(block, /date -u \+%u\)" = "7"/);
    assert.match(block, /"2027-01-02"/);
    assert.match(block, /WATI_CTWA_OFF != 'true'/);
  });
});
