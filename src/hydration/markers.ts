/// <reference lib="dom" />

/**
 * SinwanJS Hydration — Marker Protocol
 *
 * Constants and helpers for the hydration marker format. This file is the
 * single source of truth for marker strings. The default `HydrationAdapter`
 * is built from these constants and exported for use by the SSR renderer and
 * the hydration walker.
 *
 * Marker format:
 *
 *   data-sinwan-id="c0"             — component boundary
 *   <!--sinwan-t:0-->val<!--/sinwan-t-->  — reactive text boundary
 *   data-sinwan-ev="click:0"        — event binding reference
 */

import type { HydrationAdapter } from "./adapter.ts";
export type { HydrationAdapter };

// ─── Constants ─────────────────────────────────────────────

/** Attribute on the root element of each component instance. */
export const COMP_ID_ATTR = "data-sinwan-id";

/** Prefix for component IDs. */
export const COMP_ID_PREFIX = "c";

/** Opening comment prefix for reactive text slots: `sinwan-t:N` */
export const TEXT_MARKER_OPEN = "sinwan-t:";

/** Closing comment for reactive text slots. */
export const TEXT_MARKER_CLOSE = "/sinwan-t";

/**
 * Comments around trusted HTML (`safeHtml`, `raw`) in hydratable output:
 * `<!--sinwan-h--><b>html</b><!--/sinwan-h-->`, so hydration knows how many
 * server nodes the HTML produced.
 */
export const TRUSTED_HTML_MARKER_OPEN = "sinwan-h";
export const TRUSTED_HTML_MARKER_CLOSE = "/sinwan-h";

/** Trusted HTML wrapped in its hydration markers. */
export function trustedHtmlWithMarkers(html: string): string {
  return `<!--${TRUSTED_HTML_MARKER_OPEN}-->${html}<!--${TRUSTED_HTML_MARKER_CLOSE}-->`;
}

/**
 * Async marker: the hydratable server renderers wrap what an async component
 * (or an awaited promise child) rendered in
 * `<!--sinwan-a-->…<!--/sinwan-a-->`, so hydration knows which server nodes
 * belong to it and hydrates them in place once its promise resolves.
 */
export const ASYNC_MARKER_OPEN = "sinwan-a";
export const ASYNC_MARKER_CLOSE = "/sinwan-a";

export function asyncWithMarkers(html: string): string {
  return `<!--${ASYNC_MARKER_OPEN}-->${html}<!--${ASYNC_MARKER_CLOSE}-->`;
}

/**
 * Suspended marker: a component whose setup threw a promise on the server
 * (`lazy`, `use(promise)`) was rendered once that promise settled; its HTML
 * is wrapped in `<!--sinwan-s:<tree position>-->…<!--/sinwan-s-->`. The
 * position says which component the nodes belong to (a component and its
 * first child start at the same node), so hydration keeps them while the
 * browser waits for the same promise.
 */
export const SUSPENDED_MARKER_PREFIX = "sinwan-s:";
export const SUSPENDED_MARKER_CLOSE = "/sinwan-s";

/** The open marker's data for the component at tree position `idPath`. */
export function suspendedMarkerOpen(idPath: string): string {
  return `${SUSPENDED_MARKER_PREFIX}${idPath}`;
}

export function suspendedWithMarkers(html: string, idPath: string | undefined): string {
  if (idPath === undefined) return html;
  return `<!--${suspendedMarkerOpen(idPath)}-->${html}<!--${SUSPENDED_MARKER_CLOSE}-->`;
}

/**
 * Late markers: with the `late` option, the content of a `<Suspense>` stands
 * between `<!--sinwan-lr:ID-->` and `<!--/sinwan-l:ID-->`. While it is still to
 * come the fallback stands there and the first comment is `sinwan-l:ID`, and
 * `sinwan-lx:ID` when it does not come and the browser renders it.
 */
export const LATE_WAITING_PREFIX = "sinwan-l:";
export const LATE_READY_PREFIX = "sinwan-lr:";
export const LATE_MISSING_PREFIX = "sinwan-lx:";
export const LATE_CLOSE_PREFIX = "/sinwan-l:";

/** The place of a late part that the comment `data` opens, and its ID (`undefined`: another comment). */
export function parseLateMarker(data: string): { place: LatePlace; id: string } | undefined {
  for (const place of ["ready", "waiting", "missing"] as const) {
    const prefix = LATE_PREFIXES[place];
    if (data.startsWith(prefix)) return { place, id: data.slice(prefix.length) };
  }
  return undefined;
}

