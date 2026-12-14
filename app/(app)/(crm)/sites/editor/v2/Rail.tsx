"use client";

// Left panel navigation: three labelled tabs (Add, Layers, Page). Page holds
// the page-wide tools (steps, fonts, background, popups, values, SEO,
// tracking). Collapsed, the same three show as a narrow icon rail.
import {
  ChevronsLeft,
  ChevronsRight,
  Braces,
  Activity,
  Files,
  FileText,
  Image as ImageIcon,
  Layers,
  PanelTop,
  Plus,
  Search,
  Type,
} from "lucide-react";
import type { FlyName } from "./types";

export const FLY_ICON: Record<
  FlyName,
  React.ComponentType<{ "aria-hidden"?: boolean }>
> = {
  add: Plus,
  layers: Layers,
  page: FileText,
  pages: Files,
  type: Type,
  bg: ImageIcon,
  popups: PanelTop,
  values: Braces,
  seo: Search,
  track: Activity,
};
export const FLY_TITLE: Record<FlyName, string> = {
  add: "Add",
  layers: "Layers",
  page: "Page",
  pages: "Funnel steps",
  type: "Fonts & colours",
  bg: "Page background",
  popups: "Popups",
  values: "Custom values",
  seo: "SEO & sharing",
  track: "Tracking pixels",
};
/** The Page tab's list, in order, with one line on what each is for. */
export const PAGE_ITEMS: [FlyName, string][] = [
  ["pages", "Switch to another step or add one"],
  ["type", "Fonts, sizes and the page's colours"],
  ["bg", "Colour or picture behind the page"],
  ["popups", "Boxes that open over the page"],
  ["values", "Reusable text like dates and prices"],
  ["seo", "Title, description and share picture"],
  ["track", "Meta, Google, TikTok and LinkedIn"],
];
const TABS: FlyName[] = ["add", "layers", "page"];
export const tabOf = (f: FlyName | null): FlyName | null =>
  f === null ? null : f === "add" || f === "layers" ? f : "page";

export function PanelTabs({
  fly,
  onFly,
}: {
  fly: FlyName | null;
  onFly: (f: FlyName | null) => void;
}) {
  const cur = tabOf(fly);
  return (
    <div className="ltabs" role="tablist" aria-label="Builder tools">
      {TABS.map((f) => {
        const I = FLY_ICON[f];
        return (
          <button
            key={f}
            type="button"
            role="tab"
            aria-selected={cur === f}
            onClick={() => onFly(f)}
          >
            <I aria-hidden />
            {FLY_TITLE[f]}
          </button>
        );
      })}
      <button
        className="ib"
        type="button"
        title="Hide panel"
        aria-label="Hide panel"
        onClick={() => onFly(null)}
      >
        <ChevronsLeft aria-hidden="true" />
      </button>
    </div>
  );
}

export default function Rail({
  onFly,
}: {
  onFly: (f: FlyName | null) => void;
}) {
  return (
    <nav className="rail" aria-label="Builder tools">
      <button
        type="button"
        title="Show panel"
        aria-label="Show panel"
        onClick={() => onFly("add")}
      >
        <ChevronsRight aria-hidden="true" />
      </button>
      <span className="sep" />
      {TABS.map((f) => {
        const I = FLY_ICON[f];
        return (
          <button
            key={f}
            type="button"
            title={FLY_TITLE[f]}
            onClick={() => onFly(f)}
          >
            <I aria-hidden />
            <small>{FLY_TITLE[f]}</small>
          </button>
        );
      })}
    </nav>
  );
}
