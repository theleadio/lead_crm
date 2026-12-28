// The tracking tags on a social post's links: no database.
import test from "node:test";
import assert from "node:assert/strict";
import { isSocialPostTouch } from "../../lib/attribution/social-post.ts";
import {
  bioLink,
  handTags,
  hasOwnLink,
  postCampaign,
  taggedFor,
} from "../../lib/sales/social/links.ts";

const post = (body: string, link: string | null = null) => ({
  id: "1a2b3c4d-0000-4000-8000-000000000000",
  body,
  link,
  scheduledAt: new Date("2026-12-30T17:00:00Z"), // 31 Dec, 1 AM in Malaysia
});
const PAGE = "https://thelead.io/programmes-events/claude-ai-mastery/";
const NAME = "social-31dec-claude-ai-mastery-1a2b3c4d00";
const tag = (source: string) =>
  `utm_source=${source}&utm_medium=social&utm_campaign=${NAME}`;

test("the link is tagged with its channel, the day in Malaysia, the page and the post", () => {
  assert.equal(postCampaign(post("x", PAGE)), NAME);
  assert.equal(
    taggedFor(post("x", PAGE), "facebook").link,
    `${PAGE}?${tag("facebook")}`,
  );
  assert.equal(
    taggedFor(post("x", PAGE), "linkedin").link,
    `${PAGE}?${tag("linkedin")}`,
  );
});

test("links in the words are tagged too, without the punctuation after them", () => {
  const { body } = taggedFor(
    post(`Join: ${PAGE}. 报名：${PAGE}，谢谢`),
    "facebook",
  );
  assert.equal(
    body,
    `Join: ${PAGE}?${tag("facebook")}. 报名：${PAGE}?${tag("facebook")}，谢谢`,
  );
});

test("a query and a #part are kept", () => {
  assert.equal(
    taggedFor(post("", `${PAGE}?pax=2#pricing`), "facebook").link,
    `${PAGE}?pax=2&${tag("facebook")}#pricing`,
  );
});

test("a hand-typed tag, and other sites, are left exactly as they are", () => {
  for (const l of [
    `${PAGE}?utm_source=facebook&utm_medium=social&utm_campaign=social-29dec-claude`,
    `${PAGE}?utm_campaign=x`,
    "https://wa.me/60174508388",
    "https://notthelead.io/a",
    "https://thelead.io.evil.com/a",
    "https://crm.thelead.io/people",
  ]) {
    assert.equal(taggedFor(post(l, l), "facebook").link, l);
    assert.equal(taggedFor(post(l, l), "facebook").body, l);
  }
});

test("Instagram captions stay clean; the bio link is tagged instagram", () => {
  const p = post(`See ${PAGE}`, PAGE);
  assert.deepEqual(taggedFor(p, "instagram"), { body: p.body, link: p.link });
  assert.equal(bioLink(p), `${PAGE}?${tag("instagram")}`);
  assert.equal(bioLink(post("no link")), null);
  assert.equal(hasOwnLink(post("no link")), false);
});

test("hand-typed tags are read back for counting", () => {
  assert.deepEqual(
    handTags(
      post(
        "",
        `${PAGE}?utm_source=Facebook&utm_medium=social&utm_campaign=Social-29dec-Claude`,
      ),
    ),
    [
      {
        campaign: "social-29dec-claude",
        medium: "social",
        source: "facebook",
      },
    ],
  );
  assert.deepEqual(handTags(post("", PAGE)), []);
});

test("only a social- campaign with medium social and no ad id is a normal post", () => {
  const t = { utmMedium: "social", utmCampaign: NAME };
  assert.equal(isSocialPostTouch(t), true);
  assert.equal(isSocialPostTouch({ ...t, utmMedium: "Social " }), true);
  assert.equal(isSocialPostTouch({ ...t, utmMedium: "paid" }), false);
  assert.equal(isSocialPostTouch({ ...t, utmMedium: null }), false);
  assert.equal(isSocialPostTouch({ ...t, utmCampaign: "January" }), false);
  assert.equal(isSocialPostTouch({ ...t, utmCampaignId: "1202" }), false);
  assert.equal(isSocialPostTouch({ ...t, utmAdId: "1202" }), false);
  assert.equal(
    isSocialPostTouch({ ...t, utmContent: "120200000000001" }),
    false,
  );
  assert.equal(isSocialPostTouch({ ...t, utmTerm: "120200000000001" }), false);
});
