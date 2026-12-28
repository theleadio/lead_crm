"use client";

// Editor state, autosave, lock heartbeat, keyboard and the layout that wires
// TopBar / Flyout (left panel) / Canvas / RightPanel together.
import "./editor.css";
import { useRouter } from "next/navigation";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
} from "react";
import {
  findPath,
  initState,
  reduce,
  type Action,
  type Kind,
} from "@/lib/sales/sites/editor-state";
import { flushAll as flushPanelEdits } from "@/lib/sales/sites/editor-settings";
import { FONTS_URL } from "@/lib/sales/sites/fonts";
import {
  elementPropsSchema,
  type ElementType,
  type Page,
  Popup,
  Preset,
  Section,
} from "@/lib/sales/sites/tree";
import {
  addStepAction,
  heartbeatAction,
  publishAction,
  saveDraftAction,
  saveSiteSettingsAction,
  saveValueAction,
  deleteValueAction,
} from "../actions";
import { type AddCat } from "./AddFlyout";
import { Globe } from "lucide-react";
import Canvas from "./Canvas";
import Flyout, { type FlyActions } from "./Flyout";
import {
  chain,
  elementTarget,
  freshCopy,
  newElement,
  newRow,
  newSection,
  nodeLabel,
  plusTarget,
  presetLabel,
  rowTarget,
  rowWith,
  sectionTarget,
  sectionWith,
  ELEMENT_INFO,
} from "./insert";
import { beginDrag, type DragSource } from "./DragDrop";
import InsertMenu, { type MenuState } from "./InsertMenu";
import { PREBUILT, type Prebuilt } from "./prebuilt";
import RightPanel from "./RightPanel";
import TopBar from "./TopBar";
import WholePage, { wholePageBlock } from "./WholePage";
import type { ChromeActions } from "./SelectionChrome";
import type {
  Dev,
  EditorProps,
  FlyName,
  SiteSettingsView,
  StepInfo,
  ValueRow,
} from "./types";

const AUTOSAVE_MS = 3000;
const SETTINGS_MS = 800;
const LOCK_EVERY_MS = 60_000;

type Banner = {
  kind: "err" | "warn" | "ok";
  text: string;
  list?: string[];
  reload?: boolean;
};
type Phase = "idle" | "saving" | "saved" | "conflict" | "error";

const clean = <T extends Record<string, unknown>>(o: T): T =>
  Object.fromEntries(
    Object.entries(o).filter(([, v]) => v !== "" && v !== undefined),
  ) as T;

// Are we typing into something (so Delete / Ctrl+Z belong to it)? Duck-typed: the iframe has its own realm.
const typing = (t: EventTarget | null) =>
  !!(t as Element | null)?.closest?.(
    'input,textarea,select,[contenteditable=""],[contenteditable="true"]',
  );

