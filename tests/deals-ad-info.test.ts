// What a deal says about the ad its lead came from: only what Meta told us.
import { test } from "node:test";
import assert from "node:assert/strict";
import { toDealAd } from "../lib/deals/ad-info.ts";

test("no source touchpoint shows nothing", () => {
  assert.equal(toDealAd({ ad_channel: null }), null);
});

test("a WhatsApp ad shows names, id and Meta's own link", () => {
  assert.deepEqual(
    toDealAd({
      ad_channel: "ctwa",
      ad_source: "facebook",
      ad_ref: "120200000000001",
      ad_url: "https://fb.me/abc123",
      ad_form: "wati-ctwa",
      ad_campaign_name: "Claude KL",
      adset_name: "Klang Valley",
      ad_name: "Video 2",
    }),
    {
      source: "WhatsApp ad",
      campaign: "Claude KL",
      adSet: "Klang Valley",
      ad: "Video 2",
      adId: "120200000000001",
      form: null,
      link: "https://fb.me/abc123",
    },
  );
});

test("a link that is not Meta's is not offered", () => {
  for (const ad_url of [
    "javascript:alert(1)",
    "https://evilfb.me/x",
    "http://fb.me/x",
    "not a url",
  ])
    assert.equal(toDealAd({ ad_channel: "ctwa", ad_url })?.link, null);
});

test("a lead form keeps its form name and Instagram", () => {
  const ad = toDealAd({
    ad_channel: "lead_form",
    ad_source: "instagram",
    ad_utm_campaign: "120200000000009",
    ad_form: "January intake",
  });
  assert.equal(ad?.source, "Meta lead form · Instagram");
  assert.equal(ad?.campaign, null); // a bare id is not a name
  assert.equal(ad?.form, "January intake");
});

test("a website form needs a Meta tag and a campaign or ad", () => {
  const web = { ad_channel: "web_form", ad_form: "register" };
  assert.equal(toDealAd({ ...web, ad_fbclid: true }), null);
  assert.equal(toDealAd({ ...web, ad_utm_campaign: "spring" }), null);
  assert.equal(
    toDealAd({ ...web, ad_source: "fb", ad_utm_campaign: "spring" })?.source,
    "Website form · Facebook",
  );
});

test("a normal post from the Social page is not shown as an ad; a real ad still is", () => {
  const web = {
    ad_channel: "web_form",
    ad_source: "facebook",
    ad_fbclid: true,
    ad_utm_medium: "social",
    ad_utm_campaign: "social-30dec-claude-ai-mastery-1a2b3c",
  };
  assert.equal(toDealAd(web), null);
  assert.ok(toDealAd({ ...web, ad_utm_medium: "paid" }));
  assert.ok(toDealAd({ ...web, ad_campaign_id: "120200000000009" }));
  assert.ok(toDealAd({ ...web, ad_ref: "120200000000001" }));
});
