// Turns a captured SalesProcess page (src/<slug>.json, made by capture/extract.js)
// into editor page-tree sections: same sections, columns, cards, sizes and
// colours. The editor has no nested rows, so a card's inner rows are stacked.
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  btn,
  C,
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
  nav,
  one,
  p,
  pageOf,
  row,
  sec,
  slider,
  ul,
  type ColSpec,
  type FunnelSpec,
} from "./kit.ts";
import { LEAD_LOGO } from "./pages/shared.ts";
import { applyFixes } from "./fixes.ts";
import type { Element, Section } from "../../../lib/sales/sites/tree.ts";

type Box = {
  color?: string;
  image?: string;
  border?: boolean;
  borderColor?: string;
  radius?: number;
};
type Style = { size: number; weight: number; color: string; align: string };
type Node = {
  kind: string;
  id?: string;
  box?: Box;
  device?: "desktop" | "mobile";
  width?: number;
  height?: number;
  cols?: Node[];
  children?: Node[];
  rows?: Node[];
  html?: string;
  style?: Style;
  items?: unknown[];
  src?: string;
  alt?: string;
  text?: string;
  sub?: string;
  href?: string;
  bg?: string;
  fg?: string;
  size?: number;
  align?: string;
  imgs?: string[];
  iframes?: string[];
  links?: [string, string][];
  labels?: string[];
  button?: string;
  title?: string;
  added?: boolean;
  iframe?: string;
};
export type Capture = {
  url: string;
  title: string;
  description: string;
  image: string;
  sections: (Node & { id: string; width: number })[];
};

const SRC = join(dirname(fileURLToPath(import.meta.url)), "src");
// A page with no enquiry form of its own, whose HRDC button needs one. It goes
// above the footer.
const ADDED_FORMS: Record<string, string> = {
  "claude-ai-mastery-cn": "Claude AI 实战课登记表",
  "claude-ai-mastery-en": "Claude AI Mastery: Register Your Interest",
  "ai-vibe-coding-cn-kl": "AI Vibe Coding 实战课登记表",
  "ai-vibe-coding-cn-jb": "AI Vibe Coding 实战课登记表（新山）",
};
const formSection = (title: string) => ({
  id: "enquiry",
  box: {},
  width: 600,
  rows: [
    {
      kind: "row",
      box: {},
      cols: [
        {
          kind: "col",
          width: 600,
          box: {},
          children: [
            {
              kind: "heading",
              id: "heading-enquiry",
              box: {},
              html: `<b>${title}</b>`,
              style: { size: 24, weight: 700, align: "center" },
            },
            {
              kind: "form",
              // Linked to by anchor only: other buttons keep their targets.
              added: true,
              id: "form-enquiry",
              box: {},
              title,
              button: /[\u4e00-\u9fff]/.test(title) ? "提交" : "Submit",
            },
          ],
        },
      ],
    },
  ],
});

export const loadCapture = (slug: string): Capture | null => {
  const f = join(SRC, `${slug}.json`);
  if (!existsSync(f)) return null;
  const cap = JSON.parse(applyFixes(slug, readFileSync(f, "utf8"))) as Capture;
  const form = ADDED_FORMS[slug];
  if (form)
    cap.sections.splice(
      -1,
      0,
      formSection(form) as Capture["sections"][number],
    );
  return cap;
};

export type Opts = {
  lang: "en" | "zh";
  pay?: string;
  thanks: string;
  notes: string[];
  // Custom-code blocks kept as written, by block id.
  blocks?: Record<string, string>;
};

// Brightness of an rgb() colour as it looks over white; unknown counts as white.
const light = (c?: string) => {
  const hex = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(c ?? "");
  const m = hex
    ? ["", ...hex.slice(1).map((x) => String(parseInt(x, 16)))]
    : /rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?/.exec(c ?? "");
  if (!m) return 255;
  const a = m[4] === undefined ? 1 : Number(m[4]);
  return (
    (0.299 * Number(m[1]) + 0.587 * Number(m[2]) + 0.114 * Number(m[3])) * a +
    255 * (1 - a)
  );
};
const isWhite = (c?: string) => !c || light(c) > 252;
const align = (a?: string) =>
  a === "center" ? "center" : a === "right" || a === "end" ? "right" : "left";
const anchorOf = (id: string) =>
  `s-${id.toLowerCase().replace(/[^a-z0-9-]/g, "-")}`.slice(0, 40);
