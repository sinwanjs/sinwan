/**
 * SinwanJS Server — Hydration-Aware SSR Renderer
 *
 * Enhanced `renderToString` that injects hydration markers:
 *
 *   data-sinwan-id="c0"             — component boundary
 *   <!--sinwan-t:0-->val<!--/sinwan-t-->  — reactive text boundary
 *   data-sinwan-ev="click:0"        — event binding reference
 *
 * Usage:
 *   const html = await renderToHydratableString(App, { name: "World" });
 *   // → '<div data-sinwan-id="c0"><p>Count: <!--sinwan-t:0-->5<!--/sinwan-t--></p>...</div>'
 */

import {
  HTML_CONTENT_PROPS,
  htmlContentOf,
  propsHtmlContent,
} from "../common/html-content.ts";
import type { SinwanElement, SinwanNode, SinwanComponent } from "../types.ts";
import { HtmlEscapedString, escapeHtml } from "../common/escaper.ts";
import { markSelectedOptions, renderServerAttribute } from "./attribute-utils.ts";
import { renderNodeS } from "./renderer.ts";
import { SELECT_VALUE_PROP } from "../common/element-markers.ts";
import { isSignal } from "../reactivity/signal.ts";
import { isComputed } from "../reactivity/computed.ts";
import {
  DEFAULT_HYDRATION_ADAPTER as adapter,
  asyncWithMarkers,
  errorBoundaryMarkers,
  suspendedWithMarkers,
  trustedHtmlWithMarkers,
} from "../hydration/markers.ts";
import { isEventProp, toEventName } from "../renderer/events.ts";
import { type TemplateDef } from "../renderer/template-protocol.ts";
import {
  isServerTemplateResult,
  isBindingDescriptor,
} from "../renderer/template.ts";
import { resolve } from "../reactivity/index.ts";
import { createPartScope, nextScopePath, type ComponentInstance } from "../component/instance.ts";
import {
  createServerHost,
  createServerRender,
  finishServerRender,
  placeElement,
  runServerComponent,
  type ServerRender,
  type ServerRenderOptions,
} from "./component.ts";
import {
  ISLAND_TAG,
  ISLAND_ATTR,
  ISLAND_PROPS_ATTR,
  ISLAND_PATH_ATTR,
  isIslandElement,
  escapeIslandPropsJson,
  islandPropsJson,
  type IslandElement,
} from "../component/island.ts";
import {
  Dynamic,
  ErrorBoundary,
  For,
  Index,
  Key,
  Match,
  Portal,
  Switch,
  Show,
  Virtual,
  isDynamicElement,
  isErrorBoundaryElement,
  isForElement,
  isIndexElement,
  isKeyElement,
  isMatchElement,
  isPortalElement,
  isShowElement,
  isSwitchElement,
  isVirtualElement,
  isActivityElement,
  isSuspenseElement,
  isViewTransitionElement,
} from "../control-flow/identity.ts";
import { Visible } from "../control-flow/components/visible/factory.ts";
import { renderActivityElement } from "../control-flow/components/activity/ssr.ts";
import { renderDynamicElement } from "../control-flow/components/dynamic/ssr.ts";
import { renderErrorBoundaryNode } from "../control-flow/components/error-boundary/ssr.ts";
import { resolveForRenderNodes } from "../control-flow/components/for/ssr.ts";
import { resolveIndexRenderNodes } from "../control-flow/components/index/ssr.ts";
import { resolveKeyRenderNode } from "../control-flow/components/key/ssr.ts";
import { resolveMatchRenderNode } from "../control-flow/components/match/ssr.ts";
import { renderPortalElement } from "../control-flow/components/portal/ssr.ts";
import { resolveShowRenderNode } from "../control-flow/components/show/ssr.ts";
import { resolveSuspenseRenderNode } from "../control-flow/components/suspense/ssr.ts";
import { resolveSwitchRenderNode } from "../control-flow/components/switch/ssr.ts";
import { resolveViewTransitionRenderNode } from "../control-flow/components/view-transition/ssr.ts";
import { renderVirtualHtml } from "../control-flow/components/virtual/ssr.ts";
import { resolveVisibleRenderNode } from "../control-flow/components/visible/ssr.ts";

const STATE_GETTER_MARKER = Symbol.for("sinwan.state_getter");

// ─── Hydration context ─────────────────────────────────────

/** Hydration marker counters, shared by a whole render (and each island's own). */
export interface HydrationMarkerCounters {
  componentIndex: number;
  textIndex: number;
  eventIndex: number;
}

