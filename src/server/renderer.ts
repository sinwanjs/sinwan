/**
 * SinwanJS View Module — Renderer & Component Registry
 *
 * Renders Sinwan component trees to HTML strings.
 * Supports async components, caching, and streaming.
 */

import { propsHtmlContent } from "../common/html-content.ts";
import type {
  SinwanNode,
  SinwanElement,
  SinwanComponent,
  SinwanSlots,
} from "../types.ts";
import { HtmlEscapedString, escapeHtml } from "../common/escaper.ts";
import { markSelectedOptions, renderServerAttribute } from "./attribute-utils.ts";
import { SELECT_VALUE_PROP } from "../common/element-markers.ts";
import { isSignal } from "../reactivity/signal.ts";
import { isComputed } from "../reactivity/computed.ts";
import { isEventProp } from "../renderer/events.ts";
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
import {
  ISLAND_TAG,
  isIslandElement,
  type IslandElement,
} from "../component/island.ts";
import type { ComponentInstance } from "../component/instance.ts";
import {
  fillServerTemplate,
  renderIslandHtml,
  renderToHydratableString as renderHydratableComponent,
} from "./hydration-markers.ts";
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
  isBindingDescriptor,
  isServerTemplateResult,
} from "../renderer/template-identity.ts";
import { resolve } from "../reactivity/index.ts";

const STATE_GETTER_MARKER = Symbol.for("sinwan.state_getter");

function ssrReset(): void {
  void 0;
}

// Page registry
const pageRegistry = new Map<string, SinwanComponent<any>>();

/**
 * Register a page renderer by name.
 */
export function registerPage<D extends object = {}>(
  name: string,
  page: SinwanComponent<D>,
): void {
  pageRegistry.set(name, page);
}

/**
 * Get a page renderer by name.
 */
export function getPage<D extends object = {}>(
  name: string,
): SinwanComponent<D> | undefined {
  return pageRegistry.get(name);
}

/**
 * Check if a page is registered.
 */
export function hasPage(name: string): boolean {
  return pageRegistry.has(name);
}

/**
 * Render a registered page to an HTML string (no hydration markers).
 */
export async function renderPage<D extends object = {}>(
  name: string,
  data: D,
  options?: ServerRenderOptions,
): Promise<string> {
  const page = getPage<D>(name);
  if (!page) {
    throw new Error(`Page "${name}" not found in registry`);
  }
  const render = createServerRender(options);
  try {
    const { instance, result } = await runServerComponent(
      page,
      data as Record<string, unknown>,
      null,
      render,
    );
    return await renderNodeS(result as SinwanNode, { owner: instance, render });
  } finally {
    finishServerRender(render);
  }
}

/**
 * Render a registered page to an HTML string with hydration markers.
 */
export async function renderToHydratablePage<D extends object = {}>(
  name: string,
  data: D,
  options?: ServerRenderOptions,
): Promise<string> {
  const page = getPage<D>(name);
  if (!page) {
    throw new Error(`Page "${name}" not found in registry`);
  }

  return renderHydratableComponent(
    page,
    data as Record<string, unknown>,
    options,
  );
}

/** Where a static render is: the component that owns the nodes, and the render. */
export interface StaticRenderScope {
  owner: ComponentInstance;
  render: ServerRender;
}

/**
 * Render a node tree to an HTML string (no hydration markers).
 * Handles primitives, elements, components, and arrays; components run under
 * instances (hooks, provide/inject, useId work) and wait for their `useFetch`
 * requests.
 */
export async function renderToString(
  node: SinwanNode,
  options?: ServerRenderOptions,
): Promise<string> {
  const render = createServerRender(options);
  try {
    return await renderNodeS(node, { owner: createServerHost(render), render });
  } finally {
    finishServerRender(render);
  }
}

/** `renderToString` inside a render. */
export async function renderNodeS(
  node: SinwanNode,
  scope: StaticRenderScope,
): Promise<string> {
  // Handle null/undefined/boolean
  if (node == null || typeof node === "boolean") {
    return "";
  }

  // Handle strings (escape them)
  if (typeof node === "string") {
    return escapeHtml(node);
  }

  // Handle numbers
  if (typeof node === "number") {
    return String(node);
  }

  // Handle pre-escaped HTML
  if (node instanceof HtmlEscapedString) {
    return node.value;
  }

  // Handle reactive containers — read current value and render as text
  if (isSignal(node) || isComputed(node)) {
    const value: unknown = node.value;
    if (value != null && typeof value === "object") return await renderNodeS(value as SinwanNode, scope);
    return value == null || typeof value === "boolean" ? "" : escapeHtml(String(value));
  }

  // Handle React-compatible state getters (useState / useReducer)
  if (typeof node === "function" && (node as any)[STATE_GETTER_MARKER]) {
    const value = (node as any)();
    if (value == null || typeof value === "boolean") return "";
    if (typeof value === "string" || typeof value === "number") {
      return escapeHtml(String(value));
    }
    return await renderNodeS(value, scope);
  }

  // Plain function getter (0-arity) — resolve and render
  if (typeof node === "function" && (node as any).length === 0) {
    const value = (node as any)();
    if (value == null || typeof value === "boolean") return "";
    if (typeof value === "string" || typeof value === "number") {
      return escapeHtml(String(value));
    }
    return await renderNodeS(value, scope);
  }

  // Handle arrays - render each child and concatenate
  if (Array.isArray(node)) {
    const promises: Promise<string>[] = [];
    for (let i = 0; i < node.length; i++) {
      promises.push(renderNodeS(node[i], scope));
    }
    const results = await Promise.all(promises);
    let output = "";
    for (let i = 0; i < results.length; i++) {
      output += results[i];
    }
    return output;
  }

  // Handle promises (async components)
  if (node instanceof Promise) {
    return renderNodeS(await node, scope);
  }

  // Compiled JSX on the server (`_$createTemplate` without a DOM): static
  // HTML, no hydration markers, no event attributes.
  if (isServerTemplateResult(node)) {
    return fillServerTemplate(node.def, node.dynamics, {
      event: () => "",
      child: (value) => renderNodeS(staticTemplateChild(value), scope),
    });
  }

  // Binding descriptor (explicitBindings compiler mode): render its getter.
  if (isBindingDescriptor(node)) {
    return renderNodeS(node.getter as SinwanNode, scope);
  }

  // A component passed as a node (`renderToString(App)`) renders nothing.
  if (typeof node !== "object") return "";

  // Handle elements
  return renderElement(node as SinwanElement, scope);
}