const https = (u?: string) => (u && /^https:\/\//.test(u) ? u : "");
const size = (d: number) => ({
  d,
  m: d > 22 ? Math.max(20, Math.round(d * 0.62)) : d,
});
const path = (u: string) => u.replace(/^https:\/\/ai\.thelead\.io(?=\/)/, "");

type Ctx = Opts & {
  anchors: Set<string>;
  dark: boolean;
  hasForm: boolean;
  top: boolean;
};

// "#section-abc" on GoHighLevel pages, plain "#pricing" in hand-written blocks.
const SECTION_LINK = /#(?:section-)?([\w-]+)$/;

function linkTo(href: string, c: Ctx) {
  const section = SECTION_LINK.exec(href);
  if (section && c.anchors.has(section[1]))
    return { url: `#${anchorOf(section[1])}` };
  if (/^(https:|mailto:|tel:)/.test(href)) return { url: path(href) };
  if (href.startsWith("/")) return { url: href };
  // No link: SalesProcess opens a popup or scrolls to the form.
  if (c.hasForm) return { form: true as const };
  if (c.pay) return { url: c.pay };
  c.notes.push("A button had no link on SalesProcess; it points nowhere.");
  return { url: "#" };
}

// "🌐 Live Site / 01 / Title / Tag / Description / View Work", once per demo.
function works(n: Node, c: Ctx): Element[] | null {
  const lines = (n.text ?? "")
    .split("\n")
    .map((x) => x.trim())
    .filter(Boolean);
  const out: Element[] = [];
  let i = 0;
  for (const url of (n.iframes ?? []).filter(https)) {
    const at = lines.findIndex((x, j) => j >= i && /^\d{2}$/.test(x));
    if (at < 0) return null;
    const [num, title, tag, desc] = lines.slice(at, at + 4);
    i = at + 4;
    out.push(
      embed(url, `${title} live demo`, 320, { box: { mt: 16 } }),
      p(`${num}　<b>${tag ?? ""}</b>`, { size: { d: 13 }, color: C.purple }),
      h3(title ?? "", {
        size: { d: 24, m: 21 },
        color: c.dark ? C.white : C.ink,
      }),
      p(`${desc ?? ""}<br><a href="${url}">View Work →</a>`),
    );
  }
  return out.length ? out : null;
}

// A block's own code, in a frame as tall as its content. Fonts one SalesProcess
// block loads for the whole page are loaded in every frame that uses them.
const POPPINS =
  "<style>@import url('https://fonts.googleapis.com/css2?family=Poppins:wght@400;500;600;700;800&display=swap');</style>";
function ownCode(code: string, title: string): Element {
  const html =
    code.includes("Poppins") && !code.includes("@import")
      ? POPPINS + code
      : code;
  return {
    ...embed("", title),
    props: { mode: "html", url: "", html, height: 480, title, auto: true },
  };
}

function element(n: Node, c: Ctx): Element[] {
  const own = c.blocks?.[n.id ?? ""];
  if (own) return [ownCode(own, "Page section")];
  const st = n.style;
  const text = () => ({
    size: size(st!.size),
    weight: st!.weight,
    align: align(st!.align) as "left",
    color: st!.color,
  });
  switch (n.kind) {
    case "heading":
    case "sub-heading":
    case "paragraph":
    case "rich-text": {
      const html = n.html!;
      // Link-only lines on a dark band: rich text cannot be coloured, the menu element can.
      const parts = html
        .split(/<br>/)
        .map((x) => x.trim())
        .filter(Boolean);
      const links = parts.map((x) =>
        /^(?:<[biu]>)*<a href="([^"]+)">(?:<[biu]>)*([^<]+)(?:<\/[biu]>)*<\/a>(?:<\/[biu]>)*$/.exec(
          x,
        ),
      );
      if (c.dark && links.every(Boolean))
        return links.map((m) =>
          nav([[m![2].replace(/&amp;/g, "&"), path(m![1])]], {
            align: align(st!.align) as "left",
            color: st!.color,
          }),
        );
      // A rich-text block mixes headings and body text; its first size is not the rest's.
      if (n.kind === "rich-text")
        return [
          p(html.slice(0, 5000), {
            color: st!.color,
            align: align(st!.align) as "left",
          }),
        ];
      const make =
        n.kind === "heading" ? h2 : n.kind === "sub-heading" ? h3 : p;
      return [make(html.slice(0, 5000), text())];
    }
    case "bullet-list":
      return (n.items as string[]).length
        ? [ul(n.items as string[], { size: size(st!.size), color: st!.color })]
        : [];
    case "image": {
      if (!https(n.src)) return [];
      if (n.width! < 40 && n.height! > 60) return []; // thin vertical separators
      return n.width! <= 250
        ? [icon(n.src!, n.alt ?? "", Math.max(24, Math.min(n.height!, 200)))]
        : [img(n.src!, n.alt ?? "")];
    }
    case "button": {
      if (!n.text) return [];
      return [
        btn(n.text.slice(0, 200), linkTo(n.href ?? "", c), {
          sub: n.sub ?? "",
          bg: n.bg || C.yellow,
          fg: n.fg || C.ink,
          size: n.size || 18,
          align: align(n.align) as "left",
        }),
      ];
    }
    case "faq":
      if (!(n.items as unknown[]).length) {
        c.notes.push("An FAQ block could not be read.");
        return [];
      }
      return [faq(n.items as [string, string][])];
    case "form": {
      if (n.iframe) {
        c.notes.push(
          `An embedded form or calendar was not copied: ${n.iframe}`,
        );
        return [];
      }
      const labels = (n.labels ?? []).join(" ");
      const funding = /HRDC|自费|Self[- ]?fund/i.test(labels);
      const company = (n.labels ?? []).some((l) => /^(company|公司)/i.test(l));
      const title =
        n.title || (c.lang === "zh" ? "登记表" : "Register Your Interest");
      return [
        leadForm(
          {
            type: "interest",
            formName: title,
            fields: company ? ["company"] : [],
            ...(funding ? { custom: [fundingField(c.lang)] } : {}),
            createDeal: true,
            after: { kind: "message", text: c.thanks },
          },
          n.button || (c.lang === "zh" ? "提交" : "Submit"),
        ),
      ];
    }
    case "number-counter": {
      const [value = "", ...label] = (n.text ?? "").split("\n");
      // SalesProcess counts up from zero, so a capture catches any number on the
      // way. These are the confirmed figures.
      const known = (
        [
          [/Founded|成立/, 11, value.includes("年") ? "年" : " yrs"],
          [/Students|学员/, 19, ",000+"],
          [/Clients|客户/, 720, "+"],
        ] as const
      ).find(([name]) => name.test(label.join(" ")));
      if (known)
        return [
          counter(known[1], known[2], label.join(" "), {
            color: c.dark ? C.white : C.ink,
          }),
        ];
      const m = /^(\D*?)([\d,]+)(.*)$/.exec(value.trim());
      return m
        ? [
            counter(Number(m[2].replace(/,/g, "")), m[3], label.join(" "), {
              color: c.dark ? C.white : C.ink,
            }),
          ]
        : [];
    }
    case "logo-showcase":
      return n.imgs?.length
        ? [logos(n.imgs.filter(https), 48, { marquee: true, speed: 60 })]
        : [];
    case "image-slider":
      return n.imgs?.length ? [slider(n.imgs.filter(https))] : [];
    case "social-icons": {
      const links = (n.links ?? []).filter(([, u]) => https(u));
      return links.length
        ? [
            p(
              links
                .map(
                  ([t, u]) =>
                    `<a href="${u}">${t || new URL(u).hostname.replace("www.", "")}</a>`,
                )
                .join(" · "),
            ),
          ]
        : [];
    }
    case "svg":
    case "divider":
    case "nav-menu": // the header draws it
      return [];
    default: {
      if (n.iframes?.length) {
        const w = works(n, c);
        if (w) return w;
        return n.iframes
          .filter(https)
          .map((u) => embed(u, "Embedded page", 420));
      }
      if ((n.imgs?.length ?? 0) >= 3)
        return [logos(n.imgs!.filter(https), 48, { marquee: true, speed: 60 })];
      if (n.text)
        return [
          p(
            n.text
              .replace(/&/g, "&amp;")
              .replace(/</g, "&lt;")
              .replace(/\n/g, "<br>")
              .slice(0, 5000),
            { color: c.dark ? C.white : C.ink },
          ),
        ];
      if (n.imgs?.length) return n.imgs.filter(https).map((u) => img(u, ""));
      c.notes.push(`Not copied: a ${n.kind} block.`);
      return [];
    }
  }
}

