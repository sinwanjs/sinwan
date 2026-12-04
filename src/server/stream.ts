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
import type { ComponentInstance } from "../component/instance.ts";
import {
  DEFAULT_HYDRATION_ADAPTER as adapter,
  ASYNC_MARKER_CLOSE,
  ASYNC_MARKER_OPEN,
  SUSPENDED_MARKER_CLOSE,
  suspendedMarkerOpen,
} from "../hydration/markers.ts";
import { ISLAND_TAG, isIslandElement, type IslandElement } from "../component/island.ts";
import {
  createMarkerCounters,
  renderHydratableAttributes,
  renderIslandHtml,
  renderNodeH,
  renderServerTemplateChild,
  splitServerTemplate,
  type HydrationContext,
  type HydrationMarkerCounters,
} from "./hydration-markers.ts";
import {
  VOID_ELEMENTS,
  renderAttributes,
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

/** Where a stream is: the owning component, the render, its marker counters (`null`: static HTML) and its writer. */
export interface HydratableStreamContext {
  owner: ComponentInstance;
  render: ServerRender;
  markers: HydrationMarkerCounters | null;
  write: (html: string) => void;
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

/**
 * A stream that runs `run` with a fresh server render; the render is torn
 * down when the stream ends, fails or is cancelled.
 */
export function renderStream(
  options: ServerRenderOptions | undefined,
  run: (render: ServerRender, write: (html: string) => void) => Promise<void>,
): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  let cancelled = false;
  return new ReadableStream<Uint8Array>({
    async start(controller) {
      const render = createServerRender(options);
      const write = (html: string) => {
        if (cancelled) throw new StreamCancelled("stream cancelled");
        if (html) controller.enqueue(encoder.encode(html));
      };
      try {
        await run(render, write);
        controller.close();
      } catch (error) {
        if (!cancelled) controller.error(error);
      } finally {
        finishServerRender(render);
      }
    },
    cancel() {
      cancelled = true;
    },
  });
}

/**
 * Stream a page component without hydration markers.
 */
export function streamPage<D extends object = {}>(
  page: SinwanComponent<D>,
  data: D,
  options?: ServerRenderOptions,
): ReadableStream<Uint8Array> {
  return renderStream(options, async (render, write) => {
    const { instance, result } = await runServerComponent(
      page,
      data as Record<string, unknown>,
      null,
      render,
    );
    await streamComponentResult(result, { owner: instance, render, markers: null, write });
  });
}

/**
 * Stream a component with hydration markers.
 */
export function streamHydratablePage(
  component: SinwanComponent<any>,
  props?: Record<string, unknown>,
  options?: ServerRenderOptions,
): ReadableStream<Uint8Array> {
  return renderStream(options, async (render, write) => {
    await streamHydratableComponentInto(component, props ?? {}, render, write);
  });
}

/** `streamHydratablePage` into an existing render and writer (used by `streamShell`). */
export async function streamHydratableComponentInto(
  component: SinwanComponent<any>,
  props: Record<string, unknown>,
  render: ServerRender,
  write: (html: string) => void,
): Promise<void> {
  const { instance, result, suspended } = await runServerComponent(component, props, null, render);
  if (suspended) write(suspendedOpen(instance));
  await streamComponentResult(result, {
    owner: instance,
    render,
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
  options?: ServerRenderOptions,
  hooks?: { onBoundary?: () => void },
): ReadableStream<Uint8Array> {
  return renderStream(options, async (render, write) => {
    await streamNodeTo(node, {
      owner: createServerHost(render),
      render,
      markers: createMarkerCounters(),
      write,
      onBoundary: hooks?.onBoundary,
    });
  });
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

function isElementNode(node: unknown): node is SinwanElement {
  return (
    node != null &&
    typeof node === "object" &&
    !Array.isArray(node) &&
    !(node instanceof HtmlEscapedString) &&
    "tag" in node
  );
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
    const resolved = (await node) as SinwanNode;
    if (scope.markers) scope.write(ASYNC_OPEN);
    await streamNodeTo(resolved, scope);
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

  // Text, signals, getters, trusted HTML, binding descriptors.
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
  scope.write(pieces.html[0]!);
  for (let i = 0; i < pieces.values.length; i++) {
    await streamTemplateChild(pieces.values[i], scope);
    scope.write(pieces.html[i + 1]!);
  }
}

async function streamTemplateChild(value: unknown, scope: HydratableStreamContext): Promise<void> {
  const node = scope.markers ? value : staticTemplateChild(value);
  if (
    Array.isArray(node) ||
    node instanceof Promise ||
    isServerTemplateResult(node) ||
    isElementNode(node)
  ) {
    await streamNodeTo(node as SinwanNode, scope);
    return;
  }
  if (scope.markers) {
    scope.write(
      await renderServerTemplateChild(value, {
        markers: scope.markers,
        owner: scope.owner,
        render: scope.render,
      }),
    );
    return;
  }
  scope.write(await renderToHtml(node as SinwanNode, scope));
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
    scope.write(await renderIslandHtml(element as IslandElement, scope.owner, scope.render));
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
    scope.write(
      await renderErrorBoundaryNode(element, ssrReset, (node) => renderToHtml(node, scope)),
    );
    return;
  }

  if (isVirtualElement(element)) {
    await streamVirtualHtml(element, scope.write, (node) => streamNodeTo(node, scope));
    return;
  }

  if (isSuspenseElement(element)) {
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
    (tag === "select" || tag === "title" || tag === "textarea" || (scope.render.head && props[HEAD_ELEMENT_PROP] === true))
  ) {
    scope.write(await renderToHtml(element, scope));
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
      for (const child of children) await streamNodeTo(child, scope);
    }
    scope.write(`</${tag}>`);
    return;
  }

  await streamNodeTo(children, scope);
}
