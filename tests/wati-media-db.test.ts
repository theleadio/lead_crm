// WhatsApp pictures and voice messages (lib/wati/media.ts). Fake data only.
import { after } from "node:test";
import assert from "node:assert/strict";
import { visibleMessage } from "../lib/inbox/service.ts";
import { closeDb, db } from "../lib/sql.ts";
import {
  fetchWatiMedia,
  mediaKindOf,
  watiMessageId,
} from "../lib/wati/media.ts";
import { it, newPerson, newUser } from "./seed.ts";

// Fake 429s here must not trip the shared pause (lib/wati/guard.ts).
process.env.WATI_GUARD = "off";

after(closeDb);

it("the kind of file comes from the text the CRM saved", async () => {
  assert.equal(mediaKindOf("[image]"), "image");
  assert.equal(mediaKindOf("[image] a caption"), "image");
  assert.equal(mediaKindOf("[audio]"), "audio");
  assert.equal(mediaKindOf("[voice]"), "audio");
  assert.equal(mediaKindOf("[video]"), "video");
  assert.equal(mediaKindOf("[document]"), "document");
  assert.equal(mediaKindOf("[template hello]"), null);
  assert.equal(mediaKindOf("hello [image]"), null);
  assert.equal(mediaKindOf(null), null);
});

const opts = (res: () => Response) => ({
  host: "https://live.example.test/tenant",
  token: "Bearer fake-token",
  fetchImpl: (async (url: string | URL | Request, init?: RequestInit) => {
    assert.equal(
      String(url),
      "https://live.example.test/api/ext/v3/conversations/messages/file/abc123",
    );
    assert.equal(
      (init?.headers as Record<string, string>).Authorization,
      "Bearer fake-token",
    );
    return res();
  }) as typeof fetch,
});

it("a picture and a voice message open inline; anything else is only a download", async () => {
  const jpeg = await fetchWatiMedia(
    opts(
      () =>
        new Response(new Uint8Array([1, 2, 3]), {
          headers: { "content-type": "image/jpeg" },
        }),
    ),
    "abc123",
  );
  assert.deepEqual(
    jpeg.kind === "file" && [jpeg.type, jpeg.inline, jpeg.body.byteLength],
    ["image/jpeg", true, 3],
  );
  const ogg = await fetchWatiMedia(
    opts(
      () =>
        new Response(new Uint8Array([1]), {
          headers: { "content-type": "audio/ogg; codecs=opus" },
        }),
    ),
    "abc123",
  );
  assert.equal(ogg.kind === "file" && ogg.type, "audio/ogg");
  for (const type of ["image/svg+xml", "text/html", "application/pdf"]) {
    const r = await fetchWatiMedia(
      opts(
        () =>
          new Response(new Uint8Array([1]), {
            headers: { "content-type": type },
          }),
      ),
      "abc123",
    );
    assert.deepEqual(
      r.kind === "file" && [r.type, r.inline],
      ["application/octet-stream", false],
      `${type} is never run in the page`,
    );
  }
});

it("a missing, empty, huge or failed file gives a clear answer", async () => {
  const run = (res: () => Response) => fetchWatiMedia(opts(res), "abc123");
  assert.equal(
    (await run(() => new Response("", { status: 400 }))).kind,
    "gone",
  );
  assert.equal(
    (await run(() => new Response("", { status: 404 }))).kind,
    "gone",
  );
  assert.equal((await run(() => new Response(""))).kind, "gone");
  assert.equal(
    (
      await run(
        () => new Response("x", { headers: { "content-length": "99999999" } }),
      )
    ).kind,
    "too_big",
  );
  assert.equal(
    (await run(() => new Response("", { status: 500 }))).kind,
    "unavailable",
  );
  const broken = await fetchWatiMedia(
    {
      host: "https://live.example.test",
      token: "t",
      fetchImpl: (async () => {
        throw new Error("network");
      }) as typeof fetch,
    },
    "abc123",
  );
  assert.equal(broken.kind, "unavailable");
  assert.equal(
    (await fetchWatiMedia({ host: "not a url", token: "t" }, "abc123")).kind,
    "unavailable",
  );
});

it("WATI's own id is found from the saved event; an imported message already has it; our own sends have none", async () => {
  const sql = db();
  await sql`
    INSERT INTO integration_event (source, external_event_id, payload, status)
    VALUES ('wati', 'message:wamid.FAKE1', ${sql.json({ id: "wati-own-1", whatsappMessageId: "wamid.FAKE1", eventType: "message" } as never)}, 'processed')`;
  assert.equal(await watiMessageId("wamid.FAKE1"), "wati-own-1");
  assert.equal(await watiMessageId("wati-imported-2"), "wati-imported-2");
  assert.equal(await watiMessageId("app:some-uuid"), null);
  assert.equal(await watiMessageId(null), null);
});

async function chat(personId: string, body: string) {
  const sql = db();
  const [c] = await sql`
    INSERT INTO conversation (person_id, channel, external_thread_id)
    VALUES (${personId}, 'whatsapp', ${`60${Math.floor(Math.random() * 1e9)}`}) RETURNING id`;
  const [m] = await sql`
    INSERT INTO conversation_message (conversation_id, person_id, channel, direction, external_message_id, body)
    VALUES (${c.id}, ${personId}, 'whatsapp', 'in', ${`wamid.${crypto.randomUUID()}`}, ${body}) RETURNING id`;
  return m.id as string;
}

it("only staff who may see the chat get the message's file", async () => {
  const person = await newPerson("Media Fake");
  const id = await chat(person, "[image]");
  const support = await newUser("support");
  const sales = await newUser("sales");
  const outsider = await newUser("operations");
  assert.equal((await visibleMessage(support, id))?.body, "[image]");
  assert.equal((await visibleMessage(sales, id))?.body, "[image]");
  assert.equal(await visibleMessage(outsider, id), null, "not in the inbox");
  assert.equal(await visibleMessage(support, "not-a-uuid"), null);
  assert.equal(
    await visibleMessage(support, "00000000-0000-4000-8000-000000000000"),
    null,
  );
});