export default function EditorRoot(props: EditorProps) {
  const { pageId, siteId, readOnly } = props;
  const router = useRouter();
  const [state, rawDispatch] = useReducer(reduce, props.page, initState);
  const dispatch = useCallback(
    (a: Action) => {
      if (readOnly && a.type !== "select") return;
      if (a.type === "undo" || a.type === "redo") flushPanelEdits(); // land pending panel edits before the step is undone
      rawDispatch(a);
    },
    [readOnly],
  );

  const [dev, setDev] = useState<Dev>("d");
  // The editor only renders in the browser (see editor-loader). On a small
  // screen the panel would cover the page, so it starts hidden there.
  const [fly, setFly] = useState<FlyName | null>(() =>
    window.matchMedia("(max-width: 900px)").matches ? null : "add",
  );
  const [addCat, setAddCat] = useState<AddCat>("Quick add");
  const [libCat, setLibCat] = useState<string | null>(null);
  const [popupRaw, setPopupId] = useState<string | null>(null);
  // Editing a popup that no longer exists (its creation was undone) falls back to the page.
  const popupId =
    popupRaw && state.page.popups.some((p) => p.id === popupRaw)
      ? popupRaw
      : null;
  const [panelOpen, setPanelOpen] = useState(true);
  const [menu, setMenu] = useState<MenuState | null>(null);
  const [toastMsg, setToastMsg] = useState("");
  const [banner, setBanner] = useState<Banner | null>(null);
  const [phase, setPhase] = useState<Phase>("idle");
  const [saved, setSaved] = useState<Page>(props.page);
  const [publishing, setPublishing] = useState(false);
  const [steps, setSteps] = useState<StepInfo[]>(props.steps);
  const [settings, setSettings] = useState<SiteSettingsView>(props.settings);
  const [values, setValues] = useState<ValueRow[]>(props.values);
  const [scrollTo, setScrollTo] = useState<{ id: string; n: number } | null>(
    null,
  );

  // ---- refs that async code reads ----
  const pageRef = useRef(state.page);
  const savedRef = useRef(props.page);
  const versionRef = useRef(props.version);
  const siteVersionRef = useRef(props.siteVersion);
  const stoppedRef = useRef(readOnly); // conflict / take-over: no more saves
  const failedRef = useRef<Page | null>(null); // the tree the server refused: do not retry it unchanged
  const inflight = useRef<Promise<boolean> | null>(null);
  const publishRef = useRef<Promise<unknown> | null>(null); // a publish bumps the page version: saves wait for it
  const timer = useRef(0);
  const toastTimer = useRef(0);
  const insertAfter = useRef<string | null>(null);
  const needScroll = useRef(false);
  const settingsRef = useRef(props.settings);
  const settingsKeys = useRef(new Set<keyof SiteSettingsView>());
  const settingsTimer = useRef(0);
  const settingsQ = useRef<Promise<void>>(Promise.resolve());
  const valuesRef = useRef(props.values);
  const valueTimers = useRef(new Map<string, number>());
  const valueQ = useRef<Promise<void>>(Promise.resolve());
  const stateRef = useRef(state);
  const popupIdRef = useRef<string | null>(null);
  const cancelDrag = useRef<(() => void) | undefined>(undefined);
  useEffect(() => () => cancelDrag.current?.(), []);
  const flushRef = useRef<(() => Promise<boolean>) | null>(null);
  useLayoutEffect(() => {
    pageRef.current = state.page;
    stateRef.current = state;
    popupIdRef.current = popupId;
  });

  const toast = useCallback((m: string) => {
    setToastMsg(m);
    window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToastMsg(""), 2600);
  }, []);
  const stop = useCallback((text: string, p: Phase = "conflict") => {
    stoppedRef.current = true;
    setPhase(p);
    setBanner({ kind: "err", text, reload: true });
  }, []);

  // ---- autosave ----
  // Saves the current tree. Resolves true when the draft in the database is current.
  const flush = useCallback(async (): Promise<boolean> => {
    window.clearTimeout(timer.current);
    for (let i = 0; i < 6; i++) {
      if (stoppedRef.current) return pageRef.current === savedRef.current;
      if (publishRef.current) {
        await publishRef.current;
        continue;
      }
      if (inflight.current) {
        await inflight.current;
        continue;
      }
      const p = pageRef.current;
      if (p === savedRef.current) return true;
      if (p === failedRef.current) return false;
      const run = (async () => {
        setPhase("saving");
        try {
          const r = await saveDraftAction(
            pageId,
            { project: p },
            versionRef.current,
          );
          if (r.kind === "ok") {
            versionRef.current = r.version;
            savedRef.current = p;
            failedRef.current = null;
            setSaved(p);
            setPhase("saved");
            return true;
          }
          if (r.kind === "conflict") stop("Changed by someone else — reload");
          else if (r.kind === "locked")
            stop(
              `Someone else took over editing (${r.holder}). Reload to see their version.`,
            );
          else if (r.kind === "invalid") {
            failedRef.current = p;
            setPhase("error");
            setBanner({
              kind: "err",
              text: `This page can't be saved: ${r.message}`,
            });
          } else {
            failedRef.current = p;
            setPhase("error");
            setBanner({ kind: "err", text: r.message });
          }
          return false;
        } catch {
          setPhase("error");
          setBanner({
            kind: "err",
            text: "Could not reach the server. Your changes are still here; they will be saved when it is back.",
          });
          timer.current = window.setTimeout(
            () => void flushRef.current?.(),
            10_000,
          );
          return false;
        } finally {
          inflight.current = null;
        }
      })();
      inflight.current = run;
      if (!(await run)) return false;
    }
    return pageRef.current === savedRef.current;
  }, [pageId, stop]);

  useLayoutEffect(() => {
    flushRef.current = flush;
  }, [flush]);

  // Leaving through any other link: save what is pending.
  useEffect(
    () => () => {
      void flushRef.current?.();
    },
    [],
  );

  useEffect(() => {
    if (
      readOnly ||
      stoppedRef.current ||
      state.page === savedRef.current ||
      state.page === failedRef.current
    )
      return;
    timer.current = window.setTimeout(() => void flush(), AUTOSAVE_MS);
    return () => window.clearTimeout(timer.current);
  }, [state.page, readOnly, flush]);

  // ---- site settings (theme, SEO, tracking): debounced, version-checked ----
  const flushSettings = useCallback((): Promise<void> => {
    window.clearTimeout(settingsTimer.current);
    settingsQ.current = settingsQ.current.then(async () => {
      const keys = [...settingsKeys.current];
      if (!keys.length || stoppedRef.current) return;
      const cur = settingsRef.current; // keys stay queued until the save succeeds
      const patch: Record<string, unknown> = {};
      for (const k of keys)
        patch[k] =
          k === "seo" || k === "pixels"
            ? clean(cur[k] as Record<string, unknown>)
            : cur[k];
      try {
        const r = await saveSiteSettingsAction(
          siteId,
          siteVersionRef.current,
          patch,
        );
        if (r.kind === "ok") {
          siteVersionRef.current = r.version;
          for (const k of keys)
            if (settingsRef.current[k] === cur[k])
              settingsKeys.current.delete(k); // edited meanwhile: keep
        } else if (r.kind === "conflict")
          stop("Changed by someone else — reload");
        else setBanner({ kind: "err", text: r.message });
      } catch {
        setBanner({
          kind: "err",
          text: "Could not save the site settings. Try again.",
        });
      }
    });
    return settingsQ.current;
  }, [siteId, stop]);

  const changeSettings = useCallback(
    (patch: Partial<SiteSettingsView>) => {
      if (readOnly) return;
      settingsRef.current = { ...settingsRef.current, ...patch };
      for (const k of Object.keys(patch))
        settingsKeys.current.add(k as keyof SiteSettingsView);
      setSettings(settingsRef.current);
      window.clearTimeout(settingsTimer.current);
      settingsTimer.current = window.setTimeout(
        () => void flushSettings(),
        SETTINGS_MS,
      );
    },
    [readOnly, flushSettings],
  );

  // ---- custom values ----
  const saveValue = useCallback(
    (key: string) => {
      valueQ.current = valueQ.current.then(async () => {
        const row = valuesRef.current.find((v) => v.key === key);
        if (!row || stoppedRef.current) return;
        try {
          const r = await saveValueAction(
            { key, label: row.label, value: row.value },
            row.version,
          );
          if (r.kind === "ok") {
            valuesRef.current = valuesRef.current.map((v) =>
              v.key === key ? { ...v, version: r.version } : v,
            );
            setValues(valuesRef.current);
          } else if (r.kind === "conflict")
            stop("Changed by someone else — reload");
          else setBanner({ kind: "err", text: r.message });
        } catch {
          setBanner({
            kind: "err",
            text: "Could not save the custom value. Try again.",
          });
        }
      });
    },
    [stop],
  );
  const editValue = useCallback(
    (key: string, value: string) => {
      if (readOnly) return;
      valuesRef.current = valuesRef.current.map((v) =>
        v.key === key ? { ...v, value } : v,
      );
      setValues(valuesRef.current);
      window.clearTimeout(valueTimers.current.get(key));
      valueTimers.current.set(
        key,
        window.setTimeout(() => saveValue(key), SETTINGS_MS),
      );
    },
    [readOnly, saveValue],
  );
  const createValue = useCallback(
    async (v: {
      key: string;
      label: string;
      value: string;
    }): Promise<string | null> => {
      const r = await saveValueAction(v, null);
      if (r.kind === "ok") {
        valuesRef.current = [
          ...valuesRef.current,
          { ...v, version: r.version },
        ].sort((a, b) => a.label.localeCompare(b.label));
        setValues(valuesRef.current);
        return null;
      }
      return r.kind === "conflict" ? "That key already exists." : r.message;
    },
    [],
  );

  const removeValue = useCallback(
    async (key: string): Promise<string | null> => {
      if (readOnly) return "This page is read-only.";
      window.clearTimeout(valueTimers.current.get(key));
      valueTimers.current.delete(key);
      const r = await deleteValueAction(key);
      if (r.kind === "ok" || r.kind === "not_found") {
        valuesRef.current = valuesRef.current.filter((v) => v.key !== key);
        setValues(valuesRef.current);
        return null;
      }
      return r.message;
    },
    [readOnly],
  );

  const flushAll = useCallback(async () => {
    for (const [k, t] of valueTimers.current) {
      window.clearTimeout(t);
      saveValue(k);
    }
    valueTimers.current.clear();
    await Promise.all([flushSettings(), valueQ.current]);
    return flush();
  }, [flush, flushSettings, saveValue]);

  // ---- lock heartbeat, unload ----
  useEffect(() => {
    if (readOnly) return;
    const beat = window.setInterval(async () => {
      const r = await heartbeatAction(pageId).catch(() => ({ holder: null }));
      if (r.holder && !stoppedRef.current)
        stop(
          `Someone else took over editing (${r.holder}). Reload to see their version.`,
        );
    }, LOCK_EVERY_MS);
    const unload = (e: BeforeUnloadEvent) => {
      if (stoppedRef.current || pageRef.current === savedRef.current) return;
      void flush(); // best effort: the request may not finish before the tab closes
      e.preventDefault();
    };
    const hidden = () => {
      if (document.visibilityState === "hidden") void flushAll();
    };
    window.addEventListener("beforeunload", unload);
    document.addEventListener("visibilitychange", hidden);
    return () => {
      window.clearInterval(beat);
      window.removeEventListener("beforeunload", unload);
      document.removeEventListener("visibilitychange", hidden);
    };
  }, [readOnly, pageId, flush, flushAll, stop]);

  // ---- selection ----
  const select = useCallback(
    (id: string | null, scroll = false) => {
      setMenu(null);
      dispatch({ type: "select", id });
      if (id && scroll) setScrollTo({ id, n: Date.now() });
    },
    [dispatch],
  );
  useEffect(() => {
    if (needScroll.current && state.sel) {
      needScroll.current = false;
      setScrollTo({ id: state.sel, n: Date.now() });
    }
  }, [state.sel]);

  // ---- inserting ----
  const apply = useCallback(
    (action: Action) => {
      if (reduce(stateRef.current, action) === stateRef.current) {
        toast("That can't go there.");
        return false;
      }
      needScroll.current = true;
      dispatch(action);
      setMenu(null);
      return true;
    },
    [dispatch, toast],
  );
  const dragEnv = useMemo(
    () => ({
      ctx: () => ({ page: pageRef.current, popupId: popupIdRef.current }),
      drop: (src: DragSource, at: { parentId: string; index: number }) => {
        // One insert or move = one undo step. The target was already validated; apply() still guards caps.
        if (src.mode === "move") apply({ type: "move", id: src.id, at });
        else
          apply({
            type: "insert",
            kind: src.kind as Kind,
            node: src.make(),
            at,
          });
      },
      onStart: () => setMenu(null),
    }),
    [apply],
  );
  const insertSection = useCallback(
    (node: Section, afterId?: string | null) => {
      const ok = apply({
        type: "insert",
        kind: "sec",
        node,
        at: sectionTarget(
          pageRef.current,
          popupId,
          stateRef.current.sel,
          afterId ?? insertAfter.current,
        ),
      });
      if (ok) insertAfter.current = null;
      return ok;
    },
    [apply, popupId],
  );
  const insertRow = useCallback(
    (preset: Preset, at?: ReturnType<typeof rowTarget>) => {
      const target =
        at ?? rowTarget(pageRef.current, popupId, stateRef.current.sel);
      // No section yet: add one holding the row (one undo step).
      if (!target) return void insertSection(sectionWith(newRow(preset)));
      apply({ type: "insert", kind: "row", node: newRow(preset), at: target });
    },
    [apply, popupId, insertSection],
  );
  const insertElement = useCallback(
    (type: ElementType, at?: ReturnType<typeof elementTarget>) => {
      const target =
        at ?? elementTarget(pageRef.current, popupId, stateRef.current.sel);
      if (target)
        return void apply({
          type: "insert",
          kind: "el",
          node: newElement(type),
          at: target,
        });
      // Nowhere to put it: add the missing row (in the selected section) or a whole section, as ONE insert = one undo step.
      const row = rowWith(newElement(type));
      const sec = chain(pageRef.current, stateRef.current.sel)[0] as
        Section | undefined;
      if (sec)
        apply({
          type: "insert",
          kind: "row",
          node: row,
          at: { parentId: sec.id, index: sec.rows.length },
        });
      else insertSection(sectionWith(row));
    },
    [apply, popupId, insertSection],
  );

  // ---- navigation (flush the save first) ----
  const go = useCallback(
    async (url: string) => {
      const ok = await flushAll();
      if (
        !ok &&
        pageRef.current !== savedRef.current &&
        !window.confirm("Your last changes could not be saved. Leave anyway?")
      )
        return;
      router.push(url);
    },
    [flushAll, router],
  );

  async function preview() {
    const w = window.open("", "_blank"); // opened first so a popup blocker allows it
    await flushAll();
    if (w) w.location.href = `/sites/preview/${pageId}`;
  }
  async function publish() {
    setPublishing(true);
    setBanner(null);
    try {
      if (!(await flushAll())) {
        setBanner(
          (b) =>
            b ?? {
              kind: "err",
              text: "Wait for the save to finish, then publish again.",
            },
        );
        return;
      }
      const run = publishAction(pageId, versionRef.current);
      // Saves wait on this; the new version is stored before they resume.
      publishRef.current = run.then(
        (x) => {
          if (x.kind === "ok") versionRef.current = x.version;
        },
        () => undefined,
      );
      let r: Awaited<typeof run>;
      try {
        r = await run;
      } catch {
        setBanner({
          kind: "err",
          text: "Could not reach the server, so the page may not be published. Your edits are kept; try Publish again.",
        });
        return;
      }
      if (r.kind === "ok") {
        setSteps((s) =>
          s.map((x) => (x.id === pageId ? { ...x, livePath: props.path } : x)),
        );
        setBanner({
          kind: r.removed.length ? "warn" : "ok",
          text: r.removed.length
            ? "Published. These were removed from the live page:"
            : "Published.",
          list: r.removed,
        });
      } else if (r.kind === "refused")
        setBanner({ kind: "err", text: "Not published:", list: r.reasons });
      else if (r.kind === "conflict") stop("Changed by someone else — reload");
      else setBanner({ kind: "err", text: r.message });
    } finally {
      // Always release the save gate, even when the publish call threw.
      await publishRef.current;
      publishRef.current = null;
      setPublishing(false);
    }
  }

  // ---- keyboard (window and the canvas iframe both call this) ----
  const onKey = useCallback(
    (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      const k = e.key.toLowerCase();
      const typed = typing(e.target);
      if (e.key === "Escape") {
        if (menu) setMenu(null);
        else if (!typed) select(null);
        return;
      }
      if (typed) return; // fields keep their own undo, Delete and Esc
      if (mod && k === "z") {
        e.preventDefault();
        dispatch({ type: e.shiftKey ? "redo" : "undo" });
      } else if (mod && k === "y") {
        e.preventDefault();
        dispatch({ type: "redo" });
      } else if (e.key === "Delete") {
        const s = stateRef.current.sel;
        if (s && !readOnly) {
          e.preventDefault();
          dispatch({ type: "remove", id: s });
        }
      }
    },
    [menu, select, dispatch, readOnly],
  );
  useEffect(() => {
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onKey]);

  // ---- canvas toolbar actions ----
  const chrome = useMemo<ChromeActions>(
    () => ({
      up: (id) => dispatch({ type: "moveUp", id }),
      down: (id) => dispatch({ type: "moveDown", id }),
      settings: () => setPanelOpen(true),
      duplicate: (id) => dispatch({ type: "duplicate", id }),
      remove: (id) => dispatch({ type: "remove", id }),
      plus: (id, anchor) => {
        const kind = findPath(pageRef.current, id)?.kind;
        if (!kind) return;
        const r = anchor.getBoundingClientRect();
        setMenu((m) =>
          m?.id === id
            ? null
            : { id, kind, x: r.left + r.width / 2, y: r.bottom },
        );
      },
      dragStart: (id, e) => {
        if (readOnly || e.button !== 0) return;
        const f = findPath(pageRef.current, id);
        if (!f || f.kind === "col") return;
        e.preventDefault(); // no text selection, no focus shuffle
        cancelDrag.current = beginDrag(
          {
            mode: "move",
            kind: f.kind,
            id,
            label: "Move: " + nodeLabel(f.node),
          },
          e.nativeEvent,
          dragEnv,
          e.currentTarget,
        );
      },
    }),
    [dispatch, readOnly, dragEnv],
  );

  // ---- drag and drop: the Add flyout tiles start a new node ----
  const tileSource = useCallback((t: Element): DragSource | null => {
    const q = (a: string) => t.closest<HTMLElement>(`[${a}]`);
    const el = q("data-addel");
    if (el) {
      const type = el.dataset.addel as ElementType;
      return {
        mode: "new",
        kind: "el",
        make: () => newElement(type),
        label: ELEMENT_INFO[type]?.label ?? type,
      };
    }
    const row = q("data-addrow");
    if (row) {
      const p = row.dataset.addrow as Preset;
      return {
        mode: "new",
        kind: "row",
        make: () => newRow(p),
        label: presetLabel(p) + " row",
      };
    }
    const sec = q("data-addsec");
    if (sec) {
      const w = sec.dataset.addsec as Section["width"];
      return {
        mode: "new",
        kind: "sec",
        make: () => newSection(w),
        label: w + " section",
      };
    }
    const lib = q("data-lib");
    const pb =
      lib &&
      PREBUILT.find(
        (x) => x.category === lib.dataset.lib && x.name === lib.dataset.name,
      );
    if (pb)
      return {
        mode: "new",
        kind: "sec",
        make: () => freshCopy(pb.build()),
        label: pb.name,
      };
    return null;
  }, []);
  const onTileDown = (e: React.PointerEvent) => {
    if (readOnly || e.button !== 0) return;
    // a native image/link drag must not hijack the pointer drag
    if (
      (e.target as Element).closest(
        "[data-addel],[data-addrow],[data-addsec],[data-lib]",
      )
    )
      e.preventDefault();
    const tile = (e.target as Element).closest(
      "[data-addel],[data-addrow],[data-addsec],[data-lib]",
    );
    const src = tile && tileSource(tile);
    if (src) cancelDrag.current = beginDrag(src, e.nativeEvent, dragEnv, tile);
  };

  const flyActions: FlyActions = {
    selectNode: (id) => select(id, true),
    insertSection: (w) => insertSection(newSection(w)),
    insertPrebuilt: (p: Prebuilt) => insertSection(freshCopy(p.build())),
    insertRow: (p) => insertRow(p),
    insertElement: (t) => insertElement(t),
    switchStep: (id) => void go(`/sites/editor/${id}`),
    addStep: async (input) => {
      // Same queue as the settings saves: both use (and bump) the site version.
      const run = settingsQ.current.then(() =>
        addStepAction(siteId, siteVersionRef.current, input),
      );
      settingsQ.current = run.then(
        () => undefined,
        () => undefined,
      );
      const r = await run;
      if (r.kind === "ok") {
        siteVersionRef.current = r.version;
        setSteps(r.steps);
        toast("Step added.");
        return null;
      }
      if (r.kind === "conflict") {
        stop("Changed by someone else — reload");
        return "Changed by someone else — reload";
      }
      return r.message;
    },
    editPopup: (id) => {
      setPopupId(id);
      select(null);
    },
    addPopup: (name) => dispatch({ type: "addPopup", name, trigger: "button" }),
    updatePopup: (id, patch) => dispatch({ type: "updatePopup", id, patch }),
    changeSettings,
    editValue,
    createValue,
    removeValue,
  };

  const valueMap = useMemo(
    () => Object.fromEntries(values.map((v) => [v.key, v.value])),
    [values],
  );
  const current = steps.find((s) => s.id === pageId);
  const whole = popupId ? null : wholePageBlock(state.page);
  const dirty = state.page !== saved;
  const status =
    phase === "conflict"
      ? { text: "Changed by someone else", bad: true }
      : readOnly
        ? { text: "Read-only", bad: false }
        : phase === "error"
          ? { text: "Not saved", bad: true }
          : dirty || phase === "saving"
            ? { text: "Saving…", bad: false }
            : {
                text: phase === "saved" ? "Saved just now" : "Saved",
                bad: false,
              };
  const popup: Popup | undefined = popupId
    ? state.page.popups.find((p) => p.id === popupId)
    : undefined;

  return (
    <div className="ev2">
      <link rel="stylesheet" href={FONTS_URL} precedence="default" />
      <TopBar
        siteName={props.siteName}
        status={status}
        readOnly={readOnly}
        steps={steps}
        pageId={pageId}
        dev={dev}
        canUndo={state.past.length > 0}
        canRedo={state.future.length > 0}
        publishing={publishing}
        stopped={phase === "conflict"}
        onBack={() => void go(`/sites/funnel/${siteId}`)}
        onStep={(id) => id !== pageId && void go(`/sites/editor/${id}`)}
        onDev={setDev}
        onUndo={() => dispatch({ type: "undo" })}
        onRedo={() => dispatch({ type: "redo" })}
        onPreview={() => void preview()}
        onPublish={() => void publish()}
      />
      <div>
        {readOnly && (
          <p className="banner warn">
            Read-only: you can look around, but nothing is saved.
          </p>
        )}
        {banner && (
          <div role="status" className={`banner ${banner.kind}`}>
            {banner.text}{" "}
            {banner.reload ? (
              <button type="button" onClick={() => location.reload()}>
                Reload
              </button>
            ) : (
              <button
                type="button"
                aria-label="Dismiss"
                onClick={() => setBanner(null)}
              >
                Dismiss
              </button>
            )}
            {banner.list && (
              <ul>
                {banner.list.map((x, i) => (
                  <li key={i}>
                    {x}
                    {/privacy policy link/i.test(x) && (
                      <>
                        {" "}
                        <button
                          type="button"
                          className="underline"
                          onClick={() =>
                            void go(
                              `/sites/funnel/${siteId}?tab=settings#details`,
                            )
                          }
                        >
                          Open the site settings
                        </button>
                      </>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
        {popup && (
          <div className="banner pop">
            <span>Editing popup: {popup.name}</span>
            <span>·</span>
            <button
              type="button"
              onClick={() => {
                setPopupId(null);
                select(null);
              }}
            >
              Back to page
            </button>
          </div>
        )}
      </div>
      <div className="main" onPointerDown={onTileDown}>
        <Flyout
          fly={fly}
          onFly={setFly}
          readOnly={readOnly}
          page={state.page}
          popupId={popupId}
          sel={state.sel}
          steps={steps}
          pageId={pageId}
          basePath={props.basePath}
          domain={props.domain}
          path={props.path}
          settings={settings}
          values={values}
          valueMap={valueMap}
          addCat={addCat}
          onAddCat={setAddCat}
          libCat={libCat}
          onLibCat={setLibCat}
          a={flyActions}
        />
        <main
          className="stage"
          id="stage"
          onClick={(e) => e.target === e.currentTarget && select(null)}
        >
          <div className="addr">
            <span>
              <Globe aria-hidden="true" />
              {props.domain}
              {props.path === "/" ? "/" : props.path}
              <b className={`live${current?.livePath ? "" : "draft"}`}>
                {current?.livePath ? "Live" : "Draft"}
              </b>
            </span>
          </div>
          {whole ? (
            <WholePage
              pageId={pageId}
              savedHtml={wholePageBlock(saved)?.html ?? ""}
              dev={dev}
              readOnly={readOnly}
              onEditCode={() => {
                select(whole.id);
                setPanelOpen(true);
              }}
            />
          ) : (
            <Canvas
              page={state.page}
              popupId={popupId}
              sel={state.sel}
              dev={dev}
              pageId={pageId}
              steps={steps}
              settings={settings}
              values={valueMap}
              valueList={values}
              onText={(id, text) => {
                const f = findPath(pageRef.current, id);
                if (f?.node.kind !== "el") return;
                // Same schema as the server: an empty or over-long text is refused here, the old text stays.
                const props = {
                  ...(f.node.props as Record<string, unknown>),
                  text,
                };
                const r = elementPropsSchema(f.node.type)?.safeParse(props);
                if (!r?.success)
                  return toast(
                    text.trim() === ""
                      ? "This text can't be empty, so it was kept as it was."
                      : `Text not saved: ${r?.error.issues[0]?.message ?? "invalid"}`,
                  );
                dispatch({ type: "update", id, patch: { props } });
              }}
              note={toast}
              readOnly={readOnly}
              empty={
                (popup ? popup.sections : state.page.sections).length === 0
              }
              onEmptyAdd={(a) => {
                const r = a.getBoundingClientRect();
                setMenu({
                  id: "",
                  kind: "sec",
                  x: r.left + r.width / 2,
                  y: r.bottom,
                });
              }}
              scrollTo={scrollTo}
              onSelect={(id) => select(id)}
              onKey={onKey}
              chrome={chrome}
            />
          )}
        </main>
        <RightPanel
          state={state}
          dispatch={dispatch}
          dev={dev}
          steps={steps}
          classes={props.classes}
          readOnly={readOnly}
          open={panelOpen}
          onClose={() => setPanelOpen(false)}
          popupName={popup?.name ?? null}
          onSelect={(id) => select(id, true)}
          page={{
            name: props.pageName,
            address: `${props.domain}${props.path === "/" ? "/" : props.path}`,
            live: !!current?.livePath,
          }}
          onFly={setFly}
        />
      </div>
      {menu && (
        <InsertMenu
          menu={menu}
          onClose={() => setMenu(null)}
          onSection={(w) => insertSection(newSection(w), menu.id)}
          onLibrary={() => {
            insertAfter.current = menu.id;
            setAddCat("Prebuilt sections");
            setFly("add");
            setMenu(null);
          }}
          onRow={(p) => insertRow(p, plusTarget(state.page, menu.id, "row"))}
          onElement={(t) =>
            insertElement(t, plusTarget(state.page, menu.id, menu.kind))
          }
        />
      )}
      {toastMsg && (
        <div className="toast" role="status">
          {toastMsg}
        </div>
      )}
    </div>
  );
}
