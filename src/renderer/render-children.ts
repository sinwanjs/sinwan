/// <reference lib="dom" />

/**
 * SinwanJS Client Renderer — Child Rendering
 *
 * Renders SinwanNode children to DOM nodes. Handles primitives,
 * elements, arrays, signals, and fragments.
 */

import type { SinwanElement, SinwanNode } from "../types.ts";
import type {
  MountedNode,
  MountedReactiveBlock,
  MountedAsync,
} from "./types.ts";
import { domOps } from "./dom-ops.ts";
import {
  isReactive,
  resolve,
  effect,
  untrack,
  type Signal,
  type Computed,
} from "../reactivity/index.ts";
import { renderElementToDOM } from "./render-element.ts";
import { HtmlEscapedString } from "../jsx/jsx-runtime.ts";
import {
  getCurrentInstance,
  queueUpdatedHooks,
  fireMountedHooks,
  handleComponentError,
  withInstance,
  type ComponentInstance,
} from "../component/instance.ts";
import { removeMountedNode } from "./unmount.ts";
import {
  isTemplateResult,
  isServerTemplateResult,
  isBindingDescriptor,
  type SinwanTemplateResult,
} from "./template-identity.ts";
import { liveTemplateFrom, templateToMount } from "./template.ts";
import { getActiveSuspenseBoundary } from "./suspense-boundary.ts";
import { withOptionalInstance } from "../control-flow/shared/withOptionalInstance.ts";

/** Client reactive-function anchors (inlined to avoid importing hydration). */
const FUNCTION_MARKER_OPEN = "sinwan-r";
const FUNCTION_MARKER_CLOSE = "/sinwan-r";

type PromiseRecord =
  | { status: "pending"; promise: PromiseLike<unknown> }
  | { status: "fulfilled"; value: unknown }
  | { status: "rejected"; reason: unknown };

const promiseRecords = new WeakMap<PromiseLike<unknown>, PromiseRecord>();

/** Shared empty child list for leaf mounted elements (never mutated). */
const EMPTY_MOUNTED_CHILDREN: MountedNode[] = [];

/**
 * Render a single SinwanNode to DOM and append to parent.
 * Returns the MountedNode descriptor for cleanup/unmount.
 */
