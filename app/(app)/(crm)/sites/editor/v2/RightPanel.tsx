"use client";

// Right-hand settings panel: where the selection sits (Section › Row ›
// Column › Element, each clickable), its name, then SettingsPanel (tabs).
// With nothing selected it shows the page itself and shortcuts to the
// page-wide tools.
import {
  Box,
  Columns3,
  Globe,
  LayoutPanelTop,
  MousePointerClick,
  Rows3,
  X,
} from "lucide-react";
import type { EditorState, Node } from "@/lib/sales/sites/editor-state";
import { findPath } from "@/lib/sales/sites/editor-state";
import type { Action } from "@/lib/sales/sites/editor-state";
import { chain, nodeLabel } from "./insert";
import { FLY_ICON, FLY_TITLE } from "./Rail";
import SettingsPanel from "./SettingsPanel";
import {
  KIND_COLOR,
  KIND_NAME,
  type Dev,
  type ClassOpt,
  type FlyName,
  type StepInfo,
} from "./types";

export type RightPanelProps = {
  state: EditorState;
  dispatch: (a: Action) => void;
  dev: Dev;
  steps: StepInfo[];
  classes: ClassOpt[];
  readOnly: boolean;
  open: boolean;
  onClose: () => void;
  popupName: string | null;
  onSelect: (id: string | null) => void;
  page: { name: string; address: string; live: boolean };
  onFly: (f: FlyName) => void;
};

const KIND_ICON = {
  sec: LayoutPanelTop,
  row: Rows3,
  col: Columns3,
  el: Box,
} as const;
const SHORTCUTS: FlyName[] = ["type", "bg", "seo", "track"];

export default function RightPanel({
  state,
  dispatch,
  dev,
  steps,
  classes,
  readOnly,
  open,
  onClose,
  popupName,
  onSelect,
  page,
  onFly,
}: RightPanelProps) {
  const node: Node | undefined = state.sel
    ? findPath(state.page, state.sel)?.node
    : undefined;
  const path = chain(state.page, state.sel);
  const root = popupName ? `Popup · ${popupName}` : "Page";
  if (!node) {
    return (
      <aside
        className={`side idle${open ? "" : "closed"}`}
        aria-label="Settings"
      >
        <div className="sh">
          <nav className="crumbs" aria-label="Selection path">
            <span className="cur">{root}</span>
          </nav>
          <div className="title">
            <span
              className="k"
              style={
                { ["--c" as string]: "var(--accent)" } as React.CSSProperties
              }
            >
              <Globe aria-hidden="true" />
            </span>
            <b className="grow">{page.name}</b>
          </div>
        </div>
        <div className="sbody">
          <div className="pinfo">
            <p className="addr2">
              {page.address}
              <b className={`live${page.live ? "" : "draft"}`}>
                {page.live ? "Live" : "Draft"}
              </b>
            </p>
            <div className="hint">
              <MousePointerClick aria-hidden="true" />
              <p>
                <b>Click anything on the page</b> to change it here.
                Double-click text to type on the page.
              </p>
            </div>
            <ul className="legend" aria-label="Outline colours">
              {(["sec", "row", "col", "el"] as const).map((k) => (
                <li key={k}>
                  <i style={{ background: KIND_COLOR[k] }} />
                  {KIND_NAME[k]}
                </li>
              ))}
            </ul>
          </div>
          <h3 className="cap">Whole page</h3>
          <div className="pmenu">
            {SHORTCUTS.map((f) => {
              const I = FLY_ICON[f];
              return (
                <button key={f} type="button" onClick={() => onFly(f)}>
                  <span className="pi">
                    <I aria-hidden />
                  </span>
                  <span className="grow">
                    <b>{FLY_TITLE[f]}</b>
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </aside>
    );
  }
  const I = KIND_ICON[node.kind];
  return (
    <aside
      className={`side${open ? "" : "closed"}`}
      aria-label="Settings"
      style={
        { ["--c" as string]: KIND_COLOR[node.kind] } as React.CSSProperties
      }
    >
      <div className="sh">
        <nav className="crumbs" aria-label="Selection path">
          <button type="button" onClick={() => onSelect(null)}>
            {root}
          </button>
          {path.map((n, i) => {
            const last = i === path.length - 1;
            return (
              <span key={n.id} style={{ display: "contents" }}>
                <span className="sepc" aria-hidden="true">
                  ›
                </span>
                <button
                  type="button"
                  className={last ? "cur" : ""}
                  aria-current={last ? "location" : undefined}
                  onClick={() => onSelect(n.id)}
                >
                  <i style={{ background: KIND_COLOR[n.kind] }} />
                  {n.kind === "el" ? nodeLabel(n) : KIND_NAME[n.kind]}
                </button>
              </span>
            );
          })}
        </nav>
        <div className="title">
          <span className="k">
            <I aria-hidden="true" />
          </span>
          <b className="grow">
            {node.kind === "sec" ? nodeLabel(node) : node.name}
          </b>
          <button
            className="ib"
            type="button"
            aria-label="Close settings"
            title="Close settings"
            onClick={onClose}
          >
            <X aria-hidden="true" />
          </button>
        </div>
      </div>
      <SettingsPanel
        key={node.id}
        node={node}
        page={state.page}
        dispatch={dispatch}
        dev={dev}
        steps={steps}
        classes={classes}
        readOnly={readOnly}
      />
    </aside>
  );
}
