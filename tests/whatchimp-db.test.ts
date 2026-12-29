// Our second WhatsApp number, on WhatChimp (lib/whatchimp, migrations 053 and
// 054): the webhook's signature, its events saved beside WATI's, one chat per
// number of ours, and replies going out from the number the customer wrote to.
// Payloads follow api.whatchimp.com/v1/openapi.json (29 Dec 2026); all data is
// fake. Each DB test is rolled back.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import {
  conversationDetail,
  listConversations,
  needsReplyCount,
  personWhatsapp,
} from "../lib/inbox/service.ts";
import { closeDb, db } from "../lib/sql.ts";
import { fetchWhatChimpMedia, whatChimpMediaId } from "../lib/wati/media.ts";
import {
  retryFailedMessage,
  sendInboxReply,
  sendInboxTemplate,
} from "../lib/wati/send.ts";
import {
  eventKey,
  openUnansweredEnquiries,
  processWatiEvent,
  recordWatiEvent,
  runWatiQueue,
} from "../lib/wati/webhook.ts";
import { toWatiEvent, verifySignature } from "../lib/whatchimp/events.ts";
import { MAIN_NUMBER } from "../lib/whatsapp/numbers.ts";
import { it, newUser } from "./seed.ts";

after(closeDb);

const SECOND = "601125536054";
const rnd = () => crypto.randomUUID().replaceAll("-", "").slice(0, 12);
const phone = () => `6012${Math.floor(1000000 + Math.random() * 8999999)}`;

type Obj = Record<string, unknown>;
function event(type: string, wa: string | null, message: Obj, over: Obj = {}) {
  return {
    id: `evt_${rnd()}`,
    type,
    created_at: "2026-12-29T06:00:00.000Z",
    test: false,
    channel: { id: "ch_1", type: "whatsapp", phone: `+${SECOND}` },
    contact: { id: "ct_1", name: "Tan Mei Ling", phone: wa && `+${wa}` },
    data: {
      message: {
        id: `msg_${rnd()}`,
        provider_message_id: `wamid.${rnd()}`,
        type: "text",
        text: "Hello",
        media: null,
        sent_by: null,
        metadata: null,
        error: null,
        sent_at: null,
        created_at: "2026-12-29T06:00:00.000Z",
        ...message,
      },
    },
    ...over,
  };
}
type Ev = ReturnType<typeof event>;
async function handle(e: Ev) {
  await recordWatiEvent(e.id, e, "whatchimp");
  return processWatiEvent(e.id, "whatchimp");
}
const incoming = (wa: string | null, m: Obj = {}) =>
  event("message.incoming", wa, m);
const outgoing = (wa: string, by: Obj, m: Obj = {}) =>
  event("message.outgoing", wa, { sent_by: by, ...m });
const N8N = { type: "api_key", id: "key_1", name: "n8n chatbot" };

const chatsOf = (wa: string) => db()`
  SELECT id, person_id, business_phone FROM conversation
  WHERE channel = 'whatsapp' AND external_thread_id = ${wa}
  ORDER BY business_phone`;
const messagesOf = (conv: string) => db()`
  SELECT id, direction, body, status, automated, sent_by_user_id,
         external_message_id, provider_message_id
  FROM conversation_message WHERE conversation_id = ${conv}
  ORDER BY created_at, id`;

const watiIn = async (wa: string, text = "Hi", timestamp = "1798524000") => {
  const e = {
    eventType: "message",
    id: rnd(),
    whatsappMessageId: `wamid.${rnd()}`,
    waId: wa,
    senderName: "Tan Mei Ling",
    text,
    type: "text",
    timestamp,
  };
  await recordWatiEvent(eventKey(e)!, e);
  return processWatiEvent(eventKey(e)!);
};

