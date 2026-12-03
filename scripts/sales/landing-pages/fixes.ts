// Corrections to the captured SalesProcess pages, from the project's page spec
// (3 Dec 2026). Applied to src/<slug>.json or .html as text, so a re-capture
// keeps them. "*" is every captured page.
type Fix = [string | RegExp, string];

const fixes: Record<string, Fix[]> = {
  "*": [
    [
      "/en/courses/ai-vibe-coding-certification",
      "/cn/courses/ai-full-stack-building-certification",
    ],
  ],
  "ai-for-data-science-en": [
    ["Reserve yout seats!", "Reserve your seats!"],
    ["can connects to", "can connect to"],
    ["contact us to for", "contact us for"],
    ["basics concepts", "basic concepts"],
  ],
  "claude-ai-mastery-en": [
    ["1 full days", "1 full day"],
    ["more than 15,000", "more than 19,000"],
    ["over 300 corporate", "over 720 corporate"],
  ],
  "aios-workshop-cn": [
    ["3 小时线上实战课", "3 小时线下实战课"],
    ["两小时先从基础开始", "3 小时的课先从基础开始"],
  ],
  // Both intakes in the title and the header line, as the course details show.
  "professional-ai-engineering-en": [
    [
      "27-28 Jan 2027 (Wed, Thurs) | 9AM - 5PM",
      "9-10 Dec 2026 & 27-28 Jan 2027 (Wed, Thurs) | 9AM - 5PM",
    ],
  ],
  // The 28 Nov cohort has passed.
  "ai-vibe-coding-cn-old": [
    // Pay on our own checkout, not the SalesProcess payment link.
    [
      "https://link.salesprocess.com/payment-link/69a6f098ecca3a9645ad1349",
      "/cn/ai-vibe-coding-certification-payment-form",
    ],
    // PLACEHOLDER until the HRDC form is provided.
    [
      /("text": )"填写表格",(\s*"sub": "",\s*"href": )""/g,
      '$1"HRDC 表格（链接待补）",$2"#"',
    ],
    [
      /("text": "发送邮件",\s*"sub": "",\s*"href": )""/g,
      '$1"mailto:hi@thelead.io"',
    ],
    // The first student demo site is gone (404): drop its card, renumber the rest.
    [/<!-- Card 1 -->[\s\S]*?(?=<!-- Card 2 -->)/g, ""],
    ...[2, 3, 4, 5].map((n): Fix => [
      `work-number\\">0${n}<`,
      `work-number\\">0${n - 1}<`,
    ]),
  ],
  // Pay buttons go to the checkout shared with the EN page.
  "claude-ai-mastery-cn": [
    // PLACEHOLDER until the HRDC form is provided.
    ['"更多资讯"', '"HRDC 表格（链接待补）"'],
    ["https://link.salesprocess.com/widget/form/YtjknDr0Dk6O7J2lYtuC", "#"],
    ["2026年 11月 28日 (六) | 9am - 5pm / ", ""],
    ['"href": ""', '"href": "/claude-ai-mastery-payment-form"'],
    ["超过 15,000 名", "超过 19,000 名"],
    ["超过15,000名", "超过19,000名"],
    ["超过 300 家", "超过 720 家"],
    ["超过300家", "超过720家"],
  ],
  // The English class pays on the shared checkout, not the old English-only form.
  "ai-agents-foundation-cn": [
    [
      "ai.thelead.io/ai-agents-foundation-form",
      "ai.thelead.io/cn/ai-agents-foundation-form",
    ],
  ],
  // One tab mechanism: the page script (which lacked a brace), not the inline handlers too.
  "ai-agents-foundation": [
    ["AI Full-Stack Bulding", "AI Full-Stack Building"],
    [
      ` onclick="var r=this.closest('.L');r.querySelectorAll('.tb').forEach(function(x){x.classList.remove('on')});r.querySelectorAll('.tp').forEach(function(x){x.classList.remove('on')});this.classList.add('on');r.querySelector('#'+this.dataset.p).classList.add('on')"`,
      "",
    ],
    ["go((i+1)%tb.length)},4000);for(", "go((i+1)%tb.length)},4000)}for("],
  ],
};

export const applyFixes = (slug: string, text: string): string =>
  [...fixes["*"], ...(fixes[slug] ?? [])].reduce(
    (t, [from, to]) => t.replaceAll(from, to),
    text,
  );