/** Where a hydratable render is: its counters, the owning component, the render. */
export interface HydrationContext {
  markers: HydrationMarkerCounters;
  /** The component instance that owns the nodes being rendered. */
  owner: ComponentInstance;
  render: ServerRender;
}

export function createMarkerCounters(): HydrationMarkerCounters {
  return { componentIndex: 0, textIndex: 0, eventIndex: 0 };
}

function ssrReset(): void {
  void 0;
}

// ─── Public API ────────────────────────────────────────────

/**
 * Render a component to an HTML string with hydration markers. A component
 * whose setup starts `useFetch` requests is set up again once they are done,
 * so the HTML contains the data; `options.out.fetchData` receives it.
 */
export async function renderToHydratableString(
  component: SinwanComponent<any>,
  props?: Record<string, unknown>,
  options?: ServerRenderOptions,
): Promise<string> {
  const render = createServerRender(options);
  try {
    const { instance, result, suspended } = await runServerComponent(
      component,
      props ?? {},
      null,
      render,
    );
    const ctx: HydrationContext = {
      markers: createMarkerCounters(),
      owner: instance,
      render,
    };
    const html = await renderComponentResultH(result, ctx);
    return suspended ? suspendedWithMarkers(html, instance.idPath) : html;
  } finally {
    finishServerRender(render);
  }
}

/**
 * Render a raw SinwanNode tree with hydration markers, under a hidden root
 * instance (hydrate it with a component that returns the same tree).
 */
export async function renderNodeToHydratableString(
  node: SinwanNode,
  options?: ServerRenderOptions,
): Promise<string> {
  const render = createServerRender(options);
  try {
    const ctx: HydrationContext = {
      markers: createMarkerCounters(),
      owner: createServerHost(render),
      render,
    };
    return node instanceof Promise
      ? asyncWithMarkers(await renderNodeH(await node, ctx))
      : await renderNodeH(node, ctx);
  } finally {
    finishServerRender(render);
  }
}

// ─── Internal rendering ────────────────────────────────────

const VOID_ELEMENTS = new Set([
  "area",
  "base",
  "br",
  "col",
  "embed",
  "hr",
  "img",
  "input",
  "link",
  "meta",
  "param",
  "source",
  "track",
  "wbr",
]);

/** What a reactive child stands for right now: finished HTML, or a node still to be rendered. */
export type ReactiveContent = { readonly html: string } | { readonly node: SinwanNode };

function markedText(value: string, markers: HydrationMarkerCounters): ReactiveContent {
  const open = adapter.emitTextOpenMarker(markers.textIndex++);
  return { html: `${open}${escapeHtml(value)}${adapter.emitTextCloseMarker()}` };
}

function markedFunction(value: string): ReactiveContent {
  return {
    html: `${adapter.emitFunctionOpenMarker()}${escapeHtml(value)}${adapter.emitFunctionCloseMarker()}`,
  };
}

/**
 * Read a signal, computed, state getter, binding descriptor or 0-arity getter
 * among the children of an element; `null` for every other node. A value behind
 * several of them (a getter prop handed on as `{() => props.label}`) is read all
 * the way, as `mount` does. Scalars are wrapped in markers, so they are not
 * collapsed into adjacent text nodes.
 */
export function reactiveContentH(
  node: SinwanNode,
  markers: HydrationMarkerCounters,
): ReactiveContent | null {
  if (isSignal(node) || isComputed(node)) {
    const value: unknown = resolve(node);
    if (value != null && typeof value === "object") return { node: value as SinwanNode };
    return markedText(value == null || typeof value === "boolean" ? "" : String(value), markers);
  }
  if (isBindingDescriptor(node)) {
    return reactiveContentH((node as any).getter as SinwanNode, markers);
  }
  if (typeof node !== "function") return null;
  if ((node as any)[STATE_GETTER_MARKER]) {
    const value = resolve(node) as SinwanNode;
    return typeof value === "string" || typeof value === "number"
      ? markedText(String(value), markers)
      : { node: value };
  }
  if ((node as any).length !== 0) return null;
  const value = resolve(node) as SinwanNode;
  if (value == null || typeof value === "boolean") return markedFunction("");
  if (typeof value === "string" || typeof value === "number") return markedFunction(String(value));
  return { node: value };
}

/**
 * Render a node with hydration markers.
 */
