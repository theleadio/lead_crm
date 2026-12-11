// AI 全栈开发认证课 (CN). The landing page is hand-built to match
// https://ai.thelead.io/cn/courses/ai-full-stack-building-certification as read
// on 3 Dec 2026. Checkout, thank-you page and settings come from the generic builder.
import { buildFunnel, loadPayments } from "../generic.ts";
import {
  btn,
  C,
  card,
  counter,
  embed,
  faq,
  fundingField,
  h2,
  h3,
  icon,
  img,
  leadForm,
  logos,
  M,
  nav,
  one,
  p,
  pageOf,
  row,
  sec,
  ul,
  type FunnelSpec,
} from "../kit.ts";
import { aboutLeadCn, header, trustedLogos } from "./shared.ts";

const PAY = "/cn/ai-full-stack-building-certification-payment-form";
const center = { align: "center" as const };
const signUp = () =>
  btn("立即报名", { url: PAY }, { sub: "名额有限 🚀", size: 20 });
const title = (t: string) => h2(t, { box: { mb: 12 } });

const hero = sec(
  { name: "Hero", pt: 16, pb: 56 },
  one(img(M("6af591729b3d448d8081bd9d.png"), "AI 全栈开发认证课")),
  one(
    h2("AI 全栈开发认证课<br>AI Full-Stack Building Certification", {
      size: { d: 48, m: 28 },
      box: { mt: 16 },
    }),
    h2("有了系统的想法，不必再等工程师排期。", { size: { d: 30, m: 22 } }),
    p(
      "两天动手实操，从设计、开发到部署，带你用 AI Vibe Coding 做出一套能上线的系统。从想法到可以实际使用的网站，过程以小时计算，不用等上几个星期。",
      { ...center, size: { d: 20, m: 16 }, color: C.ink },
    ),
    p("<b>上课时间：9:00am – 5:00pm（线下课）</b>", {
      ...center,
      size: { d: 20, m: 17 },
      color: C.ink,
      box: { mt: 16 },
    }),
    p(
      "<b>槟城 Penang</b>｜2026年12月14–15日（周一、周二）<br>📍 Vouk Hotel Suites｜英文班",
      { ...center, size: { d: 20, m: 16 }, color: C.ink },
    ),
    p("<b>新山 JB</b>｜2027年1月16–17日（周六、周日）<br>📍 场地待定｜中文班", {
      ...center,
      size: { d: 20, m: 16 },
      color: C.ink,
    }),
    p(
      "<b>吉隆坡 KL</b>｜2027年2月17–18日（周三、周四）<br>📍 AI365 Hub, Oval Damansara｜中文班",
      { ...center, size: { d: 20, m: 16 }, color: C.ink },
    ),
    signUp(),
  ),
);

const WHO: [string, string][] = [
  [
    "创业者与老板",
    "想做数码产品，却没有技术团队。找服务公司报价不低，等技术合伙人也不知道要等多久。上完这两天，你可以自己做出原型，让客户开始试用。",
  ],
  [
    "产品经理与业务主管",
    "你最清楚业务怎么运作，项目却常常卡在排不到工程师。课上会带你动手做内部工具、数据仪表板和应用，让产品进度掌握在自己手上。",
  ],
  [
    "营销、设计与运营人员",
    "你知道用户需要什么，也看得出工作流程哪里可以改进。课程会带你用 AI 从设计做到部署，把想法变成客户互动工具或数据追踪表。",
  ],
  [
    "上班族与专业人士",
    "想做实用的 AI 产品，又不打算花几年时间学写代码。课程会提供提示词、工具和工作流程，带你把想法做成一个可以打开的网址。",
  ],
];
const who = sec(
  { name: "这堂课适合谁", bg: C.pale },
  one(title("这堂课适合谁")),
  row(
    "2",
    [
      [img(M("6a36c1f11c5d711b35afdfc8.png"), "学员用笔记本电脑和平板做产品")],
      card([
        ul(
          WHO.map(([t, d]) => `<b>${t}</b><br>${d}`),
          { color: C.ink },
        ),
      ]),
    ],
    { valign: "center" },
  ),
);