// Everything below a column, in reading order. Phone-only copies are dropped.
function flat(n: Node, c: Ctx): Element[] {
  if (n.device === "mobile") return [];
  if (n.kind === "row") {
    const parts = n.cols!.map((x) => flat(x, c));
    // A hand-written top menu: four or more short labels side by side.
    const labels = parts.flatMap((x) =>
      x.length === 1 && x[0].type === "para"
        ? [String((x[0].props as { text: string }).text)]
        : [],
    );
    if (c.top && labels.length >= 4 && labels.every((x) => x.length < 24))
      return [
        nav(labels.map((x) => [x, "#"])),
        ...parts.flat().filter((e) => e.type === "button"),
      ];
    return parts.flat();
  }
  if (n.kind === "col") {
    const els = n.children!.flatMap((x) => flat(x, c));
    // SalesProcess often makes one list per bullet; join them.
    return els.reduce<Element[]>((out, e) => {
      const last = out[out.length - 1];
      if (e.type === "faq" && last?.type === "faq")
        (last.props as { items: unknown[] }).items.push(
          ...(e.props as { items: unknown[] }).items,
        );
      else if (e.type === "list" && last?.type === "list")
        (last.props as { items: string[] }).items.push(
          ...(e.props as { items: string[] }).items,
        );
      else out.push(e);
      return out;
    }, []);
  }
  return element(n, c);
}

