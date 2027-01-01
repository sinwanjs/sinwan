/**
 * Sinwan Server — Public API
 *
 * Server-side rendering, streaming, and hydration marker injection.
 */

export {
  renderToString,
  renderPage,
  renderToHydratablePage,
  registerPage,
  getPage,
  hasPage,
  isSlots,
} from "./renderer.ts";

export {
  streamPage,
  streamHydratablePage,
  streamHydratableNode,
} from "./stream.ts";
export type { StreamRenderOptions } from "./stream.ts";

export type { LateOptions, LateAnswer } from "./late.ts";
export { LATE_SCRIPT_HASH } from "../hydration/late-script.ts";

export {
  renderToHydratableString,
  renderNodeToHydratableString,
} from "./hydration-markers.ts";

export { renderShell, streamShell, prepareShell } from "./shell.ts";
export type { ShellOptions, ShellScript, ShellStylesheet } from "./shell.ts";

export { getSSRFetchData } from "../event/ssr-context.ts";
export type { FetchCacheEntry } from "../event/ssr-context.ts";
