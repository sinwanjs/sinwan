/**
 * SinwanJS View Module — Streaming SSR
 *
 * Progressive HTML streaming using a `ReadableStream`. Each piece is written
 * as soon as it is known, in document order: an element's open tag, its
 * children, its close tag; a compiled template's static HTML up to each
 * child slot, then the slot. Async components and `useFetch` requests are
 * awaited where they stand, after everything before them has been sent. The
 * bytes are the same as the string renderers' (`renderToString`,
 * `renderToHydratableString`).
 */

import { propsHtmlContent } from "../common/html-content.ts";
import type { SinwanNode, SinwanElement, SinwanComponent } from "../types.ts";
import { HtmlEscapedString } from "../common/escaper.ts";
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
  isSuspenseElement,
  isActivityElement,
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
import { streamVirtualHtml } from "../control-flow/components/virtual/ssr.ts";
import { resolveVisibleRenderNode } from "../control-flow/components/visible/ssr.ts";
import { createPartScope, nextScopePath, type ComponentInstance } from "../component/instance.ts";
import {
  DEFAULT_HYDRATION_ADAPTER as adapter,
  ASYNC_MARKER_CLOSE,
  ASYNC_MARKER_OPEN,
  SUSPENDED_MARKER_CLOSE,
  errorBoundaryMarkers,
  suspendedMarkerOpen,
} from "../hydration/markers.ts";
import { ISLAND_TAG, isIslandElement, type IslandElement } from "../component/island.ts";
import {
  createMarkerCounters,
  reactiveContentH,
  renderElementH,
  renderHydratableAttributes,
  renderNodeH,
  splitServerTemplate,
  startIsland,
  templateContentH,
  type HydrationContext,
  type HydrationMarkerCounters,
  type ReactiveContent,
} from "./hydration-markers.ts";
import {
  VOID_ELEMENTS,
  reactiveContentS,
  renderAttributes,
  renderElement,
  renderNodeS,
  staticTemplateChild,
} from "./renderer.ts";
import { isServerTemplateResult } from "../renderer/template-identity.ts";
import { HEAD_ELEMENT_PROP } from "../common/element-markers.ts";
import type { TemplateDef } from "../renderer/template-protocol.ts";
import {
  createServerHost,
  createServerRender,
  finishServerRender,
  runServerComponent,
  type ServerRender,
  type ServerRenderOptions,
} from "./component.ts";
import {
  createLateParts,
  elementNamespace,
  namespaceAfter,
  type LateOptions,
  type LateParts,
  type LateScope,
  type LateTarget,
  type StreamChunk,
} from "./late.ts";

/** Options of the streams. */
export interface StreamRenderOptions extends ServerRenderOptions {
  /**
   * Send the content of a `<Suspense>` that is not ready after the page, in
   * the same response: its fallback stands there until then. Off by default.
   */
  late?: boolean | LateOptions;
}

/** Where a stream is: the owning component, the render, its marker counters (`null`: static HTML) and its writer. */
export interface HydratableStreamContext extends LateScope {
  owner: ComponentInstance;
  render: ServerRender;
  markers: HydrationMarkerCounters | null;
  write: (chunk: StreamChunk) => void;
  /** The parts that may be sent after the page (`late` option). */
  late?: LateParts | null;
  /** Called when the stream reaches a `<Suspense>` boundary (the end of React's "shell"). */
  onBoundary?: () => void;
}

const ASYNC_OPEN = `<!--${ASYNC_MARKER_OPEN}-->`;
const ASYNC_CLOSE = `<!--${ASYNC_MARKER_CLOSE}-->`;
const SUSPENDED_CLOSE = `<!--${SUSPENDED_MARKER_CLOSE}-->`;

/** The open suspended marker of a component (hydratable streams). */
function suspendedOpen(instance: ComponentInstance): string {
  return instance.idPath === undefined ? "" : `<!--${suspendedMarkerOpen(instance.idPath)}-->`;
}