export async function renderNodeH(
  node: SinwanNode,
  ctx: HydrationContext,
): Promise<string> {
  if (node == null || typeof node === "boolean") return "";

  if (typeof node === "string") return escapeHtml(node);
  if (typeof node === "number") return String(node);

  if (node instanceof HtmlEscapedString) return trustedHtmlWithMarkers(node.value);

  const reactive = reactiveContentH(node, ctx.markers);
  if (reactive) {
    return "html" in reactive ? reactive.html : await renderNodeH(reactive.node, ctx);
  }

  if (Array.isArray(node)) {
    // replace map/Promise.all with for loop to avoid creating an intermediate array
    const promises: Promise<string>[] = [];
    for (let i = 0; i < node.length; i++) {
      promises.push(renderNodeH(node[i], ctx));
    }
    const results = await Promise.all(promises);
    let output = "";
    for (let i = 0; i < results.length; i++) {
      output += results[i];
    }
    return output;
  }

  if (node instanceof Promise) {
    const owner = createPartScope(ctx.owner, nextScopePath(ctx.owner, "P"));
    return asyncWithMarkers(await renderNodeH(await node, { ...ctx, owner }));
  }

  // Compiler-generated server template result (no DOM available). Serialize
  // the static shell with hydration markers for each dynamic slot, so the
  // client hydration walker can attach to the resulting DOM.
  if (isServerTemplateResult(node)) {
    return renderServerTemplateH(node.def, node.dynamics, ctx);
  }

  if (typeof node === "object" && "tag" in node) {
    return renderElementH(node, ctx, false);
  }

  return escapeHtml(String(node));
}

/**
 * Serialize a compiler-hoisted template (server-side) into HTML with hydration
 * markers.
 *
 * The compiler emits two kinds of placeholders in `def.html`:
 * - `<!--s:N-->` comment markers for `child` slots (N is the Nth child slot).
 * - ` name=""` empty-attribute placeholders for `attr` and `event` slots.
 *
 * This function resolves each dynamic value and weaves it into the static HTML:
 * - `child` slots: scalar reactive values (signals/computed/getters) are wrapped
 *   in `<!--sinwan-t:N-->…<!--/sinwan-t-->` so the client can bind them.
 *   Non-scalar values (elements, components, arrays) are rendered recursively.
 * - `attr` slots: the ` name=""` placeholder is replaced with the resolved
 *   attribute value.
 * - `event` slots: the ` onEvent=""` placeholder is replaced with
 *   `data-sinwan-ev="event:N"`.
 */
/**
 * A compiler server template with hydration markers (event indices, text
 * markers), sharing `ctx` with the surrounding render or stream.
 */
export function renderServerTemplateH(
  def: TemplateDef,
  dynamics: unknown[],
  ctx: HydrationContext,
): Promise<string> {
  return fillServerTemplate(def, dynamics, {
    event: (eventName) =>
      ` ${adapter.eventAttr}="${eventName}:${ctx.markers.eventIndex++}"`,
    child: (value) => renderServerTemplateChild(value, ctx),
  });
}

/** How `fillServerTemplate` renders event and child slots. */
export interface ServerTemplateSlots {
  /** Attribute text for an event slot (`click`), or "" to drop it. */
  event: (eventName: string) => string;
  /** HTML for a child slot's value. */
  child: (value: unknown) => Promise<string>;
}

/**
 * Serialize a compiler server template (`_$createTemplate` without a DOM):
 * attribute slots get their current values, event and child slots are
 * rendered by `slots`. Used with hydration markers by the hydratable renderers
 * and without them by `renderToString`.
 */
export async function fillServerTemplate(
  def: TemplateDef,
  dynamics: unknown[],
  slots: ServerTemplateSlots,
): Promise<string> {
  const pieces = splitServerTemplate(def, dynamics, slots.event);
  const children = await Promise.all(pieces.values.map(slots.child));
  let html = pieces.html[0]!;
  for (let i = 0; i < children.length; i++) html += children[i]! + pieces.html[i + 1]!;
  return html;
}

/**
 * A compiled template with its attribute and event slots filled in, cut at
 * its child slots: `html[0] values[0] html[1] values[1] … html[n]`, in
 * document order. The streams write the pieces and stream each value between.
 */
export interface ServerTemplatePieces {
  html: string[];
  values: unknown[];
}

let templateNonce = 0;

