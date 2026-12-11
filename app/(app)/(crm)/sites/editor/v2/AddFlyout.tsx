"use client";

// Add flyout: Quick add / Sections / Rows / Elements / Prebuilt sections.
// Tiles carry data-addsec / data-addrow / data-addel / data-lib so Task 6's
// pointer drag can start from them (see the report).
import { useMemo } from "react";
import {
  AlignLeft,
  AtSign,
  Code2,
  GalleryHorizontal,
  Hash,
  Heading1,
  Heading2,
  HelpCircle,
  Image as ImageIcon,
  List,
  Mail,
  Menu as MenuIcon,
  Minus,
  MousePointerClick,
  ShoppingCart,
  Sparkles,
  Timer,
  Video,
  LayoutGrid,
  Box,
} from "lucide-react";
import { pageCss } from "@/lib/sales/sites/render/css";
import { PageView } from "@/lib/sales/sites/render/view";
import type { ElementType, Preset, Section } from "@/lib/sales/sites/tree";
import {
  ELEMENT_LIST,
  presetLabel,
  ROW_PRESETS,
  SECTION_WIDTHS,
} from "./insert";
import { PREBUILT, PREBUILT_CATEGORIES, type Prebuilt } from "./prebuilt";

export const ADD_CATS = [
  "Quick add",
  "Sections",
  "Rows",
  "Elements",
  "Prebuilt sections",
] as const;
export type AddCat = (typeof ADD_CATS)[number];

type Props = {
  cat: AddCat;
  onCat: (c: AddCat) => void;
  libCat: string | null;
  onLibCat: (c: string) => void;
  onSection: (w: Section["width"]) => void;
  onPrebuilt: (p: Prebuilt) => void;
  onRow: (p: Preset) => void;
  onElement: (t: ElementType) => void;
};

// Live thumbnail: the real renderer, scaled down. No page CSS leaks: every rule is under .lp.
function Thumb({ p }: { p: Prebuilt }) {
  const { page, css } = useMemo(() => {
    const s = p.build();
    const page = { version: 2 as const, sections: [s], popups: [] };
    return { page, css: pageCss(page) };
  }, [p]);
  return (
    <div className="shot">
      <div>
        <style>{css}</style>
        <PageView page={page} ctx={{ steps: [], pageId: "" }} />
      </div>
    </div>
  );
}

const EL_ICON: Record<
  ElementType,
  React.ComponentType<{ "aria-hidden"?: boolean }>
> = {
  headline: Heading1,
  sub: Heading2,
  para: AlignLeft,
  list: List,
  button: MousePointerClick,
  image: ImageIcon,
  video: Video,
  form: Mail,
  order: ShoppingCart,
  faq: HelpCircle,
  countdown: Timer,
  divider: Minus,
  "icon-text": Sparkles,
  social: AtSign,
  logos: LayoutGrid,
  embed: Code2,
  counter: Hash,
  slider: GalleryHorizontal,
  nav: MenuIcon,
};
const EL_GROUPS: [string, ElementType[]][] = [
  ["Text", ["headline", "sub", "para", "list", "icon-text", "faq"]],
  ["Media", ["image", "video", "slider", "logos", "divider", "embed"]],
  [
    "Action",
    ["button", "form", "order", "countdown", "counter", "social", "nav"],
  ],
];
/** Shown names for the categories. "Quick add" is the old name for Elements. */
const TAB_OF: Record<AddCat, AddCat> = {
  "Quick add": "Elements",
  Elements: "Elements",
  Rows: "Rows",
  Sections: "Sections",
  "Prebuilt sections": "Prebuilt sections",
};
const TABS: [AddCat, string][] = [
  ["Elements", "Elements"],
  ["Rows", "Rows"],
  ["Sections", "Sections"],
  ["Prebuilt sections", "Ready-made"],
];

