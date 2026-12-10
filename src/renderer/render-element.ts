/// <reference lib="dom" />

/**
 * SinwanJS Client Renderer — Element Rendering
 *
 * Converts SinwanElement trees into live DOM nodes.
 * Handles intrinsic HTML elements, functional components, and fragments.
 */

import { isIslandElement, islandWrapperElement } from "../component/island.ts";
import { HTML_CONTENT_PROPS } from "../common/html-content.ts";
import type { SinwanElement, SinwanNode } from "../types.ts";
import type { MountedNode, MountedElement, MountedComponent } from "./types.ts";
import type { CleanupFn } from "../reactivity/index.ts";
import { domOps } from "./dom-ops.ts";
import { applyAttributes } from "./attributes.ts";
import { bindEvents } from "./events.ts";
import { renderChildrenToDOM, renderNodeToDOM } from "./render-children.ts";
import { Fragment } from "../jsx/jsx-runtime.ts";
import {
  expandRegisteredFactory,
  isControlFlowElement,
} from "../control-flow/registry.ts";
import { errorBoundaryCatches } from "../control-flow/components/error-boundary/stack.ts";
import { renderControlFlowToDOM } from "./render-control-flow.ts";
import {
  createComponentInstance,
  getCurrentInstance,
  setCurrentInstance,
  handleComponentError,
  runComponentSetup,
  restoreEffectScope,
  fireUnmountedHooks,
  type ComponentInstance,
} from "../component/instance.ts";
import { applyRef } from "./apply-ref.ts";
import {
  cacheAsyncComponentResult,
  getActiveSuspenseBoundary,
  getAsyncComponentResult,
  nextAsyncComponentSlot,
  type AsyncComponentResult,
} from "./suspense-boundary.ts";
import { resolveLatestComponent } from "../hmr/component-registry.ts";
import { setActiveEffectScope, type EffectScope } from "../reactivity/effect.ts";
import { isThenable, retrySuspendedSetup } from "../component/suspend.ts";

export { applyRef } from "./apply-ref.ts";

// Void elements — no children, self-closing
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

const SVG_NS = "http://www.w3.org/2000/svg";
const MATH_NS = "http://www.w3.org/1998/Math/MathML";

/**
 * Render an SinwanElement to DOM and insert into parent.
 */
export function renderElementToDOM(
  element: SinwanElement,
  parent: Node,
  anchor: Node | null = null,
  namespace: string | null = null,
): MountedNode {
  const { tag, props, children } = element;

  // Fast path: intrinsic HTML elements (most common in real apps)
  if (typeof tag === "string" && tag !== "") {
    return renderIntrinsicToDOM(
      tag,
      props,
      children,
      parent,
      anchor,
      namespace,
    );
  }

  // Fragment — render children directly into parent
  if (tag === "" || (tag as any) === Fragment) {
    return renderFragmentToDOM(children, parent, anchor, namespace);
  }

  // Island: its wrapper element around the component, as on the server.
  if (isIslandElement(element)) {
    return renderElementToDOM(islandWrapperElement(element), parent, anchor, namespace);
  }

  // Functional component — call it and render the result
  if (typeof tag === "function") {
    // Built-in control-flow wrappers should belong to the current owner,
    // not create their own component instance.
    const expanded = expandRegisteredFactory(element);
    if (expanded) {
      return renderElementToDOM(expanded, parent, anchor, namespace);
    }

    const preset = presetComponents.get(element);
    if (preset) {
      presetComponents.delete(element);
      return renderComponentToDOM(tag, props, parent, anchor, namespace, preset);
    }

    return renderComponentToDOM(tag, props, parent, anchor, namespace);
  }

  // Built-in control-flow elements (symbol tags registered by their client module)
  if (isControlFlowElement(element)) {
    return renderControlFlowToDOM(element, parent, anchor, namespace);
  }

  // Fallback — render children
  return renderFragmentToDOM(children, parent, anchor, namespace);
}

/**
 * Render an intrinsic HTML element (<div>, <p>, <button>, etc.).
 */