export function splitServerTemplate(
  def: TemplateDef,
  dynamics: unknown[],
  event: (eventName: string) => string,
): ServerTemplatePieces {
  let html = def.html;

  // Pass 1: resolve attr/event slots by replacing their ` name=""` placeholders.
  // Slots are in render order (matching document order), so replacing the first
  // remaining occurrence of each placeholder sequentially produces the correct
  // association. The compiler emits ` ${name}=""` for each attr/event slot.
  for (let i = 0; i < def.slots.length; i++) {
    const slot = def.slots[i]!;
    if (slot.type === "attr" && slot.name && HTML_CONTENT_PROPS.has(slot.name)) {
      // `innerHTML` / `dangerouslySetInnerHTML`: the element's content. Done
      // in this first pass, before child markers change sibling positions.
      html = removeFirst(html, ` ${slot.name}=""`);
      const content = htmlContentOf(slot.name, resolveSlotValue(dynamics[i])) ?? "";
      html = injectHtmlAtPath(html, slot.path ?? [], content);
    } else if (slot.type === "attr" && slot.name) {
      const resolved = resolveSlotValue(dynamics[i]);
      // renderServerAttribute returns the full ` name="value"` string (or
      // "" for null/false). Replace the ` name=""` placeholder with it.
      const rendered = renderServerAttribute(slot.name, resolved);
      // The compiler writes the placeholder under the HTML name
      // (`htmlFor` → ` for=""`, `defaultValue` → ` value=""`).
      const placeholder = attributePlaceholder(html, slot.name);
      if (placeholder) {
        html = replaceFirst(html, placeholder, rendered);
      } else if (rendered) {
        html = insertAttributeAtPath(html, slot.path ?? [], rendered);
      }
    } else if (slot.type === "event" && slot.name) {
      const eventName = slot.name.startsWith("on")
        ? slot.name.slice(2).toLowerCase()
        : slot.name;
      const placeholder = ` ${slot.name}=""`;
      const replacement = event(eventName);
      if (html.includes(placeholder)) {
        html = replaceFirst(html, placeholder, replacement);
      } else if (replacement) {
        html = insertAttributeAtPath(html, slot.path ?? [], replacement);
      }
    }
    // `ref` slots are client-only: no server output.
  }

  // Pass 2: put a token where each child slot goes. Slots without a marker
  // (an element's only child) are found by path, so they go first, while the
  // `<!--s:N-->` comments still occupy their sibling positions; then each
  // marker is swapped for its token.
  const nonce = `\u0000${(templateNonce++).toString(36)}${Math.random().toString(36).slice(2)}:`;
  const token = (i: number) => `${nonce}${i}\u0000`;
  const children: { slot: number; marker: string }[] = [];
  let childSlotCount = 0;
  for (let i = 0; i < def.slots.length; i++) {
    const slot = def.slots[i]!;
    if (slot.type !== "child") continue;
    children.push({ slot: i, marker: `<!--s:${childSlotCount++}-->` });
  }
  for (const child of children) {
    if (!html.includes(child.marker)) {
      html = injectHtmlAtPath(html, def.slots[child.slot]!.path, token(child.slot));
    }
  }
  for (const child of children) {
    if (html.includes(child.marker)) {
      html = replaceFirst(html, child.marker, token(child.slot));
    }
  }

  // Cut at the tokens, in document order.
  const found: { at: number; slot: number; length: number }[] = [];
  for (const child of children) {
    const text = token(child.slot);
    const at = html.indexOf(text);
    if (at !== -1) found.push({ at, slot: child.slot, length: text.length });
  }
  found.sort((a, b) => a.at - b.at);
  const pieces: ServerTemplatePieces = { html: [], values: [] };
  let from = 0;
  for (const { at, slot, length } of found) {
    pieces.html.push(html.slice(from, at));
    pieces.values.push(dynamics[slot]);
    from = at + length;
  }
  pieces.html.push(html.slice(from));
  return pieces;
}

/**
 * Replace the first `search` in `html` with `replacement`, literally: a string
 * replacement would expand `$&`, `$'` and `` $` `` in user text.
 */
function replaceFirst(html: string, search: string, replacement: string): string {
  const at = html.indexOf(search);
  if (at === -1) return html;
  return html.slice(0, at) + replacement + html.slice(at + search.length);
}

function removeFirst(html: string, search: string): string {
  return replaceFirst(html, search, "");
}

/** JSX prop names the compiler writes into template HTML under another name. */
const HTML_ATTRIBUTE_NAMES: Record<string, string> = {
  htmlFor: "for",
  className: "class",
  defaultValue: "value",
  defaultChecked: "checked",
};

/** The ` name=""` placeholder of an attribute slot present in `html`, if any. */
function attributePlaceholder(html: string, name: string): string | null {
  const own = ` ${name}=""`;
  if (html.includes(own)) return own;
  const htmlName = HTML_ATTRIBUTE_NAMES[name];
  if (htmlName === undefined) return null;
  const alias = ` ${htmlName}=""`;
  return html.includes(alias) ? alias : null;
}