function ssrReset(): void {
  void 0;
}

/** Thrown into the render when the reader cancels the stream. */
class StreamCancelled extends Error {}

/** A server render with its late parts, `null` without the option. */
export interface StartedRender {
  /** The render of the page itself. */
  render: ServerRender;
  late: LateParts | null;
  finish(): void;
}

export function startStreamRender(options: StreamRenderOptions | undefined): StartedRender {
  const whole = createServerRender(options);
  const late = options?.late ? createLateParts(whole, options.late) : null;
  return {
    render: late?.render ?? whole,
    late,
    finish() {
      late?.stop();
      finishServerRender(whole);
    },
  };
}

/**
 * A stream that runs `run`, then ends the render it belongs to: also when the
 * stream fails or is cancelled.
 */
export function openStream(
  started: StartedRender,
  run: (write: (html: string) => void) => Promise<void>,
): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  let cancelled = false;
  return new ReadableStream<Uint8Array>({
    async start(controller) {
      const write = (html: string) => {
        if (cancelled) throw new StreamCancelled("stream cancelled");
        if (html) controller.enqueue(encoder.encode(html));
      };
      try {
        await run(write);
        controller.close();
      } catch (error) {
        if (!cancelled) controller.error(error);
      } finally {
        started.finish();
      }
    },
    cancel() {
      cancelled = true;
      started.late?.stop();
    },
  });
}

/** A writer for pieces that are sent at once. */
export function chunkWriter(
  late: LateParts | null,
  target: LateTarget,
  write: (html: string) => void,
): (chunk: StreamChunk) => void {
  return (chunk) => {
    write(typeof chunk === "string" ? chunk : (late?.html([chunk], target) ?? ""));
  };
}

/**
 * A stream of a node or component without a document around it. `afterPage`
 * gives what stands between the page and its late parts.
 */
function streamContent(
  options: StreamRenderOptions | undefined,
  run: (started: StartedRender, write: (chunk: StreamChunk) => void) => Promise<void>,
  afterPage?: () => string,
): ReadableStream<Uint8Array> {
  const started = startStreamRender(options);
  const { late } = started;
  return openStream(started, async (write) => {
    await run(started, chunkWriter(late, { head: null, data: {} }, write));
    write((late?.script() ?? "") + (afterPage?.() ?? ""));
    await late?.rest(write);
  });
}

/**
 * Stream a page component without hydration markers.
 */
export function streamPage<D extends object = {}>(
  page: SinwanComponent<D>,
  data: D,
  options?: StreamRenderOptions,
): ReadableStream<Uint8Array> {
  return streamContent(options, async ({ render, late }, write) => {
    const { instance, result } = await runServerComponent(
      page,
      data as Record<string, unknown>,
      null,
      render,
    );
    await streamComponentResult(result, { owner: instance, render, late, markers: null, write });
  });
}

/**
 * Stream a component with hydration markers.
 */
export function streamHydratablePage(
  component: SinwanComponent<any>,
  props?: Record<string, unknown>,
  options?: StreamRenderOptions,
): ReadableStream<Uint8Array> {
  return streamContent(options, (started, write) =>
    streamHydratableComponentInto(component, props ?? {}, started, write),
  );
}

/** `streamHydratablePage` into an existing render and writer (used by `streamShell`). */
export async function streamHydratableComponentInto(
  component: SinwanComponent<any>,
  props: Record<string, unknown>,
  { render, late }: StartedRender,
  write: (chunk: StreamChunk) => void,
): Promise<void> {
  const { instance, result, suspended } = await runServerComponent(component, props, null, render);
  if (suspended) write(suspendedOpen(instance));
  await streamComponentResult(result, {
    owner: instance,
    render,
    late,
    markers: createMarkerCounters(),
    write,
  });
  if (suspended) write(SUSPENDED_CLOSE);
}