test("signature: right secret, body, time; either of two signatures", () => {
  const secret = `whsec_${Buffer.from("a-test-secret-of-some-length").toString("base64")}`;
  const now = new Date("2026-12-29T06:00:00Z");
  const ts = String(now.getTime() / 1000);
  const sign = (id: string, t: string, body: string, key = secret) =>
    `v1,${createHmac("sha256", Buffer.from(key.slice(6), "base64"))
      .update(`${id}.${t}.${body}`)
      .digest("base64")}`;
  const good = sign("evt_1", ts, "{}");
  const check = (
    over: Partial<{ id: string; timestamp: string; signature: string }> = {},
    body = "{}",
    key = secret,
  ) =>
    verifySignature(
      { id: "evt_1", timestamp: ts, signature: good, ...over },
      body,
      key,
      now,
    );
  assert.equal(check(), true);
  assert.equal(check({ signature: `v1,AAAA ${good}` }), true);
  assert.equal(check({}, '{"a":1}'), false, "changed body");
  assert.equal(check({ id: "evt_2" }), false, "changed id");
  assert.equal(check({ signature: good.slice(3) }), false, "no version");
  assert.equal(check({ signature: "" }), false);
  assert.equal(check({}, "{}", ""), false, "no secret");
  assert.equal(check({}, "{}", "whsec_"), false, "empty secret");
  const old = String(Number(ts) - 301);
  assert.equal(
    check({ timestamp: old, signature: sign("evt_1", old, "{}") }),
    false,
    "more than 5 minutes old",
  );
});

test("events the CRM does not use give nothing", () => {
  const wa = phone();
  assert.ok(toWatiEvent(incoming(wa)));
  assert.equal(toWatiEvent({}), null);
  assert.equal(toWatiEvent(event("conversation.closed", wa, {})), null);
  for (const type of ["reaction", "system", "deleted"])
    assert.equal(toWatiEvent(incoming(wa, { type })), null, type);
  const main = { id: "ch_2", type: "whatsapp", phone: `+${MAIN_NUMBER}` };
  assert.equal(
    toWatiEvent(event("message.incoming", wa, {}, { channel: main })),
    null,
    "8388 is still on WATI",
  );
});

it("one person writing to both numbers gets two chats", async () => {
  const wa = phone();
  await watiIn(wa);
  assert.equal((await handle(incoming(wa))).kind, "saved");
  const chats = await chatsOf(wa);
  assert.deepEqual(
    chats.map((c) => c.business_phone),
    [SECOND, MAIN_NUMBER].sort(),
  );
  assert.equal(chats[0].person_id, chats[1].person_id, "still one person");
  // The person page and HRDC messages use the main number's chat.
  const main = chats.find((c) => c.business_phone === MAIN_NUMBER)!;
  assert.deepEqual(
    await personWhatsapp(await newUser("support"), main.person_id as string),
    { threadId: main.id },
  );
});

it("a second-number chat makes no enquiry and no touchpoint", async () => {
  const wa = phone();
  const at = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
  await handle(incoming(wa, { created_at: at(60) }));
  await openUnansweredEnquiries();
  await handle(outgoing(wa, N8N, { created_at: at(30) }));
  await handle(incoming(wa, { text: "Yes please", created_at: at(20) }));
  const [c] = await chatsOf(wa);
  const [{ enquiries, touches }] = await db()`
    SELECT (SELECT count(*)::int FROM enquiry WHERE person_id = ${c.person_id}) AS enquiries,
           (SELECT count(*)::int FROM touchpoint WHERE person_id = ${c.person_id}) AS touches`;
  assert.deepEqual([enquiries, touches], [0, 0]);
});

it("who sent it: the bot, a teammate, or the phone", async () => {
  const wa = phone();
  const u = await newUser("support");
  const name = `Agent ${rnd()}`;
  await db()`UPDATE app_user SET full_name = ${name} WHERE id = ${u.id}`;
  await handle(incoming(wa));
  await handle(outgoing(wa, N8N, { text: "bot" }));
  await handle(
    outgoing(wa, { type: "person", id: "usr_1", name }, { text: "staff" }),
  );
  await handle(
    outgoing(
      wa,
      { type: "business_app", id: null, name: null },
      { text: "phone" },
    ),
  );
  const [c] = await chatsOf(wa);
  const sent = (await messagesOf(c.id)).filter((m) => m.direction === "out");
  const by = Object.fromEntries(
    sent.map((m) => [m.body, [m.automated, m.sent_by_user_id]]),
  );
  assert.deepEqual(by, {
    bot: [true, null],
    staff: [false, u.id],
    phone: [false, null],
  });
});