/**
 * Insert an attribute into the opening tag at `path` when the compiler omitted
 * the ` name=""` placeholder (`class` and `on*` slots).
 */
function insertAttributeAtPath(
  html: string,
  path: number[],
  attr: string,
): string {
  const root = findRootElementRange(html);
  if (!root) return html;
  let range: SsrElemRange = root;
  for (let d = 0; d < path.length; d++) {
    const kids = listSsrChildNodes(html, range.openEnd, range.closeStart);
    const child = kids[path[d]!];
    if (!child || child.kind !== "element") return html;
    range = child;
  }
  let insertAt = range.openEnd;
  if (html[insertAt - 1] === ">") {
    insertAt -= html[insertAt - 2] === "/" ? 2 : 1;
  }
  return html.slice(0, insertAt) + attr + html.slice(insertAt);
}

/** Void elements that never carry child content (compiler HTML only). */
const SSR_VOID_ELEMENTS = new Set([
  "area",
  "base",
  "br",
  "col",
  "embed",
  "hr",
  "img",
  "input",
  "link",
  "meta",
  "param",
  "source",
  "track",
  "wbr",
]);

interface SsrElemRange {
  kind: "element";
  openEnd: number;
  closeStart: number;
  closeEnd: number;
}

interface SsrLeafRange {
  kind: "text" | "comment";
  start: number;
  end: number;
}

type SsrChildRange = SsrElemRange | SsrLeafRange;

/**
 * Inject `content` as the inner HTML of the element at `path`, using the same
 * path semantics as client `walkToSlot` (root = first element in the fragment).
 */
function injectHtmlAtPath(
  html: string,
  path: number[],
  content: string,
): string {
  const root = findRootElementRange(html);
  if (!root) return html;
  let range: SsrElemRange = root;
  for (let d = 0; d < path.length; d++) {
    const kids = listSsrChildNodes(html, range.openEnd, range.closeStart);
    const child = kids[path[d]!];
    if (!child || child.kind !== "element") return html;
    range = child;
  }
  return html.slice(0, range.openEnd) + content + html.slice(range.closeStart);
}

function findRootElementRange(html: string): SsrElemRange | null {
  let i = 0;
  while (i < html.length && (html[i] === " " || html[i] === "\n" || html[i] === "\t" || html[i] === "\r")) {
    i++;
  }
  if (html[i] !== "<" || html[i + 1] === "!" || html[i + 1] === "/") return null;
  const open = parseSsrOpenTag(html, i);
  if (!open) return null;
  if (open.selfClosing || SSR_VOID_ELEMENTS.has(open.tag)) {
    return {
      kind: "element",
      openEnd: open.end,
      closeStart: open.end,
      closeEnd: open.end,
    };
  }
  const closeStart = findSsrMatchingClose(html, open.end, open.tag);
  if (closeStart < 0) return null;
  return {
    kind: "element",
    openEnd: open.end,
    closeStart,
    closeEnd: closeStart + open.tag.length + 3,
  };
}

function listSsrChildNodes(
  html: string,
  from: number,
  to: number,
): SsrChildRange[] {
  const kids: SsrChildRange[] = [];
  let i = from;
  while (i < to) {
    if (html.startsWith("<!--", i)) {
      const end = html.indexOf("-->", i + 4);
      const endPos = end < 0 ? to : Math.min(end + 3, to);
      kids.push({ kind: "comment", start: i, end: endPos });
      i = endPos;
      continue;
    }
    if (html[i] === "<") {
      if (html[i + 1] === "/") break;
      const open = parseSsrOpenTag(html, i);
      if (!open) {
        i++;
        continue;
      }
      if (open.selfClosing || SSR_VOID_ELEMENTS.has(open.tag)) {
        kids.push({
          kind: "element",
          openEnd: open.end,
          closeStart: open.end,
          closeEnd: open.end,
        });
        i = open.end;
        continue;
      }
      const closeStart = findSsrMatchingClose(html, open.end, open.tag);
      if (closeStart < 0 || closeStart > to) break;
      const closeEnd = closeStart + open.tag.length + 3;
      kids.push({
        kind: "element",
        openEnd: open.end,
        closeStart,
        closeEnd,
      });
      i = closeEnd;
      continue;
    }
    let j = i + 1;
    while (j < to && html[j] !== "<") j++;
    kids.push({ kind: "text", start: i, end: j });
    i = j;
  }
  return kids;
}