/**
 * Stream a raw node tree with hydration markers, under a hidden root instance.
 */
export function streamHydratableNode(
  node: SinwanNode,
  options?: StreamRenderOptions,
  hooks?: { onBoundary?: () => void; afterPage?: () => string },
): ReadableStream<Uint8Array> {
  return streamContent(
    options,
    async ({ render, late }, write) => {
      const scope: HydratableStreamContext = {
        owner: createServerHost(render),
        render,
        late,
        markers: createMarkerCounters(),
        write,
        onBoundary: hooks?.onBoundary,
      };
      if (!(node instanceof Promise)) {
        await streamNodeTo(node, scope);
        return;
      }
      const resolved = (await node) as SinwanNode;
      write(ASYNC_OPEN);
      await streamNodeTo(resolved, scope);
      write(ASYNC_CLOSE);
    },
    hooks?.afterPage,
  );
}

// ─── Writer ────────────────────────────────────────────────

/** Render a node to a string with the matching string renderer. */
function renderToHtml(node: SinwanNode, scope: HydratableStreamContext): Promise<string> {
  if (scope.markers) {
    const ctx: HydrationContext = { markers: scope.markers, owner: scope.owner, render: scope.render };
    return renderNodeH(node, ctx);
  }
  return renderNodeS(node, { owner: scope.owner, render: scope.render });
}

/** Render an element to a string, a component's root element with its marker. */
function renderElementToHtml(
  element: SinwanElement,
  { markers, owner, render }: HydratableStreamContext,
  isComponentRoot: boolean,
): Promise<string> {
  return markers
    ? renderElementH(element, { markers, owner, render }, isComponentRoot)
    : renderElement(element, { owner, render });
}

function isElementNode(node: unknown): node is SinwanElement {
  return (
    node != null &&
    typeof node === "object" &&
    !Array.isArray(node) &&
    !(node instanceof HtmlEscapedString) &&
    "tag" in node
  );
}

/**
 * Stream into a list, for content that is only sent whole. When it fails, the
 * late parts that were started in it are stopped.
 */
async function streamToList(
  scope: HydratableStreamContext,
  run: (scope: HydratableStreamContext) => Promise<void>,
): Promise<StreamChunk[]> {
  const chunks: StreamChunk[] = [];
  try {
    await run({ ...scope, write: (chunk) => chunks.push(chunk) });
  } catch (error) {
    scope.late?.drop(chunks);
    throw error;
  }
  return chunks;
}

/** What a signal, getter or binding stands for now: written, or streamed when it is a node. */
async function streamReactive(
  content: ReactiveContent,
  scope: HydratableStreamContext,
): Promise<void> {
  if ("html" in content) scope.write(content.html);
  else await streamNodeTo(content.node, scope);
}

async function streamNodeTo(
  node: SinwanNode,
  scope: HydratableStreamContext,
  isComponentRoot = false,
): Promise<void> {
  if (node == null || typeof node === "boolean") return;

  if (Array.isArray(node)) {
    for (const child of node) await streamNodeTo(child, scope);
    return;
  }

  if (node instanceof Promise) {
    const owner = createPartScope(scope.owner, nextScopePath(scope.owner, "P"));
    const resolved = (await node) as SinwanNode;
    if (scope.markers) scope.write(ASYNC_OPEN);
    await streamNodeTo(resolved, { ...scope, owner });
    if (scope.markers) scope.write(ASYNC_CLOSE);
    return;
  }

  if (isServerTemplateResult(node)) {
    await streamTemplate(node.def, node.dynamics, scope);
    return;
  }

  if (isElementNode(node)) {
    await streamHydratableElement(node, scope, isComponentRoot);
    return;
  }

  const reactive = scope.markers ? reactiveContentH(node, scope.markers) : reactiveContentS(node);
  if (reactive) {
    await streamReactive(reactive, scope);
    return;
  }

  // Text, trusted HTML.
  scope.write(await renderToHtml(node, scope));
}