const hasRow = (n: Node): boolean =>
  !!n.children?.some((x) => x.kind === "row");

function cardOf(
  col: Node,
  els: Element[],
  sectionBg: string | undefined,
): ColSpec {
  const box = col.box ?? {};
  const form = els.some((e) => e.type === "form");
  let bg = box.color && !isWhite(box.color) ? box.color : "";
  // The editor has no borders: a bordered or white card needs a contrasting fill.
  if (!bg && (box.border || box.color))
    bg = isWhite(sectionBg) ? C.pale : C.white;
  if (form) bg = C.white;
  return bg
    ? { els, bg, radius: Math.min(box.radius || 16, 32), pad: 20 }
    : els;
}

// Nested cards are flattened, so white text can end up on a white column.
function readable(spec: ColSpec, sectionBg: string): ColSpec {
  const bg = (Array.isArray(spec) ? "" : spec.bg) || sectionBg;
  for (const e of Array.isArray(spec) ? spec : spec.els) {
    const props = e.props as { color?: string };
    if (
      e.type !== "button" &&
      props.color &&
      Math.abs(light(props.color) - light(bg)) < 60
    )
      props.color = light(bg) < 128 ? C.white : C.ink;
  }
  return spec;
}

const PRESET_BY_COUNT = ["1", "1", "2", "3", "4"] as const;

function rowsOf(r: Node, sectionBg: string, c: Ctx): ReturnType<typeof row>[] {
  if (r.device === "mobile") return [];
  const cols = r.cols!.filter((x) => x.device !== "mobile");
  // A single column that wraps inner rows is only a frame: lift its rows out.
  if (cols.length === 1 && hasRow(cols[0])) {
    const out: ReturnType<typeof row>[] = [];
    let loose: Node[] = [];
    const flush = () => {
      const els = flat({ kind: "col", children: loose }, c);
      if (els.length) out.push(one(...(readable(els, sectionBg) as Element[])));
      loose = [];
    };
    for (const child of cols[0].children!) {
      if (child.kind !== "row") loose.push(child);
      else {
        flush();
        out.push(...rowsOf(child, sectionBg, c));
      }
    }
    flush();
    return out;
  }
  // Student demos: one block of custom code becomes a frame-beside-text row each.
  const demo =
    cols.length === 1
      ? cols[0].children!.find(
          (x) => x.iframes?.length && x.kind === "custom-code",
        )
      : undefined;
  const demos = demo && works(demo, c);
  if (demo && demos) {
    const rest = flat(
      { kind: "col", children: cols[0].children!.filter((x) => x !== demo) },
      c,
    );
    const out = rest.length ? [one(...rest)] : [];
    for (let i = 0; i < demos.length; i += 4)
      out.push(
        row(
          "2",
          [
            [demos[i]],
            {
              els: demos.slice(i + 1, i + 4),
              bg: C.white,
              radius: 16,
              pad: 20,
            },
          ],
          { valign: "center" },
        ),
      );
    return out;
  }
  // A gallery of framed sites: three to a row, not one tall stack.
  const frames = demo?.iframes?.filter(https) ?? [];
  if (demo && frames.length >= 3) {
    const rest = flat(
      { kind: "col", children: cols[0].children!.filter((x) => x !== demo) },
      c,
    );
    const out = rest.length ? [one(...rest)] : [];
    for (let i = 0; i < frames.length; i += 3)
      out.push(
        row(
          "3",
          [0, 1, 2].map((j) =>
            frames[i + j] ? [embed(frames[i + j], "Student project", 220)] : [],
          ),
        ),
      );
    return out;
  }
  // A column holding only a heading above drawn icons (the social links) says nothing.
  const filled = cols
    .map((col) => ({ col, els: flat(col, c) }))
    .filter(
      (x) =>
        x.els.length &&
        !(
          cols.length > 1 &&
          JSON.stringify(x.col).includes('"kind":"svg"') &&
          x.els.every((e) => e.type === "sub")
        ),
    );
  const prices =
    filled.length > 1 &&
    filled.every((x) =>
      x.els.some(
        (e) =>
          e.type === "sub" &&
          /RM ?\d/.test(String((e.props as { text: string }).text)),
      ),
    );
  if (!filled.length) return [];
  const out: ReturnType<typeof row>[] = [];
  const per = filled.length > 4 ? 3 : filled.length;
  for (let i = 0; i < filled.length; i += per) {
    const group = filled.slice(i, i + per);
    const specs = group.map((x) =>
      readable(
        cardOf(
          prices ? { ...x.col, box: { ...x.col.box, border: true } } : x.col,
          x.els,
          sectionBg,
        ),
        sectionBg,
      ),
    );
    while (specs.length < per) specs.push([]);
    let preset: Parameters<typeof row>[0] = PRESET_BY_COUNT[per];
    if (per === 2 && group.length === 2) {
      const [a, b] = [group[0].col.width!, group[1].col.width!];
      if (a < b * 0.65) preset = "1/3+2/3";
      else if (b < a * 0.65) preset = "2/3+1/3";
    }
    out.push(row(preset, specs, { valign: "start" }));
  }
  return out;
}