export default function AddFlyout(p: Props) {
  const cats = PREBUILT_CATEGORIES();
  const g = p.libCat && cats.includes(p.libCat) ? p.libCat : cats[0];
  const cat = TAB_OF[p.cat] ?? "Elements";
  const known = new Set(EL_GROUPS.flatMap(([, ts]) => ts));
  const groups: [string, ElementType[]][] = [
    ...EL_GROUPS.map(
      ([n, ts]) =>
        [n, ts.filter((t) => ELEMENT_LIST.some((e) => e.type === t))] as [
          string,
          ElementType[],
        ],
    ),
  ];
  // Any element type added later still shows, under More.
  const extra = ELEMENT_LIST.filter((e) => !known.has(e.type)).map(
    (e) => e.type,
  );
  if (extra.length) groups[groups.length - 1][1].push(...extra);
  const info = Object.fromEntries(ELEMENT_LIST.map((e) => [e.type, e]));
  return (
    <div className="addp">
      <div className="segs" role="tablist" aria-label="What to add">
        {TABS.map(([c, l]) => (
          <button
            key={c}
            type="button"
            role="tab"
            aria-selected={c === cat}
            onClick={() => p.onCat(c)}
          >
            {l}
          </button>
        ))}
      </div>
      <div className="addbody">
        {cat === "Elements" && (
          <>
            {groups.map(([name, types]) => (
              <section key={name} className="agrp">
                <h3 className="cap">{name}</h3>
                <div className="tiles three">
                  {types.map((t) => {
                    const I = EL_ICON[t] ?? Box;
                    return (
                      <button
                        key={t}
                        className="tile"
                        draggable={false}
                        type="button"
                        data-addel={t}
                        onClick={() => p.onElement(t)}
                      >
                        <I aria-hidden />
                        {info[t]?.label ?? t}
                      </button>
                    );
                  })}
                </div>
              </section>
            ))}
            <p className="note pad">
              Click to add into the selected column, or drag onto the page.
            </p>
          </>
        )}
        {cat === "Rows" && (
          <>
            <div className="tiles two pad0">
              {ROW_PRESETS.map((r) => (
                <button
                  key={r}
                  className="tile"
                  draggable={false}
                  type="button"
                  data-addrow={r}
                  onClick={() => p.onRow(r)}
                >
                  <span className="cols" aria-hidden="true">
                    {colWidths(r).map((w, i) => (
                      <i key={i} style={{ flexGrow: w }} />
                    ))}
                  </span>
                  {presetLabel(r)}
                </button>
              ))}
            </div>
            <p className="note pad">
              Rows sit inside a section and hold columns.
            </p>
          </>
        )}
        {cat === "Sections" && (
          <>
            <div className="tiles two pad0">
              {SECTION_WIDTHS.map((w, i) => (
                <button
                  key={w}
                  className="tile"
                  draggable={false}
                  type="button"
                  data-addsec={w}
                  onClick={() => p.onSection(w)}
                >
                  <span className="wbar">
                    <i style={{ width: `${[100, 80, 56, 36][i]}%` }} />
                  </span>
                  {w[0].toUpperCase() + w.slice(1)}
                </button>
              ))}
            </div>
            <p className="note pad">
              Adds an empty section at the end of the page, or after the
              selected section.
            </p>
          </>
        )}
        {cat === "Prebuilt sections" && (
          <>
            <div className="chips pad0">
              {cats.map((c) => (
                <button
                  key={c}
                  type="button"
                  aria-pressed={c === g}
                  onClick={() => p.onLibCat(c)}
                >
                  {c}
                </button>
              ))}
            </div>
            <div className="tiles">
              {PREBUILT.filter((x) => x.category === g).map((x) => (
                <button
                  key={x.name}
                  className="thumb"
                  draggable={false}
                  type="button"
                  data-lib={x.category}
                  data-name={x.name}
                  onClick={() => p.onPrebuilt(x)}
                >
                  <Thumb p={x} />
                  <div className="cap2">{x.name}</div>
                </button>
              ))}
              {PREBUILT.length === 0 && (
                <p className="note">No ready-made sections yet.</p>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

/** Column shares for a row preset, for the little picture on its tile. */
function colWidths(r: Preset): number[] {
  if (r.includes("/"))
    return r.split("+").map((f) => {
      const [a, b] = f.split("/").map(Number);
      return a / b;
    });
  return Array.from({ length: Number(r) }, () => 1);
}