/** A template child slot value, with a binding descriptor reduced to its getter. */
export function staticTemplateChild(value: unknown): SinwanNode {
  return (isBindingDescriptor(value) ? value.getter : value) as SinwanNode;
}

/**
 * Render an element to an HTML string, inside a render.
 */
export async function renderElement(
  element: SinwanElement,
  scope: StaticRenderScope,
): Promise<string> {
  const { tag, props, children } = element;

  if (tag === ISLAND_TAG || isIslandElement(element)) {
    return renderIslandHtml(element as IslandElement, scope.owner, scope.render);
  }

  // Fragments — render children without wrapper
  if (tag === "") {
    return renderNodeS(children, scope);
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
    return renderElement((tag as Function)(props), scope);
  }

  if (tag === Visible) {
    return renderElement(resolveVisibleRenderNode(element), scope);
  }

  if (isShowElement(element)) {
    return renderNodeS(resolveShowRenderNode(element), scope);
  }

  if (isForElement(element)) {
    return renderNodeS(resolveForRenderNodes(element), scope);
  }

  if (isSwitchElement(element)) {
    return renderNodeS(resolveSwitchRenderNode(element), scope);
  }

  if (isMatchElement(element)) {
    return renderNodeS(resolveMatchRenderNode(element), scope);
  }

  if (isIndexElement(element)) {
    return renderNodeS(resolveIndexRenderNodes(element), scope);
  }

  if (isKeyElement(element)) {
    return renderNodeS(resolveKeyRenderNode(element), scope);
  }

  if (isDynamicElement(element)) {
    const dynamic = renderDynamicElement(element);
    return dynamic ? renderElement(dynamic, scope) : "";
  }

  if (isPortalElement(element)) {
    return renderPortalElement(element);
  }

  if (isErrorBoundaryElement(element)) {
    return await renderErrorBoundaryNode(element, ssrReset, (node) =>
      renderNodeS(node, scope),
    );
  }

  if (isVirtualElement(element)) {
    return renderVirtualHtml(element, (node) => renderNodeS(node, scope));
  }

  if (isSuspenseElement(element)) {
    return renderNodeS(resolveSuspenseRenderNode(element), scope);
  }

  if (isViewTransitionElement(element)) {
    return renderNodeS(resolveViewTransitionRenderNode(element), scope);
  }

  if (isActivityElement(element)) {
    return renderElement(renderActivityElement(element), scope);
  }

  // Handle functional components
  if (typeof tag === "function") {
    const { instance, result } = await runServerComponent(
      tag as SinwanComponent<any>,
      props,
      scope.owner,
      scope.render,
    );
    return renderNodeS(result as SinwanNode, { owner: instance, render: scope.render });
  }

  // Handle intrinsic HTML elements
  if (typeof tag === "string") {
    return renderIntrinsicElement(tag, props, children, scope);
  }

  // Fallback - shouldn't happen with valid JSX
  return renderNodeS(children, scope);
}

// Void elements that don't have closing tags
export const VOID_ELEMENTS = new Set([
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

/**
 * Render an intrinsic HTML element.
 */
async function renderIntrinsicElement(
  tag: string,
  props: Record<string, unknown>,
  children: SinwanNode[],
  scope: StaticRenderScope,
): Promise<string> {
  const attrs = renderAttributes(props);

  // Void elements have no children and no closing tag
  if (VOID_ELEMENTS.has(tag)) {
    return placeElement(scope.render, props, tag, attrs, null);
  }

  // `innerHTML` / `dangerouslySetInnerHTML`: trusted HTML replaces the children.
  const html = propsHtmlContent(props);
  let childrenHtml = html !== null ? html : await renderNodeS(children, scope);
  if (tag === "select") childrenHtml = markSelectedOptions(childrenHtml, props[SELECT_VALUE_PROP]);

  return placeElement(scope.render, props, tag, attrs, childrenHtml);
}

/**
 * Render HTML attributes from props (static HTML: events dropped).
 */
export function renderAttributes(props: Record<string, unknown>): string {
  let attrs = "";

  for (const [key, value] of Object.entries(props)) {
    // Skip children and special props
    if (
      key === "children" ||
      key === "key" ||
      key === "ref" ||
      key === "dangerouslySetInnerHTML" ||
      isEventProp(key)
    ) {
      continue;
    }

    const resolvedValue = resolve(value);

    // Skip null/undefined values
    if (resolvedValue == null) continue;

    attrs += renderServerAttribute(key, resolvedValue);
  }

  return attrs;
}

/**
 * Check if children is a slots object (named slots).
 */
export function isSlots(children: unknown): children is SinwanSlots {
  return (
    children != null &&
    typeof children === "object" &&
    !Array.isArray(children) &&
    !(children instanceof HtmlEscapedString)
  );
}