export function renderNodeToDOM(
  node: SinwanNode,
  parent: Node,
  anchor: Node | null = null,
  namespace: string | null = null,
): MountedNode {
  // null/undefined/boolean → empty text node (placeholder)
  if (node == null || typeof node === "boolean") {
    const text = domOps.createTextNode("");
    insertNode(parent, text, anchor);
    return { type: "text", node: text };
  }

  // String
  if (typeof node === "string") {
    const text = domOps.createTextNode(node);
    insertNode(parent, text, anchor);
    return { type: "text", node: text };
  }

  // Number
  if (typeof node === "number") {
    const text = domOps.createTextNode(String(node));
    insertNode(parent, text, anchor);
    return { type: "text", node: text };
  }

  // Trusted HTML (`safeHtml`, `raw`): parsed as HTML, as the server renders it.
  if (node instanceof HtmlEscapedString) {
    return renderTrustedHtmlToDOM(node.value, parent, anchor, namespace);
  }

  // Compiler-generated template result
  if (isTemplateResult(node)) {
    return renderTemplateResultToDOM(templateToMount(node), parent, anchor);
  }

  // A server template result (JSX created while hydrating, rendered later).
  if (isServerTemplateResult(node)) {
    return renderTemplateResultToDOM(liveTemplateFrom(node), parent, anchor);
  }

  // Binding descriptor (from explicitBindings mode in non-hoisted JSX).
  // Unwrap to the getter function — isReactive handles it below.
  if (isBindingDescriptor(node)) {
    return renderReactiveNodeToDOM(
      (node as any).getter,
      parent,
      anchor,
      namespace,
    );
  }

  // SinwanElement (common case)
  if (typeof node === "object" && node !== null && "tag" in node) {
    return renderElementToDOM(node as SinwanElement, parent, anchor, namespace);
  }

  // Reactive Node (Signal, Computed, or Function Getter)
  if (isReactive(node)) {
    return renderReactiveNodeToDOM(node as any, parent, anchor, namespace);
  }

  // Array → fragment
  if (Array.isArray(node)) {
    return renderArrayToDOM(node, parent, anchor, namespace);
  }

  // Promise → async node (placeholder + swap when resolved)
  if (node instanceof Promise) {
    const boundary = getActiveSuspenseBoundary();
    if (boundary) {
      const record = trackPromise(node);
      if (record.status === "fulfilled") {
        return renderNodeToDOM(
          record.value as SinwanNode,
          parent,
          anchor,
          namespace,
        );
      }
      if (record.status === "rejected") {
        throw record.reason;
      }
      throw record.promise;
    }

    const startAnchor = domOps.createComment("sinwan-a");
    const endAnchor = domOps.createComment("/sinwan-a");
    const placeholder = domOps.createTextNode("");
    insertNode(parent, startAnchor, anchor);
    insertNode(parent, placeholder, anchor);
    insertNode(parent, endAnchor, anchor);

    const mounted: MountedAsync = {
      type: "async",
      startAnchor,
      endAnchor,
      placeholder,
      children: [],
      disposed: false,
    };

    const owner = getCurrentInstance();

    node.then((resolved) => {
      if (mounted.disposed) return;
      // Clear async-pending flag so fireMountedHooks will fire for this instance.
      if (owner) owner.isAsyncPending = false;
      // For/Index mount rows into a DocumentFragment, then move it. Anchors
      // follow the move; the closed-over parent stays the empty fragment.
      const liveParent = hostOf(parent, endAnchor);
      const resolvedNode = owner
        ? withInstance(owner, () =>
            renderNodeToDOM(resolved, liveParent, endAnchor, namespace),
          )
        : renderNodeToDOM(resolved, liveParent, endAnchor, namespace);
      mounted.children = [resolvedNode];
      domOps.remove(placeholder);
      if (owner) fireMountedHooks(owner);
      queueUpdatedHooks(owner);
    }, (reason: unknown) => {
      // A rejected async component: route it like a synchronous setup error
      // (nearest `onError`, else logged) instead of an unhandled rejection.
      // The placeholder stays: the component renders nothing.
      if (mounted.disposed) return;
      const error = reason instanceof Error ? reason : new Error(String(reason));
      // `isAsyncPending` stays set: the failed component never mounts, so
      // its `onMounted` callbacks (registered before the await) never run.
      if (owner) {
        handleComponentError(owner, error);
      } else {
        console.error("[Sinwan] Unhandled component error:", error);
      }
    });

    return mounted;
  }

  // Fallback — coerce to string
  const text = domOps.createTextNode(String(node));
  insertNode(parent, text, anchor);
  return { type: "text", node: text };
}

/**
 * Render a compiler-generated template result to DOM.
 */
function renderTemplateResultToDOM(
  result: SinwanTemplateResult,
  parent: Node,
  anchor: Node | null,
): MountedNode {
  const fragment = result.fragment;
  const host = hostOf(parent, anchor);
  const first = fragment.firstChild;

  // Fast path: single element root (For rows) — one append, one MountedElement.
  if (first instanceof Element && first.nextSibling === null) {
    if (anchor) {
      host.insertBefore(first, anchor);
    } else {
      host.appendChild(first);
    }
    return {
      type: "element",
      node: first,
      children: EMPTY_MOUNTED_CHILDREN,
      eventCleanups: null,
      attrDisposers: result.disposers.length > 0 ? result.disposers : null,
      refCleanup: null,
    };
  }

  const children: MountedNode[] = [];
  // Move remaining child nodes from the template fragment into the live parent.
  // Skip the historical `sinwan-t` marker when the template has content —
  // For-row templates are a single `<tr>`, and 10k marker comments doubled
  // tbody DOM size (and layout/paint cost) for no positioning benefit.
  while (fragment.firstChild) {
    const child = fragment.firstChild;
    if (anchor) {
      host.insertBefore(child, anchor);
    } else {
      host.appendChild(child);
    }
    if (child instanceof Element) {
      children.push({
        type: "element",
        node: child,
        children: EMPTY_MOUNTED_CHILDREN,
        eventCleanups: null,
        attrDisposers: null,
        refCleanup: null,
      });
    } else {
      children.push({ type: "text", node: child as Text });
    }
  }

  // Empty templates still need a slot marker so For/Show can position later
  // inserts. Non-empty multi-root templates use their DOM children.
  let anchorComment: Comment | null = null;
  if (children.length === 0) {
    anchorComment = domOps.createComment("sinwan-t");
    insertNode(parent, anchorComment, anchor);
  }

  return {
    type: "fragment",
    children,
    anchor: anchorComment,
    disposers: result.disposers,
  };
}