const BUILD: [string, string, string][] = [
  [
    "💻",
    "从零开始做",
    "第一天，你会从空白页面开始制作仪表板，并接上真实数据库。没有现成模板可以套用，你会先设计画面，再用提示词生成初版，接着在下课前连上 Supabase。课程会留出时间让你亲手操作。",
  ],
  [
    "📱",
    "手机版也可以用",
    "你会制作适配手机屏幕的应用和内部工具，设定互动逻辑、接入 API，让产品可以实际使用。成果展示时，同学也能直接拿手机试一试。",
  ],
  [
    "📊",
    "完成线上部署",
    "你会学习使用 React 或 NuxtJS 等框架，把想法做成可以运行的系统；也会接触 API、域名注册、DNS 和 SSL 设置。平时向 IT 申请后可能要等几个月的内部系统，这次可以在周末亲手部署出来。",
  ],
];
const build = sec(
  { name: "动手做出来", anchor: "learn", bg: C.pale, pt: 0 },
  one(title("动手做出来，而不是只听讲")),
  row(
    "3",
    BUILD.map(([i, t, d]) =>
      card([p(i, { ...center, size: { d: 48 } }), h3(t), p(d)]),
    ),
  ),
);

const DAY1: [string, string][] = [
  [
    "AI Agentic Engineering 入门：",
    "了解 Vibe Coding 的基本思路、大语言模型（LLM）能做什么，以及如何选择合适的工具。",
  ],
  [
    "实战制作仪表板：",
    "制作一个连接数据库、能适应不同屏幕的仪表板，例如销售追踪表。",
  ],
  [
    "UI / UX 与数据库基础：",
    "用 AI 工具调整界面设计，学习 SQL，并把 Supabase 接成后台数据库。",
  ],
  [
    "内部小工具：",
    "开发处理特定任务的小工具，并制作一个供营销团队使用的客户互动工具。",
  ],
  [
    "手机版应用：",
    "用 Vibe Coding 以手机优先的方式开发应用，例如面向客户的询问表单。",
  ],
  ["互动小产品：", "为产品加入互动逻辑和游戏化机制。"],
];
const DAY2: [string, string][] = [
  [
    "认识开发框架：",
    "学习如何用 Vibe Coding 运用 NextJS、ReactJS 等生产级框架。",
  ],
  [
    "API、域名与正式上线：",
    "创建并测试 API，注册域名、设置 DNS 和 SSL，再把系统部署到正式环境。",
  ],
  [
    "进阶网格布局：",
    "学习 CSS Grid 和复杂内容版面的处理方式，并升级第一天做出的作品。",
  ],
  [
    "示范与教练指导：",
    "学习进阶内容，包括生成式视觉效果，以及 Three.js 3D 入门。",
  ],
  ["Hyperframe 界面：", "把多个系统整合到同一个界面中。"],
  ["成果展示：", "展示已经部署的系统，听取同学反馈和讲师点评。"],
];
const day = (t: string, items: [string, string][], bg: string) =>
  card(
    [
      h3(t),
      ul(
        items.map(([a, b]) => `<b>${a}</b>${b}`),
        { color: C.ink, size: { d: 15 } },
      ),
    ],
    bg,
  );
const agenda = sec(
  { name: "两天课程" },
  one(title("两天，从第一个作品到正式上线")),
  row("3", [
    day("第一天：巩固基础，做出第一个作品", DAY1, C.pale),
    [img(M("6a36bea70a683b64fe2d9153.png"), "两天做出的作品示意图")],
    day("第二天：把作品部署上线", DAY2, "#fef9c3"),
  ]),
);