it("the inbox shows WhatChimp's name for a teammate with no CRM match", async () => {
  const wa = phone();
  const name = `Zhi ${rnd()}`;
  await handle(incoming(wa));
  await handle(outgoing(wa, N8N, { text: "bot" }));
  await handle(
    outgoing(wa, { type: "person", id: "usr_1", name }, { text: "staff" }),
  );
  const [c] = await chatsOf(wa);
  const d = await conversationDetail(await newUser("support"), c.id);
  assert.deepEqual(
    Object.fromEntries(d!.messages.map((m) => [m.body, m.senderName])),
    { Hello: null, bot: null, staff: name },
  );
});

it("a repeated event saves once; the stored copy keeps no text or number", async () => {
  const wa = phone();
  const e = incoming(wa, { text: "private words" });
  assert.equal((await handle(e)).kind, "saved");
  assert.equal((await handle(e)).kind, "duplicate");
  const [c] = await chatsOf(wa);
  assert.equal((await messagesOf(c.id)).length, 1);
  const [row] = await db()`
    SELECT payload::text AS p FROM integration_event
    WHERE source = 'whatchimp' AND external_event_id = ${e.id}`;
  assert.ok(!row.p.includes("private words"));
  assert.ok(!row.p.includes(wa));
  assert.ok(!row.p.includes("Tan Mei Ling"));
});

it("the real message takes the place of its stand-in, never the reverse", async () => {
  const wa = phone();
  const ids = { id: "msg_x", provider_message_id: `wamid.${rnd()}` };
  const standIn = { ...ids, type: "unsupported", text: "Can't be shown" };
  await handle(incoming(wa, standIn));
  const [c] = await chatsOf(wa);
  assert.equal(
    (await messagesOf(c.id))[0].body,
    "[unsupported] Can't be shown",
  );
  await handle(incoming(wa, { ...ids, text: "The real one" }));
  await handle(incoming(wa, standIn));
  const all = await messagesOf(c.id);
  assert.deepEqual(
    all.map((m) => m.body),
    ["The real one"],
  );
});

it("a customer with no phone number is a failure staff can see", async () => {
  const r = await handle(incoming(null));
  assert.equal(r.kind, "failed");
});

function fake(status = 201, json: unknown = { id: "msg_1" }) {
  const calls: { url: string; body: Obj; headers: Record<string, string> }[] =
    [];
  const fetchImpl = (async (url: string, init: RequestInit) => {
    calls.push({
      url,
      body: JSON.parse(String(init.body)),
      headers: init.headers as Record<string, string>,
    });
    return new Response(JSON.stringify(json), { status });
  }) as unknown as typeof fetch;
  return { calls, o: { whatchimp: { key: "wc_test", fetchImpl } } };
}

const nowish = () => new Date().toISOString();

it("a reply goes out from the chat's number, and its events find it once", async () => {
  const wa = phone();
  const u = await newUser("support");
  await handle(incoming(wa, { created_at: nowish() }));
  const [c] = await chatsOf(wa);
  const { calls, o } = fake();
  assert.deepEqual(await sendInboxReply(o, u, c.id, " Yes "), { kind: "sent" });
  assert.equal(calls[0].url, "https://api.whatchimp.com/v1/messages");
  assert.equal(calls[0].headers.Authorization, "Bearer wc_test");
  assert.ok(calls[0].headers["Idempotency-Key"]);
  const { metadata, ...rest } = calls[0].body;
  assert.deepEqual(rest, { from: `+${SECOND}`, to: `+${wa}`, text: "Yes" });

  // The echo names the CRM's API key, not a person: it must stay the agent's.
  const ids = { id: `msg_${rnd()}`, provider_message_id: `wamid.${rnd()}` };
  const crmKey = { type: "api_key", id: "key_2", name: "LEAD CRM" };
  const m = { ...ids, metadata, text: "Yes", created_at: nowish() };
  await handle(outgoing(wa, crmKey, m));
  // The bot saying the same words is another message.
  await handle(outgoing(wa, N8N, { text: "Yes", created_at: nowish() }));
  // A receipt that carries only WhatsApp's id still finds it.
  await handle(event("message.read", wa, { ...ids, sent_by: crmKey }));
  const out = (await messagesOf(c.id)).filter((x) => x.direction === "out");
  assert.equal(out.length, 2);
  const ours = out.find((x) => x.sent_by_user_id === u.id)!;
  assert.equal(ours.status, "read");
  assert.equal(ours.automated, false);
  assert.equal(ours.provider_message_id, ids.provider_message_id);
});