function hostOf(parent: Node, anchor: Node | null): Node {
  return anchor?.parentNode ?? parent;
}

/**
 * Render an array of children to DOM as a fragment.
 */
function renderArrayToDOM(
  nodes: SinwanNode[],
  parent: Node,
  anchor: Node | null,
  namespace: string | null,
): MountedNode {
  const anchorComment = anchor ? domOps.createComment("sinwan-f") : null;
  if (anchorComment) {
    insertNode(parent, anchorComment, anchor);
  }

  const children: MountedNode[] = new Array(nodes.length);
  for (let i = 0; i < nodes.length; i++) {
    children[i] = renderNodeToDOM(nodes[i]!, parent, anchor, namespace);
  }

  return { type: "fragment", children, anchor: anchorComment };
}

/**
 * Render multiple children into a parent element.
 * Returns array of MountedNode descriptors.
 */
export function renderChildrenToDOM(
  children: SinwanNode[],
  parent: Node,
  namespace: string | null = null,
): MountedNode[] {
  const mounted: MountedNode[] = new Array(children.length);
  for (let i = 0; i < children.length; i++) {
    mounted[i] = renderNodeToDOM(children[i]!, parent, null, namespace);
  }
  return mounted;
}

/** A comment-anchored block whose content is replaced on every update. */
export interface ReactiveBlockHandle {
  block: MountedReactiveBlock;
  /** Remove the current content, before the next value is resolved. */
  clear(): void;
  /** Render an already resolved value untracked; later mounts fire the owner's hooks. */
  mount(resolved: SinwanNode): void;
}

/**
 * Anchors for a reactive block, inserted before `anchor`. The caller owns the
 * effect that resolves values and passes its disposer as `dispose`. With
 * `rendered`, the slot already showed a value, so the first mount is an
 * update: it fires the owner's mounted and updated hooks like later mounts.
 */
export function createReactiveBlock(
  parent: Node,
  anchor: Node | null,
  namespace: string | null,
  owner: ComponentInstance | null,
  dispose: () => void,
  rendered = false,
): ReactiveBlockHandle {
  const startAnchor = domOps.createComment(FUNCTION_MARKER_OPEN);
  const endAnchor = domOps.createComment(FUNCTION_MARKER_CLOSE);
  insertNode(parent, startAnchor, anchor);
  insertNode(parent, endAnchor, anchor);

  let mountedContent: MountedNode | null = null;
  let initialized = rendered;

  const block: MountedReactiveBlock = {
    type: "reactive-block",
    startAnchor,
    endAnchor,
    children: [],
    dispose,
  };

  return {
    block,
    clear() {
      if (mountedContent) {
        removeMountedNode(mountedContent);
      }
    },
    mount(resolved) {
      // Rendering is untracked to prevent setup-time signal reads (e.g.
      // parent signal mutated by registration) from subscribing this block
      // and causing a self-triggering loop. Re-read the live parent: a
      // For/Index fragment mount moves these anchors out of the fragment
      // before the next update.
      mountedContent = untrack(() =>
        renderNodeToDOM(
          resolved,
          hostOf(parent, endAnchor),
          endAnchor,
          namespace,
        ),
      );
      block.children = [mountedContent];

      if (initialized) {
        if (owner) fireMountedHooks(owner);
        queueUpdatedHooks(owner);
      }
      initialized = true;
    },
  };
}