/** What stands at the place of a late part: its content, or its fallback. */
export type LatePlace = "ready" | "waiting" | "missing";

const LATE_PREFIXES: Record<LatePlace, string> = {
  ready: LATE_READY_PREFIX,
  waiting: LATE_WAITING_PREFIX,
  missing: LATE_MISSING_PREFIX,
};

export function lateWithMarkers(html: string, id: string, place: LatePlace): string {
  return `<!--${LATE_PREFIXES[place]}${id}-->${html}<!--${LATE_CLOSE_PREFIX}${id}-->`;
}

/** The ID of a late part: `useId`'s prefix (safe in a comment and an attribute) and its tree position. */
export function latePartId(identifierPrefix: string, idPath: string): string {
  return encodeURIComponent(identifierPrefix) + idPath;
}

/**
 * The position of the late part in whose content the position `idPath` is
 * (`"0.S1.0"` is in `"0.S1"`), `undefined` for the page itself. A fallback
 * (`"0.S1.F.0"`) belongs to what is around its part.
 */
export function latePartPath(idPath: string): string | undefined {
  const steps = idPath.split(".");
  for (let at = steps.length - 1; at > 0; at--) {
    if (steps[at]?.startsWith("S") && steps[at + 1] !== "F") return steps.slice(0, at + 1).join(".");
  }
  return undefined;
}

/**
 * Error boundary markers: what an `<ErrorBoundary>` rendered stands between
 * `<!--sinwan-e-->` (its content) or `<!--sinwan-ef-->` (its fallback, because
 * the content failed on the server) and `<!--/sinwan-e-->`.
 */
export const ERROR_BOUNDARY_MARKER_OPEN = "sinwan-e";
export const ERROR_BOUNDARY_MARKER_FAILED = "sinwan-ef";
export const ERROR_BOUNDARY_MARKER_CLOSE = "/sinwan-e";

/** The comments around what an `<ErrorBoundary>` rendered. */
export function errorBoundaryMarkers(failed: boolean): { open: string; close: string } {
  return {
    open: `<!--${failed ? ERROR_BOUNDARY_MARKER_FAILED : ERROR_BOUNDARY_MARKER_OPEN}-->`,
    close: `<!--${ERROR_BOUNDARY_MARKER_CLOSE}-->`,
  };
}

/** Opening comment for reactive function blocks: `sinwan-r` */
export const FUNCTION_MARKER_OPEN = "sinwan-r";

/** Closing comment for reactive function blocks. */
export const FUNCTION_MARKER_CLOSE = "/sinwan-r";

/** Attribute for event binding references. */
export const EVENT_ATTR = "data-sinwan-ev";

// ─── Server-side marker generation ────────────────────────

/** Build a component ID string, e.g. `"c0"`. */
export function compId(index: number): string {
  return `${COMP_ID_PREFIX}${index}`;
}

/** Build an opening text marker comment string. */
export function textMarkerOpen(index: number): string {
  return `<!--${TEXT_MARKER_OPEN}${index}-->`;
}

/** Build a closing text marker comment string. */
export function textMarkerCloseStr(): string {
  return `<!--${TEXT_MARKER_CLOSE}-->`;
}

/** Build an opening function block marker comment string. */
export function functionMarkerOpen(): string {
  return `<!--${FUNCTION_MARKER_OPEN}-->`;
}

/** Build a closing function block marker comment string. */
export function functionMarkerCloseStr(): string {
  return `<!--${FUNCTION_MARKER_CLOSE}-->`;
}

/** Build an event attribute value, e.g. `"click:0"`. */
export function eventAttrValue(event: string, index: number): string {
  return `${event}:${index}`;
}

// ─── Client-side marker parsing ───────────────────────────

/**
 * Check if a comment node is a reactive text opening marker.
 * Returns the slot index, or -1 if not a marker.
 */
export function parseTextOpenMarker(node: Comment): number {
  const data = node.data;
  if (data.startsWith(TEXT_MARKER_OPEN)) {
    const idx = parseInt(data.slice(TEXT_MARKER_OPEN.length), 10);
    return Number.isNaN(idx) ? -1 : idx;
  }
  return -1;
}

/**
 * Check if a comment node is a reactive text closing marker.
 */
export function isTextCloseMarker(node: Comment): boolean {
  return node.data === TEXT_MARKER_CLOSE;
}