it("refused, busy and unclear answers; Try again sends once under a new key", async () => {
  const wa = phone();
  const u = await newUser("support");
  await handle(incoming(wa, { created_at: nowish() }));
  const [c] = await chatsOf(wa);
  const refused = await sendInboxReply(
    fake(409, { error: "contact_blocked", message: "This contact is blocked." })
      .o,
    u,
    c.id,
    "one",
  );
  assert.deepEqual(refused, {
    kind: "send_failed",
    detail: "WhatChimp refused it (409): This contact is blocked.",
  });
  const send = async (status: number) =>
    (await sendInboxReply(fake(status).o, u, c.id, `s${status}`)).kind;
  assert.equal(await send(429), "busy");
  assert.equal(await send(502), "unknown");

  const failed = (await messagesOf(c.id)).find((m) => m.body === "one")!;
  assert.equal(failed.status, "failed");
  const f = fake();
  assert.equal((await retryFailedMessage(f.o, u, failed.id)).kind, "sent");
  assert.equal((await retryFailedMessage(f.o, u, failed.id)).kind, "invalid");
  assert.equal(f.calls.length, 1);
});

it("each number uses its own service only; templates stay on WATI", async () => {
  const wa = phone();
  const u = await newUser("support");
  await handle(incoming(wa, { created_at: nowish() }));
  await watiIn(wa, "Hi", String(Math.floor(Date.now() / 1000)));
  const chats = await chatsOf(wa);
  const second = chats.find((c) => c.business_phone === SECOND)!.id;
  const main = chats.find((c) => c.business_phone === MAIN_NUMBER)!.id;
  let watiCalls = 0;
  const wati = {
    host: "https://wati.test",
    token: "t",
    fetchImpl: (async () => {
      watiCalls++;
      return Response.json({ result: true });
    }) as unknown as typeof fetch,
  };
  const chimp = fake();
  const both = { wati, ...chimp.o };
  assert.equal((await sendInboxReply(both, u, main, "a")).kind, "sent");
  assert.deepEqual([watiCalls, chimp.calls.length], [1, 0]);
  assert.equal((await sendInboxReply(both, u, second, "b")).kind, "sent");
  assert.deepEqual([watiCalls, chimp.calls.length], [1, 1]);
  // Not connected: nothing sent, and never through the other one.
  assert.equal(
    (await sendInboxReply({ wati }, u, second, "c")).kind,
    "invalid",
  );
  assert.equal((await sendInboxReply(chimp.o, u, main, "d")).kind, "invalid");
  assert.equal(
    (await sendInboxTemplate(wati, u, second, "follow_up", [])).kind,
    "invalid",
  );
  assert.deepEqual([watiCalls, chimp.calls.length], [1, 1]);
});

