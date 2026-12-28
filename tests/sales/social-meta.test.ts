// The social planner's Meta calls without a database: turning the saved token
// into a Page token and an Instagram account, and posting to Instagram.
import test from "node:test";
import assert from "node:assert/strict";
import { connectSocial } from "../../lib/sales/social/connect.ts";
import {
  publishToInstagram,
  type InstagramConfig,
} from "../../lib/sales/social/instagram.ts";
import { instagramProblem } from "../../lib/sales/social/planner.ts";
import { startSocialJob } from "../../lib/jobs/tick.ts";

type Call = { method: string; path: string; fields: Record<string, string> };

function fake(answers: (Response | Error)[]) {
  const calls: Call[] = [];
  const fetchImpl = (async (url: string, init: RequestInit) => {
    const u = new URL(url);
    calls.push({
      method: init.method!,
      path: u.pathname.replace("/v25.0/", ""),
      fields: Object.fromEntries(
        init.body ? (init.body as URLSearchParams) : u.searchParams,
      ),
    });
    const a = answers.shift();
    if (!a) throw new Error("no more answers");
    if (a instanceof Error) throw a;
    return a;
  }) as typeof fetch;
  return { calls, fetchImpl };
}
const json = (o: object, status = 200) =>
  new Response(JSON.stringify(o), { status });
const page = (id: string, ig?: string) => ({
  id,
  access_token: `EAApage${id}`,
  ...(ig ? { instagram_business_account: { id: ig } } : {}),
});

test("no token: not configured, and Meta isn't asked", async () => {
  const f = fake([]);
  assert.equal(await connectSocial({}, f.fetchImpl), null);
  assert.equal(f.calls.length, 0);
});

test("the system user token becomes the Page's own token and its Instagram account", async () => {
  const f = fake([json({ data: [page("1", "77")] })]);
  const a = await connectSocial({ META_SYSTEM_USER_TOKEN: "EAAsys" }, f.fetchImpl);
  assert.equal(a?.facebook.pageId, "1");
  assert.equal(a?.facebook.token, "EAApage1");
  assert.equal(a?.instagram?.igUserId, "77");
  assert.equal(a?.instagram?.token, "EAApage1");
  assert.equal(f.calls[0].path, "me/accounts");
});

test("with several Pages it never guesses: FACEBOOK_PAGE_ID decides", async () => {
  const two = () => json({ data: [page("1"), page("2", "88")] });
  const env = { META_SYSTEM_USER_TOKEN: "EAAsys" };
  await assert.rejects(connectSocial(env, fake([two()]).fetchImpl), /sees 2 Pages/);
  await assert.rejects(
    connectSocial({ ...env, FACEBOOK_PAGE_ID: "3" }, fake([two()]).fetchImpl),
    /no access to the Page/,
  );
  const a = await connectSocial({ ...env, FACEBOOK_PAGE_ID: "2" }, fake([two()]).fetchImpl);
  assert.equal(a?.facebook.token, "EAApage2");
});

test("a Page without Instagram, and a refused token, are told apart", async () => {
  const env = { META_SYSTEM_USER_TOKEN: "EAAsys" };
  const a = await connectSocial(env, fake([json({ data: [page("1")] })]).fetchImpl);
  assert.equal(a?.instagram, null);
  await assert.rejects(
    connectSocial(env, fake([json({ error: { message: "bad EAAsys", code: 190 } }, 400)]).fetchImpl),
    (e: Error) => /code 190/.test(e.message) && !e.message.includes("EAAsys"),
  );
});

test("a hand-made Page token still works, even if Instagram can't be looked up", async () => {
  const a = await connectSocial(
    { FACEBOOK_PAGE_ID: "5", FACEBOOK_PAGE_TOKEN: "EAAp" },
    fake([new TypeError("network")]).fetchImpl,
  );
  assert.equal(a?.facebook.pageId, "5");
  assert.equal(a?.instagram, null);
});

const ig = (answers: (Response | Error)[]) => {
  const f = fake(answers);
  const cfg: InstagramConfig = {
    igUserId: "77",
    token: "EAAp",
    graphVersion: "v25.0",
    pollMs: 0,
    fetchImpl: f.fetchImpl,
  };
  return { calls: f.calls, cfg };
};
const done = (id: string) => json({ id, status_code: "FINISHED" });