const LEARN: [string, string, string][] = [
  [
    "69d3d28d5540c736d001087d.png",
    "把想法变成工具",
    "仅用提示词，把想法一步步做出来。借助 AI Vibe Coding 工具和集成开发环境，即使不手写代码，也能开发前端、后端和数据库。",
  ],
  [
    "69d3d338ab6eae3626766be1.png",
    "连接数据库和 API",
    "学习 SQL，把 Supabase 接成实时后台；再搭建和测试 API，让应用能处理真实数据、开放实际功能。",
  ],
  [
    "69d3d399fa2dde97427fdbe6.png",
    "使用常见开发框架",
    "接触 React、NuxtJS 等主流框架和 CSS Grid，制作能互动、适用于手机和电脑的应用。",
  ],
  [
    "69d3d33fbec7abdef1100ab3.png",
    "把系统部署上线",
    "注册域名、设置 DNS 和 SSL，再通过 Netlify 等托管服务部署系统。课程结束时，你做出的全栈系统会有自己的网址，并能在线运行。",
  ],
];
const learnCard = ([i, t, d]: [string, string, string]) =>
  card([icon(M(i), t, 64), h3(t, center), p(d, center)], C.pale);
const learn = sec(
  { name: "你会学到什么", width: "medium", pt: 16 },
  one(title("你会学到什么")),
  row("2", [learnCard(LEARN[0]), learnCard(LEARN[1])]),
  row("2", [learnCard(LEARN[2]), learnCard(LEARN[3])]),
);

const WORKS: [string, string, string, string][] = [
  [
    "https://autocare-seheduler-v2.netlify.app/",
    "AutoCare Scheduler",
    "🚗 Car Service Booking",
    "A car service booking and customer data collection system that automatically generates appointment confirmations, greatly reducing manual communication overhead.",
  ],
  [
    "https://rsvp-form-kenny.netlify.app/",
    "L'Ambroisie RSVP",
    "🍽️ Restaurant Reservation System",
    "A reservation and customer request management page that supports WhatsApp instant bookings, making it easy for restaurants to manage daily guests.",
  ],
  [
    "https://customteequoter.netlify.app/",
    "PrintPro Express",
    "👕 Custom Quote Tool",
    "An automated custom apparel quoting and ordering tool that quickly generates price proposals so customers get quotes instantly and businesses save time.",
  ],
  [
    "https://menu-decoder-nine.vercel.app/",
    "Menu Decoder",
    "📷 AI Menu Scanner",
    "An AI menu scanning and translation app — take a photo to understand dishes, so you never have to worry about unreadable menus when traveling abroad.",
  ],
];
const works = sec(
  { name: "学员作品", width: "medium", bg: C.pale },
  one(title("学员作品")),
  ...WORKS.map(([url, name, tag, desc], i) => {
    const demo = card([embed(url, `${name} live demo`, 320)], C.lilac, 12);
    const text = card([
      p(`0${i + 1}`, { size: { d: 13 } }),
      h3(name, { size: { d: 26, m: 22 } }),
      p(`<b>${tag}</b>`, { size: { d: 13 }, color: C.purple }),
      p(desc),
      p(`<a href="${url}">View Work →</a>`),
    ]);
    // SalesProcess alternates the sides. Not here: phones stack the columns, so
    // alternating would put two demo frames next to each other.
    return row("2", [demo, text], { gap: 0, valign: "center" });
  }),
);

const details = sec(
  { name: "课程详情", anchor: "details", width: "medium" },
  one(
    title("课程详情"),
    p(
      "<b>槟城 Penang</b>｜2026年12月14–15日（周一、周二）｜英文班<br>📍 Vouk Hotel Suites<br><br><b>新山 JB</b>｜2027年1月16–17日（周六、周日）｜中文班<br>📍 场地待定<br><br><b>吉隆坡 KL</b>｜2027年2月17–18日（周三、周四）｜中文班<br>📍 AI365 Hub, Oval Damansara<br><br><b>时间：</b>9:00am 至 5:00pm",
      {
        color: C.ink,
        box: { bg: C.pale, radius: 10, pt: 16, pb: 16, pl: 20, pr: 20 },
      },
    ),
  ),
  one(
    h2("主要使用工具", { box: { mt: 24, mb: 12 } }),
    logos(
      [
        ...[
          "69871c862dd985f908a5fec0",
          "69871c865f9399617eb27db8",
          "69871c860708e4c94840d09d",
        ].map(
          (id) =>
            `https://storage.googleapis.com/msgsndr/szVYTdKpbjBJvbLHEDmm/media/${id}.png`,
        ),
        "https://files.leadconnectorhq.com/file/6af402eebd36322ae2247d10/claude-logo.png",
      ],
      40,
      { marquee: true, speed: 30 },
    ),
  ),
);