it("a picture opens through WhatChimp by its file id", async () => {
  const wa = phone();
  const wamid = `wamid.${rnd()}`;
  await handle(
    incoming(wa, {
      provider_message_id: wamid,
      type: "image",
      text: "my receipt",
      media: { id: "med_Abc123", mime_type: "image/jpeg" },
    }),
  );
  const [c] = await chatsOf(wa);
  const d = await conversationDetail(await newUser("support"), c.id);
  assert.equal(d?.messages[0].body, "[image] my receipt");
  assert.equal(d?.messages[0].media, "image");
  assert.equal(await whatChimpMediaId(wamid), "med_Abc123");
  assert.equal(await whatChimpMediaId("wamid.none"), null);
  const file = await fetchWhatChimpMedia(
    {
      key: "wc_test",
      fetchImpl: (async (url: string) => {
        assert.equal(url, "https://api.whatchimp.com/v1/media/med_Abc123");
        return new Response(new Uint8Array([1]), {
          headers: { "content-type": "image/jpeg" },
        });
      }) as unknown as typeof fetch,
    },
    "med_Abc123",
  );
  assert.equal(file.kind === "file" && file.type, "image/jpeg");
});

it("the 5-minute job retries both services' events", async () => {
  const wa = phone();
  const e = incoming(wa);
  await recordWatiEvent(e.id, e, "whatchimp");
  assert.ok((await runWatiQueue(500)).saved >= 1);
  assert.equal((await chatsOf(wa)).length, 1);
});

it("a late failure of the first try leaves the second try alone", async () => {
  const wa = phone();
  const u = await newUser("support");
  await handle(incoming(wa, { created_at: nowish() }));
  const [c] = await chatsOf(wa);
  const first = fake();
  await sendInboxReply(first.o, u, c.id, "Seats left");
  const crmKey = { type: "api_key", id: "key_2", name: "LEAD CRM" };
  const try1 = {
    id: `msg_${rnd()}`,
    provider_message_id: `wamid.${rnd()}`,
    metadata: first.calls[0].body.metadata,
    text: "Seats left",
    sent_by: crmKey,
    created_at: nowish(),
  };
  const failure = () => event("message.failed", wa, try1);
  await handle(failure());
  const ours = async () =>
    (await messagesOf(c.id)).filter((m) => m.direction === "out");
  const [m] = await ours();
  assert.equal(m.status, "failed");

  const second = fake();
  assert.equal((await retryFailedMessage(second.o, u, m.id)).kind, "sent");
  assert.notDeepEqual(second.calls[0].body.metadata, try1.metadata);
  await handle(failure());
  await handle(event("message.outgoing", wa, try1));
  const after = await ours();
  assert.deepEqual(
    after.map((x) => x.status),
    ["sent"],
    "still sent, and no second copy",
  );
  await handle(
    event("message.delivered", wa, {
      ...try1,
      provider_message_id: `wamid.${rnd()}`,
      metadata: second.calls[0].body.metadata,
    }),
  );
  assert.equal((await ours())[0].status, "delivered");
});

it("Try again is only for plain text; on WhatChimp only for our own reply", async () => {
  const wa = phone();
  const u = await newUser("support");
  await handle(incoming(wa, { created_at: nowish() }));
  await watiIn(wa, "Hi", String(Math.floor(Date.now() / 1000)));
  for (const chat of await chatsOf(wa)) {
    const main = chat.business_phone === MAIN_NUMBER;
    const add = async (body: string, ext: string) => {
      const [m] = await db()`
        INSERT INTO conversation_message (conversation_id, person_id, channel,
          direction, external_message_id, body, status)
        VALUES (${chat.id}, ${chat.person_id}, 'whatsapp', 'out', ${ext},
                ${body}, 'failed') RETURNING id`;
      return m.id as string;
    };
    const picture = await add("[image] Our timetable", `app:${rnd()}`);
    const bot = await add("Pick one", `wamid.${rnd()}`);
    const reply = await add("[see] you there", `app:${rnd()}`);
    const d = await conversationDetail(u, chat.id);
    const can = (id: string) => d!.messages.find((m) => m.id === id)!.canResend;
    assert.deepEqual([can(picture), can(bot), can(reply)], [false, main, true]);
    const { calls, o } = fake();
    const r = await retryFailedMessage(o, u, picture);
    assert.equal(r.kind, "invalid");
    assert.equal(calls.length, 0);
  }
});

