"use client";

import {
  Check,
  ChevronLeft,
  Eye,
  Monitor,
  Redo2,
  Smartphone,
  Tablet,
  Undo2,
  Upload,
} from "lucide-react";
import { DEV_LABEL, type Dev, type StepInfo } from "./types";

type Props = {
  siteName: string;
  status: { text: string; bad: boolean };
  readOnly: boolean;
  steps: StepInfo[];
  pageId: string;
  dev: Dev;
  canUndo: boolean;
  canRedo: boolean;
  publishing: boolean;
  stopped: boolean;
  onBack: () => void;
  onStep: (id: string) => void;
  onDev: (d: Dev) => void;
  onUndo: () => void;
  onRedo: () => void;
  onPreview: () => void;
  onPublish: () => void;
};

const DEV_ICON = { d: Monitor, t: Tablet, m: Smartphone } as const;

// One bar: back + funnel name, the funnel's steps as pills, device, then
// save state, undo/redo, Preview and Publish (the CRM's blue primary).
export default function TopBar(p: Props) {
  const saving = p.status.text.startsWith("Saving");
  return (
    <header className="top">
      <button
        className="ib"
        type="button"
        aria-label="Back to the funnel"
        title="Back to the funnel"
        onClick={p.onBack}
      >
        <ChevronLeft aria-hidden="true" />
      </button>
      <div className="ttl">
        <b title={p.siteName}>{p.siteName}</b>
        <span>
          Funnel · {p.steps.length} {p.steps.length === 1 ? "step" : "steps"}
        </span>
      </div>
      <nav className="pills steps hide-s" aria-label="Funnel steps">
        {p.steps.map((s, i) => {
          const on = s.id === p.pageId;
          return (
            <button
              key={s.id}
              type="button"
              aria-current={on ? "page" : undefined}
              title={`${s.name} · ${s.livePath ? "Live" : "Draft"}`}
              onClick={() => p.onStep(s.id)}
            >
              <em>{i + 1}</em>
              <span className="nm">{s.name}</span>
              <i
                className={`dot${s.livePath ? "ok" : ""}`}
                aria-label={s.livePath ? "Live" : "Draft"}
              />
            </button>
          );
        })}
      </nav>
      {/* Small screens: the pills don't fit, a select does. */}
      <select
        className="stepsel show-s"
        aria-label="Funnel step"
        value={p.pageId}
        onChange={(e) => p.onStep(e.target.value)}
      >
        {p.steps.map((s) => (
          <option key={s.id} value={s.id}>
            {s.name}
          </option>
        ))}
      </select>
      <span className="grow" />
      <div className="pills hide-s" role="group" aria-label="Device">
        {(["d", "t", "m"] as const).map((d) => {
          const I = DEV_ICON[d];
          return (
            <button
              key={d}
              type="button"
              aria-pressed={p.dev === d}
              title={DEV_LABEL[d]}
              onClick={() => p.onDev(d)}
            >
              <I aria-hidden="true" />
              <span className="nm">{DEV_LABEL[d]}</span>
            </button>
          );
        })}
      </div>
      <span className="grow" />
      <span
        className={`saved${p.status.bad ? "bad" : ""}`}
        role="status"
        aria-live="polite"
      >
        {!p.status.bad && !saving && !p.readOnly && (
          <Check aria-hidden="true" />
        )}
        {p.status.text}
      </span>
      {!p.readOnly && (
        <>
          <button
            className="ib"
            type="button"
            title="Undo (Ctrl+Z)"
            aria-label="Undo"
            disabled={!p.canUndo}
            onClick={p.onUndo}
          >
            <Undo2 aria-hidden="true" />
          </button>
          <button
            className="ib"
            type="button"
            title="Redo (Ctrl+Y)"
            aria-label="Redo"
            disabled={!p.canRedo}
            onClick={p.onRedo}
          >
            <Redo2 aria-hidden="true" />
          </button>
        </>
      )}
      <button className="btn" type="button" onClick={p.onPreview}>
        <Eye aria-hidden="true" />
        Preview
      </button>
      {!p.readOnly && (
        <button
          className="btn primary"
          type="button"
          disabled={p.publishing || p.stopped}
          onClick={p.onPublish}
        >
          <Upload aria-hidden="true" />
          {p.publishing ? "Publishing…" : "Publish"}
        </button>
      )}
    </header>
  );
}