const SEMINAR = [
  "两天线下密集培训",
  "完整课程资料、工具与模板",
  "结业证书",
  "课后三个月 WhatsApp 群，帮助解答疑惑",
  "可回来参加复习课",
];
const plan = (
  name: string,
  sub: string,
  price: string,
  sst: string,
  chip: string,
  items: string[],
  cta: ReturnType<typeof btn>,
) =>
  card([
    p("🚀", { size: { d: 40 } }),
    h3(name, { color: C.purple }),
    p(sub),
    p(`<b>${price}</b>　${sst}`, {
      color: C.ink,
      size: { d: 20, m: 18 },
      box: { bg: chip, radius: 10, pt: 8, pb: 8, pl: 14, pr: 14 },
    }),
    ul(items, { color: C.ink }),
    cta,
  ]);
const outline = { bg: "#ede9fe", fg: C.purple, size: 16, full: true };
const pricing = sec(
  { name: "报名方案", anchor: "pricing", bg: C.pale },
  one(title("选择适合你的报名方案")),
  row("3", [
    plan(
      "自费报名",
      "与 LEAD 一起，开启你的 AI 全栈开发之旅",
      "RM 3,200",
      "另加 8% SST",
      C.slate,
      SEMINAR,
      btn("立即报名", { url: PAY }, outline),
    ),
    plan(
      "HRDC 津贴报名",
      "用公司的 HRDC 津贴提升技能",
      "RM 3,500",
      "另加 8% SST",
      C.amber,
      SEMINAR,
      btn("填写表格", { form: true }, outline),
    ),
    plan(
      "认证课 + 一对一教练",
      "在个人化辅导下加速进步",
      "RM 9,250",
      "+8% SST",
      C.lilac,
      [
        "认证课的全部内容",
        "为你制定职业与 AI 技能发展路线图",
        "4 节 30 分钟的一对一教练课，由 Dr. Lau 刘哲涵博士或 Edmund 许哲东亲自带领",
        "一整年的实战落地指导",
      ],
      btn("电邮咨询", { url: "mailto:support@thelead.io" }, outline),
    ),
  ]),
  one(
    icon(
      "https://storage.googleapis.com/highlevel-backend.appspot.com/location/szVYTdKpbjBJvbLHEDmm/form/64TX22F0PcaWfJbOLBIJ/33b605a0-d161-4e57-be92-81e4ab442df7.png",
      "HRD Corp registered and claimable",
      72,
    ),
  ),
);

const faqs = sec(
  { name: "常见问题" },
  one(title("常见问题")),
  row("2", [
    [
      faq([
        [
          "我需要编程背景吗？",
          "不需要。该课程专为从未编写过代码的人设计。你将学习如何使用自然语言与 AI 协作来描述你想要构建的内容，AI 会承担技术实现。重要的是你有清晰的想法和愿意尝试的态度。",
        ],
        [
          "我需要带什么？",
          "请携带一台可上网的笔记本电脑（Mac 或 Windows）和充电器。我们会在研讨会前提供完整的工具清单，确保你的账户在第一天开始前已准备就绪。其余事项由我们安排。",
        ],
        [
          "研讨会结束后我会有可展示的真实项目吗？",
          "当然可以。你将带走多个已部署并在互联网上可访问的真实项目，拥有真实的网址。这些不是仅存在于本地的模型或练习，而是你亲自构建的可运行产品，可以从第二天起与雇主、客户或相关方分享。",
        ],
      ]),
    ],
    [
      faq([
        [
          "此课程可以通过 HRDC 报销吗？",
          '是的，本课程对于所有符合条件的马来西亚公司可 100% 申报 HRDC。我们会提供所有必要的文件。如需更多 HRDC 咨询，欢迎通过 WhatsApp 联系我们： <a href="https://wa.me/60182777989">+6018-2777 989</a>',
        ],
        [
          "会颁发证书吗？",
          "会的，评估将基于你在课堂中的参与度以及你在最终小组陈述中的贡献。",
        ],
        [
          "研讨会结束后有后续支持吗？",
          "会的。每位参与者在研讨会结束后可获得为期三个月的专属 WhatsApp 社区访问权限。你可以在社区中提问、验证想法、获得培训师和协助员的反馈，并与经历过同一课程的更多建设者一起学习。",
        ],
      ]),
    ],
  ]),
);