it("a customer with only a username: staff are told which chat to open", async () => {
  const e = event(
    "message.incoming",
    null,
    { text: "secret words" },
    { conversation: { id: "cv_77" } },
  );
  const r = await handle(e);
  assert.equal(r.kind, "failed");
  if (r.kind === "failed") assert.match(r.error, /cv_77/);
  const [row] = await db()`
    SELECT payload FROM integration_event WHERE external_event_id = ${e.id}`;
  assert.equal(row.payload.conversationId, "cv_77");
  assert.equal(row.payload.contactId, "ct_1");
  assert.ok(!JSON.stringify(row.payload).includes("secret words"));
});

it("a contact whose name is only the number is flagged as having no name", async () => {
  const wa = phone();
  const contact = { id: "ct_1", name: `+${wa}`, phone: `+${wa}` };
  await handle(event("message.incoming", wa, {}, { contact }));
  const [p] = await db()`
    SELECT needs_review_reason FROM person WHERE phone_e164 = ${`+${wa}`}`;
  assert.equal(p.needs_review_reason, "no_name");
});

it("edited and deleted messages: the CRM's copy follows, deleted stays deleted", async () => {
  const wa = phone();
  const ids = { id: `msg_${rnd()}`, provider_message_id: `wamid.${rnd()}` };
  await handle(incoming(wa, { ...ids, text: "Frist" }));
  const [c] = await chatsOf(wa);
  const body = async () => (await messagesOf(c.id))[0].body;
  await handle(event("message.edited", wa, { ...ids, text: "First" }));
  assert.equal(await body(), "First");
  await handle(
    event("message.deleted", wa, { ...ids, type: "deleted", text: null }),
  );
  assert.equal(await body(), null);
  await handle(event("message.edited", wa, { ...ids, text: "First!" }));
  assert.equal(await body(), null);
});

it("a location keeps its place; a failure's words lose any phone number", async () => {
  const wa = phone();
  await handle(
    incoming(wa, {
      type: "location",
      text: null,
      location: {
        latitude: 3.1,
        longitude: 101.6,
        name: "AI365",
        address: null,
      },
    }),
  );
  const [c] = await chatsOf(wa);
  assert.equal((await messagesOf(c.id))[0].body, "[location] AI365");
  const e = event("message.failed", wa, {
    error: { code: "x", message: `Cannot reach +${wa} now` },
  });
  await recordWatiEvent(e.id, e, "whatchimp");
  await db()`UPDATE integration_event SET attempts = 2 WHERE external_event_id = ${e.id}`;
  await processWatiEvent(e.id, "whatchimp");
  const [row] = await db()`
    SELECT payload::text AS p FROM integration_event WHERE external_event_id = ${e.id}`;
  assert.ok(row.p.includes("Cannot reach"));
  assert.ok(!row.p.includes(wa));
});

it("WhatChimp restarting is unclear: it may have gone out, so no Try again", async () => {
  const wa = phone();
  const u = await newUser("support");
  await handle(incoming(wa, { created_at: nowish() }));
  const [c] = await chatsOf(wa);
  const r = await sendInboxReply(
    fake(503, { error: "service_unavailable" }).o,
    u,
    c.id,
    "hi",
  );
  assert.equal(r.kind, "unknown");
  const [m] = (await messagesOf(c.id)).filter((x) => x.direction === "out");
  assert.equal(m.status, "queued");
});

it("the inbox lists one number's chats, and counts them the same way", async () => {
  const wa = phone();
  const u = await newUser("support");
  await handle(incoming(wa, { created_at: nowish() }));
  await watiIn(wa, "Hi", String(Math.floor(Date.now() / 1000)));
  const chats = await chatsOf(wa);
  assert.equal(chats.length, 2);
  for (const { id, business_phone: businessPhone } of chats) {
    const f = { channel: "whatsapp", businessPhone, limit: 300 } as const;
    const list = await listConversations(u, f);
    assert.ok(list.every((i) => i.businessPhone === businessPhone));
    assert.deepEqual(
      chats.map((c) => list.some((i) => i.id === c.id)),
      chats.map((c) => c.id === id),
    );
    const waiting = await listConversations(u, { ...f, needsReply: true });
    assert.equal(await needsReplyCount(u, f), waiting.length);
  }
});