function parseSsrOpenTag(
  html: string,
  start: number,
): { tag: string; end: number; selfClosing: boolean } | null {
  if (html[start] !== "<") return null;
  let i = start + 1;
  if (i >= html.length || html[i] === "/" || html[i] === "!") return null;
  const tagStart = i;
  while (i < html.length && /[A-Za-z0-9:-]/.test(html[i]!)) i++;
  if (i === tagStart) return null;
  const tag = html.slice(tagStart, i).toLowerCase();
  let selfClosing = false;
  while (i < html.length) {
    if (html[i] === ">") {
      i++;
      break;
    }
    if (html[i] === "/" && html[i + 1] === ">") {
      selfClosing = true;
      i += 2;
      break;
    }
    if (html[i] === '"' || html[i] === "'") {
      const q = html[i]!;
      i++;
      while (i < html.length && html[i] !== q) i++;
      i++;
      continue;
    }
    i++;
  }
  return { tag, end: i, selfClosing };
}

function findSsrMatchingClose(html: string, from: number, tag: string): number {
  const openRe = new RegExp(`<${tag}\\b`, "gi");
  const closeStr = `</${tag}>`;
  let depth = 1;
  let i = from;
  while (i < html.length) {
    if (html.startsWith("<!--", i)) {
      const end = html.indexOf("-->", i + 4);
      i = end < 0 ? html.length : end + 3;
      continue;
    }
    openRe.lastIndex = i;
    const openMatch = openRe.exec(html);
    const closeIdx = html.toLowerCase().indexOf(closeStr, i);
    if (closeIdx < 0) return -1;
    if (openMatch && openMatch.index < closeIdx) {
      // Nested same-tag open — advance past this open tag.
      // openRe already matched `<tag\b`, so parseSsrOpenTag cannot fail here.
      const open = parseSsrOpenTag(html, openMatch.index)!;
      if (!(open.selfClosing || SSR_VOID_ELEMENTS.has(open.tag))) depth++;
      i = open.end;
      continue;
    }
    depth--;
    if (depth === 0) return closeIdx;
    i = closeIdx + closeStr.length;
  }
  return -1;
}

/**
 * Resolve a slot value to a concrete value for attribute rendering.
 * Binding descriptors and reactive wrappers are unwrapped.
 */
function resolveSlotValue(value: unknown): unknown {
  return resolve(isBindingDescriptor(value) ? value.getter : value);
}

/** `reactiveContentH` for a child slot of a compiled template; a value that is not reactive is the node itself. */
export function templateContentH(
  value: unknown,
  markers: HydrationMarkerCounters,
): ReactiveContent {
  // Binding descriptor (explicit bindings mode): unwrap the getter, then
  // treat the resolved value as a reactive text slot.
  if (isBindingDescriptor(value)) {
    return templateContentH((value as any).getter, markers);
  }

  // Zero-arity getter (reactive-wrap mode): resolve and wrap scalars.
  if (typeof value === "function" && !isSignal(value) && !isComputed(value) && value.length === 0) {
    const v = resolve(value) as SinwanNode;
    if (v == null || typeof v === "boolean") return { html: "" };
    if (typeof v === "string" || typeof v === "number") return markedText(String(v), markers);
    return { node: v };
  }

  // Elements, components, arrays, strings, numbers → recursive render.
  return { node: value as SinwanNode };
}

export async function renderServerTemplateChild(
  value: unknown,
  ctx: HydrationContext,
): Promise<string> {
  const content = templateContentH(value, ctx.markers);
  return "html" in content ? content.html : await renderNodeH(content.node, ctx);
}

/**
 * Render an element with hydration markers.
 */