const walk = (n: Node, f: (x: Node) => void) => {
  f(n);
  for (const x of [...(n.rows ?? []), ...(n.cols ?? []), ...(n.children ?? [])])
    walk(x, f);
};

export function sectionsFrom(cap: Capture, o: Opts): Section[] {
  const anchors = new Set<string>();
  let hasForm = false;
  const wanted = new Set<string>();
  for (const s of cap.sections)
    walk(s, (n) => {
      if (n.kind === "form" && !n.iframe && !n.added) hasForm = true;
      for (const h of [
        n.href,
        ...(n.kind === "nav-menu"
          ? (n.items as [string, string][]).map((i) => i[1])
          : []),
      ]) {
        const m = SECTION_LINK.exec(h ?? "");
        if (m) wanted.add(m[1]);
      }
    });
  for (const s of cap.sections) if (wanted.has(s.id)) anchors.add(s.id);

  const out: Section[] = [];
  cap.sections.forEach((s, i) => {
    if (s.device === "mobile") return;
    // The page's own row colour wins: a yellow form band inside a dark section.
    const rowColor = s.rows!.length === 1 ? s.rows![0].box?.color : undefined;
    const bg =
      rowColor && !isWhite(rowColor)
        ? rowColor
        : s.box?.color && !isWhite(s.box.color)
          ? s.box.color
          : "";
    const c: Ctx = {
      ...o,
      anchors,
      hasForm,
      dark: light(bg) < 110,
      top: i === 0,
    };
    const anchor = anchors.has(s.id) ? { anchor: anchorOf(s.id) } : {};

    // Menu and banner: the first section holds the logo, the menu, and one
    // picture for desktops plus another for phones.
    const found: Node[] = [];
    walk(s, (n) => found.push(n));
    const menu = found.find((n) => n.kind === "nav-menu");
    if (i === 0 && menu) {
      const items = (menu.items as [string, string][])
        .map(
          ([label, href]) =>
            [
              label,
              href.startsWith("#") &&
              !c.anchors.has(SECTION_LINK.exec(href)?.[1] ?? "")
                ? { url: "#" }
                : linkTo(href, c),
            ] as const,
        )
        .map(
          ([label, to]) =>
            [label, "url" in to ? to.url : "#"] as [string, string],
        );
      const logo = found.find(
        (n) => n.kind === "image" && n.width! <= 250 && !n.device,
      );
      out.push(
        sec(
          { name: "Header", pt: 12, pb: 12 },
          items.length
            ? row("1/3+2/3", [[icon(LEAD_LOGO, "LEAD", 48)], [nav(items)]], {
                valign: "center",
              })
            : one(icon(LEAD_LOGO, "LEAD", 48)),
        ),
      );
      for (const n of found) if (n === menu || n === logo) n.device = "mobile";
    }
    if (i < 2) {
      const dk = found.find(
        (n) => n.kind === "image" && n.device === "desktop" && n.width! > 600,
      );
      const mb = found.find(
        (n) =>
          n.kind === "image" &&
          n.device === "mobile" &&
          n.src &&
          n !== dk &&
          !/\/6981ffeb/.test(n.src),
      );
      if (dk && mb) {
        const a = sec(
          { name: "Banner (desktop)", pt: 8, pb: 0 },
          one(img(dk.src!, dk.alt ?? "")),
        );
        a.hideOn = { d: false, t: false, m: true };
        const b = sec(
          { name: "Banner (phone)", pt: 8, pb: 0 },
          one(img(mb.src!, mb.alt ?? "")),
        );
        b.hideOn = { d: true, t: true, m: false };
        out.push(a, b);
        dk.device = "mobile";
      }
    }

    const rows = s.rows!.flatMap((r) => rowsOf(r, bg, c));
    if (!rows.length) return;
    const first = rows[0].cols[0].els.find((e) => e.type === "headline");
    const name = String(
      (first?.props as { text?: string } | undefined)?.text ??
        `Section ${i + 1}`,
    )
      .replace(/<[^>]+>/g, " ")
      .replace(/&amp;/g, "&")
      .trim()
      .slice(0, 60);
    const image = https(s.box?.image);
    out.push(
      sec(
        {
          name: name || `Section ${i + 1}`,
          ...anchor,
          bg,
          ...(image ? { bgImage: image } : {}),
          width: s.width > 900 ? "wide" : s.width > 600 ? "medium" : "small",
          pt: 40,
          pb: 40,
        },
        ...rows,
      ),
    );
  });
  return out;
}