test("one image: container, wait until ready, publish, link", async () => {
  const g = ig([json({ id: "c" }), json({ id: "c", status_code: "IN_PROGRESS" }), done("c"), json({ id: "m" }), json({ id: "m", permalink: "https://www.instagram.com/p/a/" })]);
  const r = await publishToInstagram(g.cfg, { body: "Hi", link: "https://lead.test", imageUrls: ["https://i.test/1.jpg"] });
  assert.deepEqual(r, { ok: true, id: "m", url: "https://www.instagram.com/p/a/" });
  assert.deepEqual(g.calls.map((c) => `${c.method} ${c.path}`), ["POST 77/media", "GET c", "GET c", "POST 77/media_publish", "GET m"]);
  assert.equal(g.calls[0].fields.caption, "Hi\n\nhttps://lead.test");
  assert.equal(g.calls[3].fields.creation_id, "c");
});

test("several images: one carousel, in order, with the caption on the carousel", async () => {
  const g = ig([json({ id: "a" }), done("a"), json({ id: "b" }), done("b"), json({ id: "car" }), done("car"), json({ id: "m" }), json({ id: "m" })]);
  const r = await publishToInstagram(g.cfg, { body: "Hi", link: null, imageUrls: ["https://i.test/1.jpg", "https://i.test/2.jpg"] });
  assert.deepEqual(r, { ok: true, id: "m", url: null });
  assert.equal(g.calls[0].fields.is_carousel_item, "true");
  assert.equal(g.calls[0].fields.caption, undefined);
  assert.deepEqual([g.calls[4].fields.media_type, g.calls[4].fields.children, g.calls[4].fields.caption], ["CAROUSEL", "a,b", "Hi"]);
});

test("before publishing a busy Meta is retried; at publishing it never is", async () => {
  const post = { body: "x", link: null, imageUrls: ["https://i.test/1.jpg"] };
  let r = await publishToInstagram(ig([json({ error: { code: 4, message: "limit" } }, 400)]).cfg, post);
  assert.equal(!r.ok && r.retry, true);
  r = await publishToInstagram(ig([json({ id: "c" }), json({ id: "c", status_code: "ERROR" })]).cfg, post);
  assert.ok(!r.ok && !r.retry && /could not use an image/.test(r.error));
  r = await publishToInstagram(ig([json({ id: "c" }), done("c"), new TypeError("cut off")]).cfg, post);
  assert.ok(!r.ok && !r.retry && /may already be live/.test(r.error));
  // Published, but the link couldn't be read: still posted.
  r = await publishToInstagram(ig([json({ id: "c" }), done("c"), json({ id: "m" }), new TypeError("x")]).cfg, post);
  assert.deepEqual(r, { ok: true, id: "m", url: null });
});

test("what Instagram would refuse", () => {
  const jpg = ["image/jpeg"];
  assert.equal(instagramProblem("x", null, []), "ig_needs_image");
  assert.equal(instagramProblem("x", null, ["image/jpeg", "image/png"]), "ig_png");
  assert.equal(instagramProblem("x".repeat(2190), "https://lead.test", jpg), "ig_too_long");
  assert.equal(instagramProblem("#a ".repeat(31), null, jpg), "ig_hashtags");
  assert.equal(instagramProblem("#a ".repeat(30), null, jpg), null);
});

test("scheduling starts the social workflow only with the GitHub token, and never throws", async () => {
  const urls: string[] = [];
  const ok = async (u: string) => (urls.push(u), { status: 204 });
  assert.equal(await startSocialJob({}, ok), false);
  assert.equal(await startSocialJob({ JOB_TICK_GITHUB_TOKEN: "t" }, ok), true);
  assert.match(urls[0], /workflows\/social\.yml\/dispatches$/);
  assert.equal(urls.length, 1);
  assert.equal(await startSocialJob({ JOB_TICK_GITHUB_TOKEN: "t" }, async () => { throw new Error("down"); }), false);
});