const trainer = (photo: string, name: string, paras: string[]) =>
  card([img(M(photo), name), h3(name), ...paras.map((t) => p(t))], C.card);
const trainers = sec(
  { name: "培训师", anchor: "trainers", width: "medium", bg: C.pale },
  one(title("LEAD 科技学院培训师")),
  row("2", [
    trainer("69b3b3d8277ba0de57c105d3.png", "刘哲涵博士 Dr. Lau Cher Han", [
      "本 AI 全栈开发认证课是由刘哲涵博士（AI工程师、首席数据科学家及LEAD 科技学院创始人）设计并主导。",
      "刘博士是深受欢迎的AI、数据科学与新兴技术培训师，拥有为OCBC Bank、TNB、Intel、IBM、Dell、PLUS、Shell及F&amp;N等机构与个人培训的丰富经验。",
      "仅在2025年，他就为200多家机构培训了超过1,200名专业人士，帮助他们采用AI技术并实施实际的自动化解决方案。",
      '了解更多关于刘哲涵博士的信息： <a href="https://www.linkedin.com/in/drhanlau/">LinkedIn</a> · <a href="https://www.facebook.com/drhanlau">Facebook</a>',
    ]),
    trainer("69b3b562bfc81f5e38dffbf9.png", "许哲东 Edmund Hee", [
      "Edmund 是一位兼具首席技术官（CTO）与数据科学家身份的专业人士，在 AirAsia 及多家科技创业公司拥有丰富经验。",
      "在 LEAD，他设计并提供实践导向的课程，包括 Data Science 360、AI Engineering、AI Automation 以及 AI Analytics Certification，与 Dr. Lau 共同授课。",
      "凭借企业与创业公司的丰富经验，Edmund 为每堂课带来实用的真实案例与见解。他曾为 JPAN Sabah、MaGIC、Hitachi 和 UTHM 等组织培训团队。",
      '了解更多关于 Edmund 的信息： <a href="https://www.linkedin.com/in/edmundhee/">LinkedIn</a>',
    ]),
  ]),
);

// SalesProcess shows one class photo here (not the shared slider), then the numbers.
const about = aboutLeadCn();
about.rows[0] = one(img(M("6a278f4e0de795fc1314d53a.jpeg"), "LEAD 课堂合照"));
about.rows.push(
  row("3", [
    card([counter(11, "年", "成立于2015年")], C.pale),
    card([counter(19, "K+", "累计学员总数")], C.pale),
    card([counter(720, "+", "服务客户遍及区域")], C.pale),
  ]),
);