/** What a component returned: its root element gets the component marker. */
async function streamComponentResult(
  result: unknown,
  scope: HydratableStreamContext,
): Promise<void> {
  if (result instanceof Promise) {
    const resolved: unknown = await result;
    if (scope.markers) scope.write(ASYNC_OPEN);
    await streamComponentResult(resolved, scope);
    if (scope.markers) scope.write(ASYNC_CLOSE);
    return;
  }
  if (isElementNode(result)) {
    await streamHydratableElement(result, scope, true);
    return;
  }
  await streamNodeTo(result as SinwanNode, scope);
}

/** A compiled template: static HTML up to each child slot, then the slot. */
async function streamTemplate(
  def: TemplateDef,
  dynamics: unknown[],
  scope: HydratableStreamContext,
): Promise<void> {
  const markers = scope.markers;
  const pieces = splitServerTemplate(
    def,
    dynamics,
    markers
      ? (eventName) => ` ${adapter.eventAttr}="${eventName}:${markers.eventIndex++}"`
      : () => "",
  );
  let inside = scope;
  for (let i = 0; i < pieces.html.length; i++) {
    const html = pieces.html[i]!;
    scope.write(html);
    if (i === pieces.values.length) break;
    if (scope.late) inside = { ...scope, namespace: namespaceAfter(inside.namespace ?? null, html) };
    await streamTemplateChild(pieces.values[i], inside);
  }
}

function streamTemplateChild(value: unknown, scope: HydratableStreamContext): Promise<void> {
  return scope.markers
    ? streamReactive(templateContentH(value, scope.markers), scope)
    : streamNodeTo(staticTemplateChild(value), scope);
}

/** A resolved control-flow node: a single element keeps the component-root flag. */
function streamResolved(
  node: SinwanNode,
  scope: HydratableStreamContext,
  isComponentRoot: boolean,
): Promise<void> {
  return streamNodeTo(node, scope, isComponentRoot && isElementNode(node));
}

/**
 * Stream an element: islands, control flow, components and intrinsic
 * elements (open tag, children, close tag).
 */