function renderIntrinsicToDOM(
  tag: string,
  props: Record<string, unknown>,
  children: SinwanNode[],
  parent: Node,
  anchor: Node | null,
  parentNamespace: string | null,
): MountedElement {
  const namespace = getElementNamespace(tag, parentNamespace);
  const el = namespace
    ? domOps.createElementNS(namespace, tag)
    : domOps.createElement(tag);

  // Apply attributes + detect events in a single prop loop
  const { disposers: attrDisposers, hasEventProps } = applyAttributes(
    el,
    props,
  );

  // Bind event handlers
  const eventCleanups = hasEventProps ? bindEvents(el, props) : null;

  // Render children (unless void element)
  let mountedChildren: MountedNode[] = [];
  if (!VOID_ELEMENTS.has(tag)) {
    // `innerHTML` / `dangerouslySetInnerHTML` (applied by applyAttributes
    // above) are the element's content: no children are rendered.
    if (!hasHtmlContentProp(props)) {
      mountedChildren = renderChildrenToDOM(
        children,
        el,
        getChildNamespace(tag, namespace),
      );
    }
  }

  // Insert into parent
  if (anchor) {
    domOps.insertBefore(parent, el, anchor);
  } else {
    domOps.appendChild(parent, el);
  }

  const refCleanup = applyRef(el, props.ref);

  return {
    type: "element",
    node: el,
    children: mountedChildren,
    eventCleanups,
    attrDisposers,
    refCleanup,
  };
}

/** A component whose setup already ran (Switch probing); mounting reuses it. */
interface ComponentSetup {
  component: Function;
  instance: ComponentInstance;
  result: unknown;
}

const presetComponents = new WeakMap<SinwanElement, ComponentSetup>();

/**
 * Create a component's instance under the current owner and register it as
 * the owner's child. Returns the component to run: in development, the
 * latest hot-swapped version.
 */
function createChildInstance(
  component: Function,
  props: Record<string, unknown>,
): { component: Function; instance: ComponentInstance } {
  // DEV only: Fast Refresh — resolve to the latest hot-swapped version of this
  // component. A parent module may still reference the pre-edit function via a
  // stale ESM import binding; this maps it to the freshest code. In production
  // this branch is dead-code-eliminated.
  if (typeof __DEV__ !== "undefined" && __DEV__) {
    component = resolveLatestComponent(component);
  }

  // Create instance with parent context
  const parentInstance = getCurrentInstance();
  const instance: ComponentInstance = createComponentInstance(
    component as any,
    props,
    parentInstance,
  );

  // Register as child of parent
  if (parentInstance) {
    parentInstance.children.push(instance);
  }

  // DEV only: HMR hook — inject saved hook_slots / signal_slots into newly
  // created child instances BEFORE the component function runs.
  if (typeof __DEV__ !== "undefined" && __DEV__) {
    const hmrHook = (globalThis as any)[
      Symbol.for("sinwan.hmr.onChildCreated")
    ];
    if (hmrHook) hmrHook(instance);
  }

  return { component, instance };
}

/**
 * Internal (Switch probing): run the setup of a component element now, as
 * its own instance under the current owner, so Switch can see whether it
 * returns a Match. `element` mounts that setup instead of running it again;
 * `discard` drops it (a Match wrapper). Returns null when setup throws or
 * returns a promise: render the original element normally then.
 */
export function setupComponentElement(source: SinwanElement): {
  element: SinwanElement;
  result: unknown;
  discard: () => void;
} | null {
  const { component, instance } = createChildInstance(
    source.tag as Function,
    source.props,
  );
  const prevInstance = setCurrentInstance(instance);
  let result: unknown;
  try {
    const setup = runComponentSetup(instance, () => component(source.props));
    restoreEffectScope(setup.prevScope);
    result = setup.result;
  } catch {
    fireUnmountedHooks(instance);
    return null;
  } finally {
    setCurrentInstance(prevInstance);
  }
  if (result instanceof Promise) {
    fireUnmountedHooks(instance);
    return null;
  }
  const element: SinwanElement = {
    tag: source.tag,
    props: source.props,
    children: source.children,
  };
  presetComponents.set(element, { component, instance, result });
  return {
    element,
    result,
    discard: () => {
      presetComponents.delete(element);
      fireUnmountedHooks(instance);
    },
  };
}