/**
 * Turn a reactive text slot into a reactive block the first time its value is
 * a node: the block's anchors take the text node's place, the text node is
 * removed and `resolved` mounts under `owner` (its components get the owner
 * as parent and their mounted hooks run). Later values go through the
 * returned handle (`clear` + `mount`), like a slot that started as a node.
 */
export function replaceTextWithBlock(
  textNode: Text,
  parent: Node,
  resolved: SinwanNode,
  namespace: string | null,
  owner: ComponentInstance | null,
  dispose: () => void,
): ReactiveBlockHandle {
  const attached = textNode.parentNode !== null;
  const handle = createReactiveBlock(
    hostOf(parent, textNode),
    attached ? textNode : null,
    namespace,
    owner,
    dispose,
    true,
  );
  if (attached) textNode.remove();
  withOptionalInstance(owner, () => handle.mount(resolved));
  return handle;
}

/**
 * Render a reactive node (Signal, Computed, or Function) that can resolve to any SinwanNode.
 * Uses comment anchors to allow swapping between different types of content (text, elements, etc.).
 */
function renderReactiveNodeToDOM(
  reactive: Signal<any> | Computed<any> | Function,
  parent: Node,
  anchor: Node | null,
  namespace: string | null,
): MountedNode {
  const owner = getCurrentInstance();
  let disposeEffect: (() => void) | undefined;
  const handle = createReactiveBlock(parent, anchor, namespace, owner, () =>
    disposeEffect?.(),
  );

  disposeEffect = effect(() => {
    // 1. Cleanup previous content
    handle.clear();

    // 2. Resolve (tracked) and render (untracked) inside withInstance so
    //    async re-runs preserve the correct owner for child component
    //    injection.
    const render = () => handle.mount(resolve(reactive) as SinwanNode);
    if (owner) {
      withInstance(owner, render);
    } else {
      render();
    }
  });

  return handle.block;
}

function trackPromise(promise: PromiseLike<unknown>): PromiseRecord {
  const existing = promiseRecords.get(promise);
  if (existing) {
    return existing;
  }

  const record: PromiseRecord = { status: "pending", promise };
  promiseRecords.set(promise, record);

  promise.then(
    (value) => {
      promiseRecords.set(promise, { status: "fulfilled", value });
    },
    (reason) => {
      promiseRecords.set(promise, { status: "rejected", reason });
    },
  );

  return record;
}

/**
 * Insert a node into parent, optionally before an anchor.
 */
function insertNode(parent: Node, child: Node, anchor: Node | null): void {
  if (anchor) {
    domOps.insertBefore(parent, child, anchor);
  } else {
    domOps.appendChild(parent, child);
  }
}

const SVG_NS = "http://www.w3.org/2000/svg";

/**
 * Insert trusted HTML (`HtmlEscapedString`) as DOM nodes after a fragment
 * anchor. Inside SVG the markup is parsed in an `<svg>` so it gets the SVG
 * namespace. The server writes the same markup unescaped.
 */
function renderTrustedHtmlToDOM(
  html: string,
  parent: Node,
  anchor: Node | null,
  namespace: string | null,
): MountedNode {
  const anchorComment = domOps.createComment("sinwan-f");
  insertNode(parent, anchorComment, anchor);
  const template = document.createElement("template");
  let source: ParentNode = template.content;
  if (namespace === SVG_NS) {
    template.innerHTML = `<svg>${html}</svg>`;
    source = template.content.firstElementChild ?? template.content;
  } else {
    template.innerHTML = html;
  }
  const children: MountedNode[] = [];
  for (const node of Array.from(source.childNodes)) {
    insertNode(parent, node, anchor);
    children.push(
      node instanceof Element
        ? {
            type: "element",
            node,
            children: [],
            eventCleanups: null,
            attrDisposers: null,
            refCleanup: null,
          }
        : { type: "text", node: node as Text },
    );
  }
  return { type: "fragment", children, anchor: anchorComment };
}
