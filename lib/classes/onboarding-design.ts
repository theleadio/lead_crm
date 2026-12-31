// The designed onboarding emails (Shawn, 31 Dec: every class looks the same and
// uses the CRM's fields, never typed-in dates or names). Email 1 goes when the
// seat is confirmed; the second is the gentle reminder 3 days before. Pure text:
// onboarding-text.ts fills the {{fields}} and refuses anything left in [[ ]].
import type { ClassFacts, Lang, Wording } from "./onboarding-text.ts";

// When a confirmation says the onboarding email comes: in good time, together
// with it (a seat bought inside the last 3 days), or by hand.
export type Arrival = "later" | "now" | "soon";

// What differs by course or venue and has no field.
export type Parts = {
  banner: { src: string; alt: string } | null;
  maps: [label: string, href: string][];
  // Steps to do before class, after the WhatsApp group and Learning Portal.
  steps: [title: string, html: string][];
  whatsapp: string;
  portal: string;
  // Extra lines: parking and directions, what to bring, meals.
  parking: string[];
  bring: string[];
  meals: string[];
  sign: string;
};

export function blanks(lang: Lang): Parts {
  const zh = lang === "zh";
  return {
    banner: null,
    maps: [
      ["🚙 Waze", "[[Waze link]]"],
      ["🗺️ Google Maps", "[[Google Maps link]]"],
    ],
    whatsapp: "{{whatsapp}}",
    portal: "{{portal}}",
    steps: [
      zh
        ? ["课前准备", "[[课前要安装的软件、要注册的账号]]"]
        : [
            "Set up before class",
            "[[Software to install and accounts to sign up for]]",
          ],
    ],
    parking: [zh ? "[[停车与路线]]" : "[[Parking and directions]]"],
    bring: zh
      ? ["笔记本电脑和充电器", "课室冷气较强，可以带件外套"]
      : [
          "Your laptop and charger",
          "The room can get chilly, so feel free to bring a jacket",
        ],
    meals: [zh ? "[[午餐与茶点安排]]" : "[[Lunch and refreshments]]"],
    sign: zh ? "LEAD 团队" : "Team LEAD",
  };
}

const P = 'style="margin:0 0 12px"';
const HR = '<hr style="border:0;border-top:1px solid #e4e4e0;margin:26px 0">';
const label = (t: string) =>
  `<p style="font-size:13px;font-weight:700;letter-spacing:.12em;color:#757575;margin:0 0 6px">${t}</p>`;
const head = (t: string, extra = "") =>
  `<h2 style="font-size:16px;line-height:1.4;color:#1a1a1a;margin:0 0 8px${extra}">${t}</h2>`;
const button = (href: string, text: string, dark = false) =>
  `<a href="${href}" style="display:inline-block;border:1.5px solid #1a1a1a;border-radius:99px;padding:8px 18px;font-size:14px;font-weight:700;text-decoration:none;margin:0 6px 7px 0;${dark ? "background:#1a1a1a;color:#ffffff" : "color:#1a1a1a"}">${text}</a>`;
const list = (items: string[]) =>
  `<ul style="margin:0;padding-left:18px">${items.map((i) => `<li style="margin:3px 0">${i}</li>`).join("")}</ul>`;