/**
 * Run a component's setup. A setup that throws a promise (it suspended:
 * `lazy`, `use(promise)`) outside any `<Suspense>` gets, as its result, a
 * promise of the setup run again once that promise settles, so it renders
 * like an async component. Inside a boundary the error is rethrown for the
 * boundary.
 */
function setupOrSuspend(
  instance: ComponentInstance,
  component: Function,
  props: Record<string, unknown>,
  boundary: ReturnType<typeof getActiveSuspenseBoundary>,
): { result: unknown; prevScope: EffectScope | null } {
  try {
    return runComponentSetup(instance, () => component(props));
  } catch (err) {
    if (boundary || !isThenable(err)) throw err;
    const result = retrySuspendedSetup(
      instance,
      (p) => component(p),
      props,
      err,
    );
    return { result, prevScope: setActiveEffectScope(null) };
  }
}

/**
 * Render a functional component.
 *
 * Creates a ComponentInstance, sets it as the active instance during
 * setup so lifecycle hooks (onMounted, etc.) register on it, then
 * renders the returned element tree. With `preset`, setup already ran:
 * its instance and result are mounted as they are.
 */
function renderComponentToDOM(
  component: Function,
  props: Record<string, unknown>,
  parent: Node,
  anchor: Node | null,
  namespace: string | null,
  preset?: ComponentSetup,
): MountedComponent {
  let instance: ComponentInstance;
  if (preset) {
    component = preset.component;
    instance = preset.instance;
  } else {
    ({ component, instance } = createChildInstance(component, props));
  }

  // Set this instance as current during BOTH setup AND rendering,
  // so nested child components discover it as their parent.
  const prevInstance = setCurrentInstance(instance);

  let result: any;
  let child: MountedNode;
  // Saved effect scope — restored after rendering so renderer-internal effects
  // created during the render phase do NOT auto-register on `instance.effects`.
  let prevScope: import("../reactivity/effect.ts").EffectScope | null = null;

  const boundary = getActiveSuspenseBoundary();
  // This component's occurrence in the boundary's attempt: its key in the
  // boundary's async result cache (one entry per instance, not per component).
  const asyncSlot = boundary && !preset ? nextAsyncComponentSlot(boundary, component) : -1;
  let cached: AsyncComponentResult | undefined;

  try {
    // If this async component already resolved inside the active Suspense
    // boundary, reuse the cached result instead of re-executing it.
    if (preset) {
      result = preset.result;
      prevScope = setActiveEffectScope(null);
    } else if (boundary && (cached = getAsyncComponentResult(boundary, component, asyncSlot))) {
      if (cached.status === "rejected") {
        // Report a rejection once (onError / ErrorBoundary); later attempts
        // of the boundary render the failed component as nothing.
        if (!cached.reported) {
          cached.reported = true;
          throw cached.reason;
        }
        result = null;
      } else {
        result = cached.value;
      }
    } else {
      // Run setup with `instance` as the active effect scope so user-created
      // effects (via `effect()`) auto-register on `instance.effects`. After
      // setup the scope is cleared so the render phase below does not
      // auto-register renderer-internal DOM-binding effects.
      const setup = setupOrSuspend(instance, component, props, boundary);
      result = setup.result;
      prevScope = setup.prevScope;
    }

    // If the component returned a Promise and we're inside a Suspense
    // boundary, register the resolved value in the cache.
    // Don't throw the Promise here - let renderNodeToDOM handle it
    // with the existing trackPromise mechanism.
    if (result instanceof Promise && boundary && !cached) {
      cacheAsyncComponentResult(boundary, component, asyncSlot, result);
    }

    // Mark async-pending so fireMountedHooks skips this instance until
    // the promise resolves and the DOM is actually in place.
    if (result instanceof Promise) {
      instance.isAsyncPending = true;
    }

    // Render the returned element tree (still under this instance, but with
    // the effect scope cleared so internal bindings go to node.disposers).
    if (result && typeof result === "object" && "tag" in result) {
      child = renderElementToDOM(
        result as SinwanElement,
        parent,
        anchor,
        namespace,
      );
    } else {
      child = renderNodeToDOM(result as SinwanNode, parent, anchor, namespace);
    }
  } catch (err) {
    // Restore parent + scope before error handling
    restoreEffectScope(prevScope);
    setCurrentInstance(prevInstance);

    const boundary = getActiveSuspenseBoundary();
    if (
      boundary &&
      err &&
      typeof err === "object" &&
      typeof (err as any).then === "function"
    ) {
      // A promise was thrown inside an active Suspense boundary.
      // Register it with the boundary and re-throw so the boundary
      // catch block can show fallback and clean up partial renders.
      boundary.promises.add(err as PromiseLike<unknown>);
      throw err;
    }

    // The nearest catcher wins: an active ErrorBoundary closer than any
    // `onError` handler takes the error (rethrown to it, not logged).
    if (errorBoundaryCatches(instance)) {
      throw err;
    }
    // Otherwise the nearest `onError` (or a log) handles it, and the
    // component renders as an empty placeholder.
    handleComponentError(instance, err as Error);
    // Return empty placeholder on error
    const text = domOps.createTextNode("");
    if (anchor) {
      domOps.insertBefore(parent, text, anchor);
    } else {
      domOps.appendChild(parent, text);
    }
    return {
      type: "component",
      children: [{ type: "text", node: text }],
      disposers: [],
      instance,
    };
  }

  // Restore parent instance + effect scope
  restoreEffectScope(prevScope);
  setCurrentInstance(prevInstance);

  instance.element = child;

  return {
    type: "component",
    children: [child],
    disposers: instance.effects,
    instance,
  };
}