export async function streamHydratableElement(
  element: SinwanElement,
  scope: HydratableStreamContext,
  isComponentRoot: boolean,
): Promise<void> {
  const { tag, props, children } = element;
  const hydratable = scope.markers !== null;

  if (tag === ISLAND_TAG || isIslandElement(element)) {
    const island = await startIsland(element as IslandElement, scope.owner, scope.render);
    scope.write(island.open);
    if (island.suspended) scope.write(suspendedOpen(island.instance));
    await streamComponentResult(island.result, {
      ...scope,
      owner: island.instance,
      markers: createMarkerCounters(),
    });
    if (island.suspended) scope.write(SUSPENDED_CLOSE);
    scope.write(island.close);
    return;
  }

  if (tag === "") {
    if (!hydratable || !isComponentRoot) {
      await streamNodeTo(children, scope);
      return;
    }
    // The first intrinsic element of a component's fragment gets the marker.
    let rootMarked = false;
    for (const child of children) {
      const isRoot =
        !rootMarked && isElementNode(child) && typeof child.tag === "string";
      if (isRoot) rootMarked = true;
      await streamNodeTo(child, scope, isRoot);
    }
    return;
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
    await streamHydratableElement((tag as Function)(props), scope, isComponentRoot);
    return;
  }

  if (tag === Visible) {
    await streamHydratableElement(resolveVisibleRenderNode(element), scope, isComponentRoot);
    return;
  }

  if (isShowElement(element)) {
    await streamResolved(resolveShowRenderNode(element), scope, isComponentRoot);
    return;
  }

  if (isForElement(element)) {
    for (const node of resolveForRenderNodes(element)) await streamNodeTo(node, scope);
    return;
  }

  if (isSwitchElement(element)) {
    await streamResolved(resolveSwitchRenderNode(element), scope, isComponentRoot);
    return;
  }

  if (isMatchElement(element)) {
    await streamResolved(resolveMatchRenderNode(element), scope, isComponentRoot);
    return;
  }

  if (isIndexElement(element)) {
    for (const node of resolveIndexRenderNodes(element)) await streamNodeTo(node, scope);
    return;
  }

  if (isKeyElement(element)) {
    await streamResolved(resolveKeyRenderNode(element), scope, isComponentRoot);
    return;
  }

  if (isDynamicElement(element)) {
    const dynamic = renderDynamicElement(element);
    if (dynamic) await streamHydratableElement(dynamic, scope, isComponentRoot);
    return;
  }

  if (isPortalElement(element)) {
    scope.write(renderPortalElement(element));
    return;
  }

  if (isErrorBoundaryElement(element)) {
    // Rendered whole before it is sent: a child that throws halfway must not
    // leave its first half in the response next to the fallback.
    const { output, failed } = await renderErrorBoundaryNode(element, scope.owner, ssrReset, (node, owner) =>
      streamToList({ ...scope, owner }, (inner) => streamNodeTo(node, inner)),
    );
    const { open, close } = errorBoundaryMarkers(failed);
    if (scope.markers) scope.write(open);
    for (const chunk of output) scope.write(chunk);
    if (scope.markers) scope.write(close);
    return;
  }

  if (isVirtualElement(element)) {
    await streamVirtualHtml(element, scope.write, (node) => streamNodeTo(node, scope));
    return;
  }

  if (isSuspenseElement(element)) {
    if (scope.late) {
      await scope.late.place(element, scope, streamNodeTo);
      return;
    }
    scope.onBoundary?.();
    await streamNodeTo(resolveSuspenseRenderNode(element), scope);
    return;
  }

  if (isViewTransitionElement(element)) {
    await streamResolved(resolveViewTransitionRenderNode(element), scope, isComponentRoot);
    return;
  }

  if (isActivityElement(element)) {
    await streamHydratableElement(renderActivityElement(element), scope, isComponentRoot);
    return;
  }

  if (typeof tag === "function") {
    const { instance, result, suspended } = await runServerComponent(
      tag as SinwanComponent<any>,
      props,
      scope.owner,
      scope.render,
    );
    const marked = suspended && scope.markers !== null && instance.idPath !== undefined;
    if (marked) scope.write(suspendedOpen(instance));
    await streamComponentResult(result, { ...scope, owner: instance });
    if (marked) scope.write(SUSPENDED_CLOSE);
    return;
  }

  // Elements that need their whole content first (select options marked,
  // a title's text) or may move to the head: rendered with the string
  // renderer, then written.
  if (
    typeof tag === "string" &&
    (tag === "select" || tag === "title" || tag === "textarea" || ((scope.render.head || scope.part) && props[HEAD_ELEMENT_PROP] === true))
  ) {
    const html = await renderElementToHtml(element, scope, isComponentRoot);
    // A late part does not know yet whether the document's head is sent.
    const { part } = scope;
    scope.write(part && props[HEAD_ELEMENT_PROP] === true ? { head: html, id: part.id } : html);
    return;
  }

  if (typeof tag === "string") {
    const attrs = scope.markers
      ? renderHydratableAttributes(props, scope.markers, isComponentRoot)
      : renderAttributes(props);
    scope.write(`<${tag}${attrs}>`);
    if (VOID_ELEMENTS.has(tag)) return;
    const contentHtml = propsHtmlContent(props);
    if (contentHtml !== null) {
      scope.write(contentHtml);
    } else {
      const namespace = elementNamespace(tag);
      const inside = namespace === undefined ? scope : { ...scope, namespace };
      for (const child of children) await streamNodeTo(child, inside);
    }
    scope.write(`</${tag}>`);
    return;
  }

  await streamNodeTo(children, scope);
}