export function designed(
  lang: Lang,
  slot: "first" | "second",
  parts: Parts,
  online = false,
): Wording {
  const zh = lang === "zh";
  const first = slot === "first";
  const t = (en: string, cn: string) => (zh ? cn : en);
  const subject = first
    ? t(
        "Before your class: {{course}}, {{date}}",
        "上课须知：{{course}}，{{date}}",
      )
    : t(
        "Reminder: {{course}} is on {{date}}",
        "上课提醒：{{course}}，{{date}}",
      );
  const course = '<b style="color:#1a1a1a">{{course}}</b>';
  const intro = first
    ? t(
        `Thank you for registering for ${course}. Here is what you need to know before the class.`,
        `感谢您报名 ${course}。以下是上课前需要知道的事项。`,
      )
    : t(
        `A gentle reminder that ${course} is coming up on {{date}}. Here is a quick check before you come.`,
        `温馨提醒，${course} 将在 {{date}} 开课。来上课前，请快速检查以下事项。`,
      );
  const steps: [string, string][] = [
    [
      t("Join our WhatsApp group", "加入 WhatsApp 群组"),
      `<p ${P}>${t("Join us here before class to stay in the loop.", "上课前请先加入，随时掌握最新消息。")}</p>${button(parts.whatsapp, t("Join WhatsApp Group", "加入 WhatsApp 群组"), true)}`,
    ],
    [
      t("Join our Learning Portal", "加入学习平台 Learning Portal"),
      `<p ${P}>${t("Sign in or create your AI365 account with your registered email. All class guides are there.", "请用报名时的电邮登录或注册 AI365 账号，课堂指南都在里面。")}</p>${button(parts.portal, t("Join Learning Portal", "进入学习平台"), true)}`,
    ],
    ...parts.steps.map(([title, html]): [string, string] => [
      title,
      `<p ${P}>${html}</p>`,
    ]),
  ];
  const when = `${label(t("DATE &amp; TIME", "日期与时间"))}<div style="color:#1a1a1a">{{date}}<br>{{time}}</div>${HR}`;
  const where = online
    ? `${label(t("JOIN ONLINE", "线上上课"))}${button("{{link}}", t("Joining link", "上课链接"), true)}`
    : `${label(t("VENUE", "地点"))}<p style="margin:0 0 12px;color:#1a1a1a">{{venue}}</p>${parts.maps.map(([text, href]) => button(href, text)).join("")}`;
  const ready = `<div style="border:1.5px solid #1a1a1a;padding:22px 24px;margin:30px 0;font-size:15px;background:#eef8f1">${label(t("BEFORE CLASS", "课前准备"))}${steps.map(([title, html], i) => head(`${i + 1}.&nbsp; ${title}`, i ? ";margin-top:28px" : "") + html).join("")}</div>`;
  const section = (title: string, items: string[]) =>
    items.length ? `${head(title)}${list(items)}${HR}` : "";
  const extra = [
    online
      ? ""
      : section(
          t("🚗&nbsp; Parking &amp; Directions", "🚗&nbsp; 停车与路线"),
          parts.parking,
        ),
    section(
      t("💻&nbsp; What to Bring", "💻&nbsp; 记得携带"),
      online
        ? [t("A computer and a stable internet connection", "电脑与稳定的网络")]
        : parts.bring,
    ),
    online
      ? ""
      : section(
          t("☕&nbsp; Meals &amp; Refreshments", "☕&nbsp; 餐饮"),
          parts.meals,
        ),
  ].join("");
  const banner = parts.banner
    ? `<img alt="${parts.banner.alt}" src="${parts.banner.src}" style="display:block;width:100%;height:auto">`
    : "";
  const body = `<!DOCTYPE html>
<html lang="${zh ? "zh-CN" : "en"}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<style>@media(max-width:480px){.in{padding:28px 20px 32px!important}}</style></head>
<body style="margin:0;background:#efefed;color:#4a4a4a;font:16px/1.65 'Helvetica Neue',Helvetica,Arial,sans-serif;padding:24px 12px 48px">
<div style="max-width:580px;margin:0 auto;background:#fafaf8;border-radius:12px;overflow:hidden;overflow-wrap:anywhere">${banner}<div class="in" style="padding:40px 48px 48px">
${label(first ? t("COURSE INFORMATION", "课程须知") : t("CLASS REMINDER", "上课提醒"))}
<h1 style="font-size:25px;line-height:1.3;color:#1a1a1a;margin:14px 0 12px">${t("Hi {{name}} 👋", "{{name}}，您好 👋")}</h1>
<p ${P}>${intro}</p>${HR}
${when}
${where}
${ready}
${extra}
<p ${P}>${t("If you have any questions, just reply to this email or drop them in the WhatsApp group. See you on {{date}}!", "如有任何问题，直接回复这封邮件，或在 WhatsApp 群里提出。{{date}} 课堂见！")}</p>
<p style="margin:24px 0 0"><b style="color:#1a1a1a">${parts.sign}</b>${parts.sign.includes("LEAD") ? "" : "<br>LEAD"}</p>
</div></div></body></html>`;
  return { subject, body };
}

