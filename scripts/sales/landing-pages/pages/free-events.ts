// Free event RSVP pages (Open Day, MU, free workshops), 11 Dec 2026. One-step
// funnels in the style of https://claude-auto.theleadapps.com/ whose form sends
// the RSVP straight to the CRM as a lead only (workshop form: no deal, no
// enrolment). Event details are PLACEHOLDERS ("TBC") until Shawn has them;
// drafts only, nothing is published by the SQL these produce.
import {
  C,
  h1,
  h2,
  icon,
  leadForm,
  one,
  p,
  pageOf,
  sec,
  type FunnelSpec,
} from "../kit.ts";
import { workshopFormName } from "../../../../lib/sales/sites/workshop-name.ts";
import { LEAD_LOGO } from "./shared.ts";

type Event = {
  slug: string;
  title: string; // the workshop form title; the dashboard groups on it
  date: string; // YYYY-MM-DD
  dateLine: string;
  lang: "en" | "zh";
  blurb: string;
  button: string;
  thanks: string;
};

const EN_THANKS =
  "Thank you! You are on the list. We will send the event details to your email and WhatsApp.";

const EVENTS: Event[] = [
  {
    slug: "open-day-2026-12-29",
    title: "LEAD Open Day",
    date: "2026-12-29",
    dateLine: "29 December 2026 | Time TBC | Venue TBC",
    lang: "en",
    blurb:
      "[TBC: one or two lines about what visitors will see and do at the Open Day.]",
    button: "RSVP Now",
    thanks: EN_THANKS,
  },
  {
    slug: "market-update-cn-2027-01-05",
    title: "LEAD 市场动态 MU",
    date: "2027-01-05",
    dateLine: "2027年1月5日 | 时间待定 | 地点待定",
    lang: "zh",
    blurb: "[待定：关于本场活动内容的一两句介绍。]",
    button: "立即报名",
    thanks: "谢谢！你已成功报名。我们会通过电邮和 WhatsApp 发送活动详情。",
  },
  {
    slug: "market-update-en-2027-01-07",
    title: "LEAD Market Update MU",
    date: "2027-01-07",
    dateLine: "7 January 2027 | Time TBC | Venue TBC",
    lang: "en",
    blurb: "[TBC: one or two lines about what the Market Update covers.]",
    button: "RSVP Now",
    thanks: EN_THANKS,
  },
  {
    slug: "ai-agents-workshop-cn-2027-01-16",
    title: "AI Agents 工作坊",
    date: "2027-01-16",
    dateLine: "2027年1月16日 | 时间待定 | 地点待定",
    lang: "zh",
    blurb: "[待定：关于本场工作坊内容的一两句介绍。]",
    button: "立即报名",
    thanks: "谢谢！你已成功报名。我们会通过电邮和 WhatsApp 发送活动详情。",
  },
];

function spec(e: Event): FunnelSpec {
  const zh = e.lang === "zh";
  const form = leadForm(
    {
      type: "workshop",
      formName: workshopFormName(e.title, e.date),
      workshop: { title: e.title, date: e.date, language: e.lang },
      fields: ["company", "jobTitle"],
      custom: [],
      createDeal: false,
      after: { kind: "message", text: e.thanks },
    },
    e.button,
  );
  // A free event has no HRDC question: keep only the language choice.
  const s = (form.props as { settings: { custom: { key: string }[] } })
    .settings;
  s.custom = s.custom.filter((c) => c.key !== "hrdc");

  const page = pageOf(
    sec(
      { name: "Event", bg: C.pale, pt: 40, pb: 56 },
      one(icon(LEAD_LOGO, "LEAD Logo", 48)),
      one(
        h1(e.title, { align: "center" }),
        h2(e.dateLine, {
          align: "center",
          size: { d: 22, m: 18 },
          weight: 600,
        }),
        p(e.blurb, { align: "center" }),
      ),
    ),
    sec(
      { name: "RSVP", bg: C.dark, pt: 48, pb: 56, width: "small" },
      one(
        h2(zh ? "免费报名" : "Reserve your free seat", {
          align: "center",
          color: C.white,
        }),
        form,
        p(
          zh
            ? '咨询: <a href="mailto:hi@thelead.io">hi@thelead.io</a>'
            : 'Questions: <a href="mailto:hi@thelead.io">hi@thelead.io</a>',
          { align: "center", color: "#e5e7eb" },
        ),
      ),
    ),
  );
  return {
    slug: e.slug,
    name: `${e.title} RSVP (${e.date})`,
    folder: "Free events",
    language: e.lang,
    basePath: `/programmes-events/${e.slug}`,
    source: ["https://claude-auto.theleadapps.com/ (design template)"],
    settings: {
      theme: {
        headFont: "Poppins",
        bodyFont: "Poppins",
        text: C.body,
        link: "#2563eb",
        bg: C.white,
      },
      pixels: {},
      capi: false,
      paymentMode: "live",
      seo: { title: `${e.title} | ${e.dateLine} | LEAD`, description: e.blurb },
    },
    steps: [
      {
        name: "RSVP page",
        kind: "page",
        path: `/programmes-events/${e.slug}`,
        page,
      },
    ],
    notes: [
      "Event time, venue, speaker and poster are placeholders (TBC) until confirmed.",
      "Free workshop RSVP: person + touchpoint only, no deal, no enrolment.",
    ],
  };
}

export const EVENT_SPECS: FunnelSpec[] = EVENTS.map(spec);