/**
 * Check if a comment node is a reactive function block opening marker.
 */
export function isFunctionOpenMarker(node: Comment): boolean {
  return node.data === FUNCTION_MARKER_OPEN;
}

/**
 * Check if a comment node is a reactive function block closing marker.
 */
export function isFunctionCloseMarker(node: Comment): boolean {
  return node.data === FUNCTION_MARKER_CLOSE;
}

/**
 * Parse `data-sinwan-ev` attribute value into event entries.
 * Format: `"click:0"` or `"click:0,input:1"` for multiple.
 * Returns array of `[eventName, handlerIndex]` tuples.
 */
export function parseEventAttr(value: string): [string, number][] {
  const pairs = value.split(",");
  const result = new Array<[string, number]>(pairs.length);

  for (let i = 0; i < pairs.length; i++) {
    const pair = pairs[i];
    const colonIndex = pair.indexOf(":");

    result[i] = [pair.slice(0, colonIndex), Number(pair.slice(colonIndex + 1))];
  }

  return result;
}

/**
 * Parse `data-sinwan-id` into the component index.
 * e.g., `"c3"` → `3`
 */
export function parseCompId(value: string): number {
  return parseInt(value.slice(COMP_ID_PREFIX.length), 10);
}

// ─── Default HydrationAdapter ───────────────────────────────

/**
 * Default adapter implementing the Sinwan marker protocol.
 *
 * Exported as a singleton so all hydration producers and consumers use the
 * same format by default. Tests can inject a custom adapter to validate the
 * abstraction without changing the rest of the framework.
 */
export const DEFAULT_HYDRATION_ADAPTER: HydrationAdapter = {
  componentAttr: COMP_ID_ATTR,
  eventAttr: EVENT_ATTR,

  emitComponentMarker(index) {
    return `${COMP_ID_ATTR}="${compId(index)}"`;
  },

  emitEventMarker(bindings) {
    return `${EVENT_ATTR}="${bindings.map(([event, idx]) => eventAttrValue(event, idx)).join(",")}"`;
  },

  emitTextOpenMarker(index) {
    return textMarkerOpen(index);
  },

  emitTextCloseMarker() {
    return textMarkerCloseStr();
  },

  emitFunctionOpenMarker() {
    return functionMarkerOpen();
  },

  emitFunctionCloseMarker() {
    return functionMarkerCloseStr();
  },

  parseComponentMarker(el) {
    const value = el.getAttribute(COMP_ID_ATTR);
    if (value == null) return null;
    return parseCompId(value);
  },

  parseEventMarker(value) {
    return parseEventAttr(value);
  },

  parseTextOpenMarker(node) {
    return parseTextOpenMarker(node);
  },

  isTextCloseMarker(node) {
    return isTextCloseMarker(node);
  },

  isFunctionOpenMarker(node) {
    return isFunctionOpenMarker(node);
  },

  isFunctionCloseMarker(node) {
    return isFunctionCloseMarker(node);
  },

  stripMarkers(html) {
    return html
      .replace(/\s+data-sinwan-id="c\d+"/g, "")
      .replace(/\s+data-sinwan-ev="[^"]*"/g, "")
      .replace(/<!--sinwan-t:\d+-->/g, "")
      .replace(/<!--\/sinwan-t-->/g, "")
      .replace(/<!--sinwan-r-->/g, "")
      .replace(/<!--\/sinwan-r-->/g, "")
      .replace(/<!--sinwan-h-->/g, "")
      .replace(/<!--\/sinwan-h-->/g, "")
      .replace(/<!--sinwan-a-->/g, "")
      .replace(/<!--\/sinwan-a-->/g, "")
      .replace(/<!--(?:sinwan-ef?|\/sinwan-e)-->/g, "")
      .replace(/<!--sinwan-s:[\w.]*-->/g, "")
      .replace(/<!--\/sinwan-s-->/g, "")
      .replace(/<!--(?:sinwan-l[rx]?|\/sinwan-l):[^>]*-->/g, "")
      .replace(/\s+data-sinwan-activity="[^"]*"/g, "")
      .replace(/\s+data-sinwan-root="[^"]*"/g, "")
      .replace(/\s+data-sinwan-island="[^"]*"/g, "")
      .replace(/\s+data-sinwan-island-props="[^"]*"/g, "")
      .replace(/\s+data-sinwan-island-path="[^"]*"/g, "")
      .replace(/\s+data-sinwan-head="[^"]*"/g, "");
  },
};