/**
 * Render children as a fragment (no wrapper element).
 */
function renderFragmentToDOM(
  children: SinwanNode[],
  parent: Node,
  anchor: Node | null,
  namespace: string | null,
): MountedNode {
  const anchorComment = domOps.createComment("sinwan-f");
  if (anchor) {
    domOps.insertBefore(parent, anchorComment, anchor);
  } else {
    domOps.appendChild(parent, anchorComment);
  }

  const mounted: MountedNode[] = [];
  for (const child of children) {
    mounted.push(renderNodeToDOM(child, parent, anchor, namespace));
  }

  return { type: "fragment", children: mounted, anchor: anchorComment };
}

function getElementNamespace(
  tag: string,
  parentNamespace: string | null,
): string | null {
  if (tag === "svg") return SVG_NS;
  if (tag === "math") return MATH_NS;
  return parentNamespace;
}

function getChildNamespace(
  tag: string,
  namespace: string | null,
): string | null {
  if (namespace === SVG_NS && tag === "foreignObject") {
    return null;
  }
  return namespace;
}

/**
 * Whether `node` is an element, by `nodeType`: works without a global
 * `Element` (a DOM from another window, or a test DOM).
 */
function isElementNode(node: Node): node is Element {
  return node.nodeType === 1;
}

/**
 * Namespace for nodes rendered into an existing DOM parent, such as a
 * template child slot inside hoisted `<svg>` or `<math>` markup.
 */
export function getParentNamespace(parent: Node): string | null {
  if (!isElementNode(parent)) return null;
  const namespace = parent.namespaceURI;
  if (namespace !== SVG_NS && namespace !== MATH_NS) return null;
  return getChildNamespace(parent.localName, namespace);
}

/** Whether an element's props set its content as HTML (`innerHTML`, `dangerouslySetInnerHTML`). */
function hasHtmlContentProp(props: Record<string, unknown>): boolean {
  for (const key of HTML_CONTENT_PROPS) {
    if (props[key] != null) return true;
  }
  return false;
}