const thanks = "谢谢你！课程协调员会通过 WhatsApp 联系你。";
const signUpForm = sec(
  { name: "登记表", anchor: "form", bg: C.yellow },
  row(
    "2",
    [
      card([
        h3("AI 全栈开发登记表", { size: { d: 24, m: 21 } }),
        p("提交表格后，课程协调员会通过 WhatsApp 联系你。"),
        leadForm(
          {
            type: "interest",
            formName: "AI 全栈开发登记表",
            fields: [],
            custom: [fundingField("zh")],
            createDeal: true,
            after: { kind: "message", text: thanks },
          },
          "提交",
        ),
        p(
          '课程咨询: <a href="mailto:hi@thelead.io">hi@thelead.io</a><br>企业培训: <a href="mailto:daphne@thelead.io">daphne@thelead.io</a>',
          { size: { d: 14 } },
        ),
      ]),
      [
        h2("两天，从想法开始，做出可以上线的 AI 产品。", { align: "left" }),
        p(
          "有了点子，却一直没开始？这两天就从实际操作开始，逐步把系统做出来并部署上线。离开教室时，你会带着一个已经在线运行的全栈应用。",
          { color: C.ink },
        ),
        p("<b>这两天你会亲手完成：</b>", { color: C.ink }),
        ul(
          [
            "仅用提示词，把想法一步步做出来。",
            "用 AI Vibe Coding 工具搭建前端、后端和数据库。",
            "连接 Supabase 等真实数据库，并编写 API 处理真实数据",
            "使用 Netlify 和自己的域名部署系统，让别人也能使用。",
            "向全班展示已经部署好的全栈系统。",
          ],
          { color: C.ink },
        ),
        p(
          "你会亲手走过 Vibe Coding 的开发流程，带走已部署的项目和结业证书，也会更清楚下一步可以怎么继续做。",
          { color: C.ink },
        ),
      ],
    ],
    { gap: 40 },
  ),
);

// nav, not rich-text links: rich text cannot be coloured, and blue on the dark band is hard to read.
const link = (label: string, href: string) =>
  nav([[label, href]], { align: "center", color: "#e5e7eb" });
const footer = sec(
  { name: "Footer", bg: C.dark, pt: 40, pb: 32 },
  row("3", [
    [icon(M("3bebc411-90cf-4b17-bd2b-74a3ba864993.png"), "LEAD", 72)],
    [
      h3("课程导航", { color: C.white, size: { d: 18 }, align: "center" }),
      ...(
        [
          ["AI 自动化", "ai-agentic-automation-certification"],
          ["AI 全栈开发", "ai-full-stack-building-certification"],
          ["AI 工程技术", "professional-ai-engineering-certification"],
          ["AI 数据分析", "ai-for-data-science"],
        ] as const
      ).map(([l, s]) =>
        link(
          l,
          `https://ai.thelead.io/${s.startsWith("ai-full") ? "cn" : "en"}/courses/${s}`,
        ),
      ),
    ],
    [
      h3("联系我们", { color: C.white, size: { d: 18 }, align: "center" }),
      link("hi@thelead.io", "mailto:hi@thelead.io"),
      link("+6017 376 7946", "https://wa.me/60173767946"),
    ],
  ]),
  one(
    p(
      "Copyright © 2015 - 2026.<br>UCAN Technologies Sdn Bhd (1207802-V).<br>All Rights Reserved.",
      { ...center, color: "#9ca3af", size: { d: 13 } },
    ),
  ),
);

const landing = pageOf(
  header([
    ["你将学到什么", "#learn"],
    ["课程详情", "#details"],
    ["讲师", "#trainers"],
    ["关于 LEAD", "#about"],
  ]),
  hero,
  who,
  build,
  agenda,
  learn,
  works,
  details,
  pricing,
  faqs,
  trainers,
  about,
  trustedLogos("zh"),
  signUpForm,
  footer,
);

// A trimmed trailing space in payments.txt would silently drop the intake with no class code yet.
if (loadPayments().get(PAY)?.intakes.length !== 3)
  throw new Error("ai-full-stack-cn: expected 3 intakes in payments.txt");

const base = buildFunnel(
  {
    hrdc: true,
    file: "ai-full-stack-cn",
    slug: "ai-full-stack-cn",
    name: "AI全栈开发认证课 (CN)",
    folder: "Certification",
    lang: "zh",
    basePath: "/cn/courses/ai-full-stack-building-certification",
    pay: PAY,
    chrome: false,
    notes: [],
  },
  loadPayments(),
);

export const spec: FunnelSpec = {
  ...base,
  steps: base.steps.map((s) =>
    s.kind === "page" ? { ...s, page: landing } : s,
  ),
  notes: [
    "The Kuala Lumpur Feb 2027 class has no class code yet: publishing stays blocked until it does.",
  ],
};