// A page with its own code (src/<slug>.html, from capture/code.mjs) is shown as
// that code. Links to SalesProcess become paths on our own domain; payment
// forms go to this funnel's checkout step.
function codePage(f: FunnelSpec, code: string) {
  const pay = f.steps.find((s) => s.kind === "checkout")?.path;
  const html = code.replace(
    /(href=["'])https:\/\/ai\.thelead\.io(\/[^"']*)/g,
    (_, a: string, to: string) =>
      pay && /-(payment-form|form)\/?$/.test(to)
        ? `target="_blank" rel="noopener" ${a}${pay}`
        : a + to,
  );
  return pageOf(
    sec(
      { name: "Page code", width: "wide" },
      one({
        ...embed("", f.name),
        props: {
          mode: "html",
          url: "",
          html,
          height: 480,
          title: f.name,
          full: true,
        },
      }),
    ),
  );
}

// Swaps a funnel's landing page for the captured SalesProcess one, when there is
// a capture. Checkout and thank-you steps stay as they are.
export function withCapture(f: FunnelSpec): FunnelSpec {
  const own = join(SRC, `${f.slug}.html`);
  if (existsSync(own)) {
    const page = codePage(f, applyFixes(f.slug, readFileSync(own, "utf8")));
    return {
      ...f,
      steps: f.steps.map((s, i) => (i === 0 && s.kind === "page" ? { ...s, page } : s)),
    };
  }
  const cap = loadCapture(f.slug);
  if (!cap) return f;
  const kept = join(SRC, `${f.slug}.blocks.json`);
  const blocks = existsSync(kept)
    ? (JSON.parse(applyFixes(f.slug, readFileSync(kept, "utf8"))) as Record<
        string,
        string
      >)
    : undefined;
  const notes: string[] = [];
  const page = pageOf(
    ...sectionsFrom(cap, {
      lang: f.language,
      pay: f.steps.find((s) => s.kind === "checkout")?.path,
      thanks:
        f.language === "zh"
          ? "谢谢你！课程协调员会通过 WhatsApp 联系你。"
          : "Thank you! Our course coordinator will contact you via WhatsApp.",
      notes,
      blocks,
    }),
  );
  const image = https(cap.image);
  return {
    ...f,
    settings: {
      ...f.settings,
      seo: {
        title: cap.title.slice(0, 200),
        description: cap.description,
        ...(image ? { image } : {}),
      },
    },
    steps: f.steps.map((s, i) => (i === 0 && s.kind === "page" ? { ...s, page } : s)),
    notes: [...f.notes, ...new Set(notes)],
  };
}