export async function renderElementH(
  element: SinwanElement,
  ctx: HydrationContext,
  isComponentRoot: boolean,
): Promise<string> {
  const { tag, props, children } = element;

  if (tag === ISLAND_TAG || isIslandElement(element)) {
    return await renderIslandHtml(element as IslandElement, ctx.owner, ctx.render);
  }

  // Fragment
  if (tag === "") {
    let rootMarked = false;
    const rendered: Promise<string>[] = [];
    for (let i = 0; i < children.length; i++) {
      const child = children[i];
      const isRoot =
        isComponentRoot &&
        !rootMarked &&
        child != null &&
        typeof child === "object" &&
        "tag" in child &&
        typeof (child as SinwanElement).tag === "string";
      if (isRoot) rootMarked = true;
      if (child != null && typeof child === "object" && "tag" in child) {
        rendered.push(renderElementH(child as SinwanElement, ctx, isRoot));
      } else {
        rendered.push(renderNodeH(child, ctx));
      }
    }
    return (await Promise.all(rendered)).join("");
  }

  if (
    tag === Show ||
    tag === For ||
    tag === Switch ||
    tag === Index ||
    tag === Key ||
    tag === Dynamic ||
    tag === Portal ||
    tag === ErrorBoundary ||
    tag === Virtual ||
    tag === Match
  ) {
    return await renderElementH((tag as Function)(props), ctx, isComponentRoot);
  }

  if (tag === Visible) {
    return await renderElementH(
      resolveVisibleRenderNode(element),
      ctx,
      isComponentRoot,
    );
  }

  if (isShowElement(element)) {
    return await renderNodeMaybeRoot(
      resolveShowRenderNode(element),
      ctx,
      isComponentRoot,
    );
  }

  if (isForElement(element)) {
    return await renderNodeH(resolveForRenderNodes(element), ctx);
  }

  if (isSwitchElement(element)) {
    return await renderNodeMaybeRoot(
      resolveSwitchRenderNode(element),
      ctx,
      isComponentRoot,
    );
  }

  if (isMatchElement(element)) {
    return await renderNodeMaybeRoot(
      resolveMatchRenderNode(element),
      ctx,
      isComponentRoot,
    );
  }

  if (isIndexElement(element)) {
    return await renderNodeH(resolveIndexRenderNodes(element), ctx);
  }

  if (isKeyElement(element)) {
    return await renderNodeMaybeRoot(
      resolveKeyRenderNode(element),
      ctx,
      isComponentRoot,
    );
  }

  if (isDynamicElement(element)) {
    const dynamic = renderDynamicElement(element);
    return dynamic ? await renderElementH(dynamic, ctx, isComponentRoot) : "";
  }

  if (isPortalElement(element)) {
    return renderPortalElement(element);
  }

  if (isErrorBoundaryElement(element)) {
    const { output, failed } = await renderErrorBoundaryNode(element, ctx.owner, ssrReset, (node, owner) =>
      renderNodeH(node, { ...ctx, owner }),
    );
    const { open, close } = errorBoundaryMarkers(failed);
    return open + output + close;
  }

  if (isVirtualElement(element)) {
    return await renderVirtualHtml(element, (node) => renderNodeH(node, ctx));
  }

  if (isSuspenseElement(element)) {
    return await renderNodeH(resolveSuspenseRenderNode(element), ctx);
  }

  if (isViewTransitionElement(element)) {
    return await renderNodeMaybeRoot(
      resolveViewTransitionRenderNode(element),
      ctx,
      isComponentRoot,
    );
  }

  if (isActivityElement(element)) {
    return await renderElementH(
      renderActivityElement(element),
      ctx,
      isComponentRoot,
    );
  }

  // Functional component
  if (typeof tag === "function") {
    return await renderComponentH(tag, props, ctx);
  }

  // Intrinsic HTML element
  if (typeof tag === "string") {
    return await renderIntrinsicH(tag, props, children, ctx, isComponentRoot);
  }

  return renderNodeH(children, ctx);
}

/**
 * Render a component: run its setup under a new instance (waiting for its
 * `useFetch` requests) and render its result.
 */
async function renderComponentH(
  component: Function,
  props: Record<string, unknown>,
  ctx: HydrationContext,
): Promise<string> {
  const { instance, result, suspended } = await runServerComponent(
    component as SinwanComponent<any>,
    props,
    ctx.owner,
    ctx.render,
  );
  const html = await renderComponentResultH(result, { ...ctx, owner: instance });
  return suspended ? suspendedWithMarkers(html, instance.idPath) : html;
}

/**
 * Render what a component returned; its root element gets the component
 * marker. An async component's output is wrapped in async markers.
 */
async function renderComponentResultH(
  result: unknown,
  ctx: HydrationContext,
): Promise<string> {
  if (result instanceof Promise) {
    return asyncWithMarkers(await renderComponentResultH(await result, ctx));
  }
  if (result && typeof result === "object" && "tag" in result) {
    return renderElementH(result as SinwanElement, ctx, true);
  }
  return renderNodeH(result as SinwanNode, ctx);
}

/**
 * Render an intrinsic element with hydration markers.
 */
