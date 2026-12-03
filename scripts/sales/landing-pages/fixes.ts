// Corrections to the captured SalesProcess pages, from the project's page spec
// (3 Dec 2026). Applied to src/<slug>.json or .html as text, so a re-capture
// keeps them. "*" is every captured page.
const fixes = {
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
  [
    ...fixes["*"],
    ...((fixes as Record<string, string[][]>)[slug] ?? []),
  ].reduce((t, [from, to]) => t.replaceAll(from, to), text);
