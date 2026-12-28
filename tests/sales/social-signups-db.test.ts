// Sign-ups from social posts, from the published link to the counts on the
// post. Each test is rolled back. Skipped without DATABASE_URL.
import { after } from "node:test";
import assert from "node:assert/strict";
import { captureLead } from "../../lib/public/leads.ts";
import { leadSchema } from "../../lib/validation/public.ts";
import {
  attributionPayload,
  touchFrom,
} from "../../lib/sales/crm/attribution.ts";
import { closeDb, db } from "../../lib/sales/sql.ts";
import { signupsForPosts } from "../../lib/sales/social/signups.ts";
import { bioLink, taggedFor } from "../../lib/sales/social/links.ts";
import {
  createPost,
  getPost,
  processSocialQueue,
  savePost,
  type Post,
} from "../../lib/sales/social/social.ts";
import { enrol, it, newClass, newUser } from "./seed.ts";

after(closeDb);

const PAGE = "https://thelead.io/programmes-events/claude-ai-mastery/";

// Publishes a post through the real job with Meta faked, and answers what
// Facebook was sent.
async function published(link: string): Promise<{ post: Post; sent: string }> {
  const a = await newUser("marketing");
  const id = await createPost(a);
  await savePost(a, {
    id,
    body: "Hello",
    link,
    mediaIds: [],
    channels: ["facebook"],
    scheduledAt: new Date(Date.now() + 3_600_000),
    intent: "schedule",
  });
  await db()`UPDATE sales.social_post SET scheduled_at = now() WHERE id = ${id}`;
  let sent = "";
  const fetchImpl = (async (_: string, init: RequestInit) => {
    sent = new URLSearchParams(String(init.body)).get("link") ?? "";
    return new Response(JSON.stringify({ id: "111_1" }));
  }) as typeof fetch;
  await processSocialQueue({
    facebook: { pageId: "111", token: "t", graphVersion: "v25.0", fetchImpl },
    instagram: null,
  });
  return { post: (await getPost(id))!, sent };
}

// Someone opens `url` (Facebook adds its own click id) and fills in a form.
async function signUp(url: string, email = `${crypto.randomUUID()}@x.test`) {
  const u = new URL(url);
  u.searchParams.set("fbclid", "IwAR_test");
  const t = touchFrom(u.href, "https://l.facebook.com/");
  return captureLead(
    leadSchema.parse({
      fullName: "Post Visitor",
      email,
      attribution: attributionPayload(t, t),
    }),
    { landingUrl: t.landingUrl, referrer: null },
  );
}

it("a sign-up through the published link is counted on that post only", async () => {
  const one = await published(PAGE);
  const two = await published(PAGE);
  assert.match(
    one.sent,
    /utm_source=facebook&utm_medium=social&utm_campaign=social-/,
  );
  assert.notEqual(one.sent, two.sent);

  const email = `${crypto.randomUUID()}@x.test`;
  const lead = await signUp(one.sent, email);
  await signUp(one.sent, email); // the same person twice is one opt-in
  await signUp(taggedFor(one.post, "linkedin").link!);
  await signUp(bioLink(one.post)!);
  await signUp(PAGE); // no tag

  const cls = await newClass({ priceMyr: "780" });
  await enrol(cls, "confirmed", { personId: lead.personId });

  const s = await signupsForPosts([one.post, two.post]);
  const a = s.get(one.post.id)!;
  assert.equal(a.optIns, 3);
  assert.equal(a.paid, 1);
  assert.deepEqual(
    new Map(a.bySource.map((b) => [b.source, b.optIns])),
    new Map([
      ["facebook", 1],
      ["linkedin", 1],
      ["instagram", 1],
    ]),
  );
  assert.deepEqual(s.get(two.post.id), { optIns: 0, paid: 0, bySource: [] });
});

it("an unpaid seat, or a later source before the sign-up, is not a paid sign-up from the post", async () => {
  const { post, sent } = await published(PAGE);
  const cls = await newClass({ priceMyr: "780" });
  const unpaid = await signUp(sent);
  await enrol(cls, "payment_pending", { personId: unpaid.personId });
  const later = await signUp(sent);
  await db()`
    INSERT INTO touchpoint (person_id, channel, occurred_at, utm_source, utm_campaign)
    VALUES (${later.personId}, 'web_form', now() + interval '1 second', 'google', 'brand')`;
  const e = await enrol(cls, "confirmed", { personId: later.personId });
  await db()`UPDATE enrolment SET created_at = now() + interval '2 seconds' WHERE id = ${e}`;
  const s = (await signupsForPosts([post])).get(post.id)!;
  assert.equal(s.optIns, 2);
  assert.equal(s.paid, 0);
});

it("a tag typed by hand goes out unchanged and is counted", async () => {
  const campaign = `social-29dec-${crypto.randomUUID().slice(0, 8)}`;
  const link = `${PAGE}?utm_source=facebook&utm_medium=social&utm_campaign=${campaign}`;
  const { post, sent } = await published(link);
  assert.equal(sent, link);
  await signUp(link);
  assert.equal((await signupsForPosts([post])).get(post.id)!.optIns, 1);
  // An ad that reuses the name is not this post's.
  await signUp(link.replace("utm_medium=social", "utm_medium=paid"));
  assert.equal((await signupsForPosts([post])).get(post.id)!.optIns, 1);
});

it("a merged or deleted person is not counted, and no posts asks nothing", async () => {
  const { post, sent } = await published(PAGE);
  const l = await signUp(sent);
  await db()`UPDATE person SET deleted_at = now() WHERE id = ${l.personId}`;
  assert.equal((await signupsForPosts([post])).get(post.id)!.optIns, 0);
  assert.equal((await signupsForPosts([])).size, 0);
});