async function renderIntrinsicH(
  tag: string,
  props: Record<string, unknown>,
  children: SinwanNode[],
  ctx: HydrationContext,
  isComponentRoot: boolean,
): Promise<string> {
  const attrs = renderHydratableAttributes(props, ctx.markers, isComponentRoot);

  // Void elements
  if (VOID_ELEMENTS.has(tag)) {
    return placeElement(ctx.render, props, tag, attrs, null);
  }

  // Dangerous inner HTML
  const html = propsHtmlContent(props);
  if (html !== null) {
    return placeElement(ctx.render, props, tag, attrs, html);
  }

  // A title's or textarea's content is text only (comments would show as
  // text): rendered without markers; hydration binds it without them.
  if (tag === "title" || tag === "textarea") {
    const text = await renderNodeS(children, { owner: ctx.owner, render: ctx.render });
    return placeElement(ctx.render, props, tag, attrs, text);
  }

  // Render children with markers
  const promises: Promise<string>[] = [];
  for (let i = 0; i < children.length; i++) {
    promises.push(renderNodeH(children[i], ctx));
  }
  const childResults = await Promise.all(promises);
  let childrenHtml = "";
  for (let i = 0; i < childResults.length; i++) {
    childrenHtml += childResults[i];
  }
  if (tag === "select") childrenHtml = markSelectedOptions(childrenHtml, props[SELECT_VALUE_PROP]);

  return placeElement(ctx.render, props, tag, attrs, childrenHtml);
}

/**
 * The attributes of a runtime element with hydration markers: the component
 * marker on a component's root element, `data-sinwan-ev` for its events.
 */
export function renderHydratableAttributes(
  props: Record<string, unknown>,
  markers: HydrationMarkerCounters,
  isComponentRoot: boolean,
): string {
  let attrs = "";

  // Component boundary marker
  if (isComponentRoot) {
    attrs += ` ${adapter.emitComponentMarker(markers.componentIndex++)}`;
  }

  // Event markers + regular attributes
  const eventBindings: [event: string, index: number][] = [];

  for (const [key, value] of Object.entries(props)) {
    if (
      key === "children" ||
      key === "key" ||
      key === "ref" ||
      key === "dangerouslySetInnerHTML"
    ) {
      continue;
    }

    if (isEventProp(key)) {
      eventBindings.push([toEventName(key), markers.eventIndex++]);
      continue;
    }

    const resolvedValue = resolve(value);
    if (resolvedValue == null) continue;

    attrs += renderServerAttribute(key, resolvedValue);
  }

  if (eventBindings.length > 0) {
    attrs += ` ${adapter.emitEventMarker(eventBindings)}`;
  }

  return attrs;
}


async function renderNodeMaybeRoot(
  node: SinwanNode,
  ctx: HydrationContext,
  isComponentRoot: boolean,
): Promise<string> {
  if (
    isComponentRoot &&
    node &&
    typeof node === "object" &&
    !Array.isArray(node) &&
    "tag" in node
  ) {
    return await renderElementH(node as SinwanElement, ctx, true);
  }
  return await renderNodeH(node, ctx);
}

/** An island that is set up: its wrapper tags, and what its component returned. */
export interface StartedIsland {
  open: string;
  close: string;
  instance: ComponentInstance;
  result: unknown;
  suspended: boolean;
}

/**
 * Set up an island and write its wrapper (name, props JSON, tree position).
 * The island sees no `provide()` from the page.
 */
export async function startIsland(
  element: IslandElement,
  owner: ComponentInstance,
  render: ServerRender,
): Promise<StartedIsland> {
  const { __island, __props } = element.props;
  const json = islandPropsJson(__island, __props);
  const started = await runServerComponent(__island.component, __props, owner, render, {
    isolated: true,
  });
  const { idPath } = started.instance;
  const path = idPath === undefined ? "" : ` ${ISLAND_PATH_ATTR}="${idPath}"`;
  return {
    ...started,
    open: `<${__island.tag} ${ISLAND_ATTR}="${escapeHtml(__island.name)}" ${ISLAND_PROPS_ATTR}="${escapeIslandPropsJson(json)}"${path}>`,
    close: `</${__island.tag}>`,
  };
}

/**
 * Render an island around the component's hydratable HTML. The island has its
 * own marker counters, so `hydrateIslands` can hydrate it alone, in any order.
 * Used by the string renderers.
 */
export async function renderIslandHtml(
  element: IslandElement,
  owner: ComponentInstance,
  render: ServerRender,
): Promise<string> {
  const { open, close, instance, result, suspended } = await startIsland(element, owner, render);
  const rendered = await renderComponentResultH(result, {
    markers: createMarkerCounters(),
    owner: instance,
    render,
  });
  return `${open}${suspended ? suspendedWithMarkers(rendered, instance.idPath) : rendered}${close}`;
}