// The confirmation that goes right after a seat is confirmed: one email for
// both languages, after the SalesProcess order confirmation (Shawn, 31 Dec),
// with the class filled in. It never says money was received: HRD Corp, free
// and staff-added seats get it too. A detail the class doesn't have is left out.
export function confirmation(
  c: ClassFacts,
  arrives: Arrival = "later",
): Wording {
  const [en, zh] = {
    later: [
      "Onboarding details will be emailed 2–3 days before the programme. Please look out for that email.",
      "课程开始前 2–3 天将通过邮件发送报到详情，请留意查收。",
    ],
    now: [
      "Your class is very soon, so your onboarding details are on the way in a separate email. Please look out for it.",
      "课程快开始了，报到详情会另一封邮件发给您，请留意查收。",
    ],
    soon: [
      "Your class is very soon. We will email your onboarding details before the programme.",
      "课程快开始了，我们会在开课前通过邮件发送报到详情。",
    ],
  }[arrives];
  const known = (v: string | null) =>
    Boolean(v?.trim()) && !/^tbc$/i.test(v!.trim());
  const rows: [string, string][] = [
    ["Programme 课程", "{{course}}"],
    ["Date 日期", "{{date}}"],
  ];
  if (c.startTime) rows.push(["Time 时间", "{{time}}"]);
  if (c.mode !== "online" && (known(c.venueName) || known(c.venueAddress)))
    rows.push(["Venue 地点", "{{venue}}"]);
  if (c.mode !== "in_person" && c.onlineUrl?.trim())
    rows.push(["Joining link 上课链接", '<a href="{{link}}">{{link}}</a>']);
  const p = (html: string) => `<p style="margin:0 0 14px">${html}</p>`;
  const body = `<!DOCTYPE html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;background:#EAF0F6;font:14px/1.5 Arial,Helvetica,sans-serif;color:#000000;padding:20px 8px">
<div style="max-width:650px;margin:0 auto;background:#ffffff;padding:24px 24px 20px;overflow-wrap:anywhere">
<p style="margin:0 0 18px;text-align:center"><img src="https://crm.thelead.io/brand/lead-logo-email.png" width="131" alt="LEAD"></p>
<h1 style="margin:0;text-align:center;font-size:22px;line-height:1.5">Thank you for registering!</h1>
<p style="margin:0 0 24px;text-align:center;font-size:16px">谢谢！您的名额已确认。</p>
${p("Hi {{name}},<br>{{name}}，您好！")}
${p("Thank you for registering LEAD's programme. We're excited to have you onboard!<br>感谢您报名 LEAD 的课程 / 活动。我们非常期待您的参与，并期待与您一同学习成长。")}
<div style="margin:0 0 18px;padding:14px 16px;background:#EAF0F6;border-radius:8px">${rows.map(([k, v]) => `<div style="margin:0 0 6px"><span style="color:#555555;font-size:12px">${k}</span><br><b>${v}</b></div>`).join("")}</div>
${p(`<b>Remarks:</b><br>1. ${en}<br>2. Enrolments are non-refundable, but transferrable if you can't attend.`)}
${p(`<b>备注：</b><br>1. ${zh}<br>2. 报名不可退款，但若无法出席可转让名额。`)}
${p('For enquiries, feel free to reach us at <a href="mailto:hi@thelead.io" style="color:#000000;font-weight:700">hi@thelead.io</a>.<br>如有任何问题，欢迎电邮至 hi@thelead.io。')}
<p style="margin:0">Regards,<br>Team LEAD</p>
</div></body></html>`;
  return { subject: "Thank you! Your seat is confirmed.", body };
}
