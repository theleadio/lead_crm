import { withCapture } from "../from-capture.ts";
import type { FunnelSpec } from "../kit.ts";
import { spec as agenticEn } from "./ai-agentic-automation-en.ts";
import { spec as fullStackCn } from "./ai-full-stack-cn.ts";
import { EVENT_SPECS } from "./free-events.ts";
import { GENERATED } from "./generated.ts";

export const SPECS: FunnelSpec[] = [
  agenticEn,
  fullStackCn,
  // The hand-built CN full-stack page replaces the generated one of the same slug.
  ...GENERATED.filter((s) => s.slug !== fullStackCn.slug),
]
  .map(withCapture)
  .concat(EVENT_SPECS);
