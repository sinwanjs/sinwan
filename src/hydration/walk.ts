/// <reference lib="dom" />

/**
 * SinwanJS Hydration — DOM Walker
 *
 * Walks existing server-rendered DOM and matches it against the
 * virtual SinwanElement tree. Instead of creating new nodes, it
 * discovers existing ones and attaches reactivity to them.
 */

import { errorBoundaryCatches } from "../control-flow/components/error-boundary/stack.ts";
import type { SinwanElement, SinwanNode } from "../types.ts";
import type { MountedNode } from "../renderer/types.ts";
import { isReactive, resolve, untrack, type CleanupFn, type Signal } from "../reactivity/index.ts";
import { isSignal } from "../reactivity/signal.ts";
import { STATE_GETTER_MARKER } from "../react/_internal/bridge.ts";
import { isComputed } from "../reactivity/computed.ts";
import { effect } from "../reactivity/effect.ts";
import { bindEvents, isEventProp } from "../renderer/events.ts";
import { setSingleAttribute } from "../renderer/attributes.ts";
import { HtmlEscapedString } from "../jsx/jsx-runtime.ts";
import {
  getActiveSuspenseBoundary,
} from "../renderer/suspense-boundary.ts";
import { clearChildren } from "../control-flow/shared/clearChildren.ts";
import { fireMountedAndQueueUpdated } from "../control-flow/shared/fireMountedAndQueueUpdated.ts";
import { renderBlockContent } from "../control-flow/shared/renderBlockContent.ts";
import { withOptionalInstance } from "../control-flow/shared/withOptionalInstance.ts";
import {
  renderNodeToDOM,
  replaceTextWithBlock,
  type ReactiveBlockHandle,
} from "../renderer/render-children.ts";
import {
  isTemplateResult,
  isServerTemplateResult,
  isBindingDescriptor,
  isUnbuiltTemplate,
  setHydrationMode,
  isHydrationMode,
  _$createTemplate,
  bindElementSlot,
  getTemplateContent,
  templateToMount,
  walkToSlot,
  type SinwanTemplateResult,
  type SinwanServerTemplateResult,
} from "../renderer/template.ts";
import {
  applyRef,
  getParentNamespace,
  renderElementToDOM,
} from "../renderer/render-element.ts";
import {
  removeMountedNode,
  getMountedDomNodes,
  unmountNode,
} from "../renderer/unmount.ts";
import type { TemplateDef } from "../renderer/template-protocol.ts";
import { HTML_CONTENT_PROPS } from "../common/html-content.ts";
import { describeOwner, devWarn } from "../dev/warn.ts";
import type {
  MountedElement,
  MountedFragment,
  MountedReactiveBlock,
} from "../renderer/types.ts";
import {
  Dynamic,
  For,
  Index,
  ErrorBoundary,
  Key,
  Match,
  Portal,
  Switch,
  Visible,
  Show,
  Virtual,
  isDynamicElement,
  isForElement,
  isIndexElement,
  isKeyElement,
  isMatchElement,
  isPortalElement,
  isShowElement,
  isSwitchElement,
  isVirtualElement,
  isErrorBoundaryElement,
  isSuspenseElement,
  isActivityElement,
  isViewTransitionElement,
  normalizeContent,
} from "../component/control-flow.ts";
import { hydrateActivity } from "../control-flow/components/activity/hydrate.ts";
import { hydrateDynamic } from "../control-flow/components/dynamic/hydrate.ts";
import { hydrateErrorBoundary } from "../control-flow/components/error-boundary/hydrate.ts";
import { hydrateFor } from "../control-flow/components/for/hydrate.ts";
import { hydrateIndex } from "../control-flow/components/index/hydrate.ts";
import { hydrateKey } from "../control-flow/components/key/hydrate.ts";
import { hydrateMatch } from "../control-flow/components/match/hydrate.ts";
import { hydratePortal } from "../control-flow/components/portal/hydrate.ts";
import { hydrateShow } from "../control-flow/components/show/hydrate.ts";
import { hydrateSuspense } from "../control-flow/components/suspense/hydrate.ts";
import { hydrateSwitch } from "../control-flow/components/switch/hydrate.ts";
import { hydrateViewTransition } from "../control-flow/components/view-transition/hydrate.ts";
import { hydrateVirtual } from "../control-flow/components/virtual/hydrate.ts";
import { expandVisibleForHydrate } from "../control-flow/components/visible/hydrate.ts";
import {
  ASYNC_MARKER_CLOSE,
  ASYNC_MARKER_OPEN,
  DEFAULT_HYDRATION_ADAPTER,
  SUSPENDED_MARKER_CLOSE,
  SUSPENDED_MARKER_PREFIX,
  suspendedMarkerOpen,
  FUNCTION_MARKER_OPEN,
  FUNCTION_MARKER_CLOSE,
  TRUSTED_HTML_MARKER_CLOSE,
  TRUSTED_HTML_MARKER_OPEN,
  type HydrationAdapter,
} from "./markers.ts";
import {
  createComponentInstance,
  getCurrentInstance,
  latePartOf,
  setCurrentInstance,
  runComponentSetup,
  restoreEffectScope,
  handleComponentError,
  queueUpdatedHooks,
  fireMountedHooks,
  fireHydratedHooks,
  nextScopePath,
  reportRecoverableError,
  withScopePath,
} from "../component/instance.ts";
import {
  isIslandElement,
  islandWrapperElement,
  type IslandElement,
} from "../component/island.ts";
import { domOps } from "../renderer/dom-ops.ts";
import { HEAD_ELEMENT_ATTR, HEAD_ELEMENT_PROP } from "../common/element-markers.ts";
import type { MountedAsync } from "../renderer/types.ts";
import { setActiveEffectScope, type EffectScope } from "../reactivity/effect.ts";
import { isThenable, retrySuspendedSetup } from "../component/suspend.ts";
import type { ComponentInstance } from "../component/instance.ts";

/**
 * Hydration cursor — tracks our position in the DOM tree walk.
 */
export interface HydrationCursor {
  /** The parent node we are walking inside. */
  parent: Node;
  /** The next child node to process (null = exhausted). */
  current: Node | null;
  /** Adapter used to parse hydration markers. */
  adapter: HydrationAdapter;
}

/**
 * Advance the cursor to the next sibling.
 */
export function advance(cursor: HydrationCursor): Node | null {
  const node = cursor.current;
  if (node) {
    cursor.current = node.nextSibling;
  }
  return node;
}

// ─── Hydrate node ──────────────────────────────────────────

/**
 * Hydrate a single SinwanNode by walking existing DOM.
 * Does NOT create new nodes — reuses server-rendered ones.
 */
export function hydrateNode(
  node: SinwanNode,
  cursor: HydrationCursor,
): MountedNode {
  // null/undefined/boolean render nothing on the server: no server node
  // belongs to them. Insert an empty text node here instead of claiming the
  // next one (which belongs to the next child).
  if (node == null || typeof node === "boolean" || node === "") {
    const empty = document.createTextNode("");
    cursor.parent.insertBefore(empty, cursor.current);
    return { type: "text", node: empty };
  }

  // String: the HTML parser merges adjacent text, so a longer server text
  // node that starts with this string is split (the rest is the next child's).
  if (typeof node === "string") {
    return { type: "text", node: takeTextNode(cursor, node) };
  }

  // Number
  if (typeof node === "number") {
    return { type: "text", node: takeTextNode(cursor, String(node)) };
  }

  // Trusted HTML: the server wrapped its nodes in sinwan-h markers.
  if (node instanceof HtmlEscapedString) {
    return hydrateTrustedHtml(cursor);
  }

  // Signal / Computed → reactive text with marker comments
  if (isSignal(node) || isComputed(node)) {
    return hydrateReactiveText(node as any, cursor);
  }

  // React-compatible state getter → treat as reactive text
  if (typeof node === "function" && (node as any)[STATE_GETTER_MARKER]) {
    const sig = (node as any).__signal__;
    if (sig && (isSignal(sig) || isComputed(sig))) {
      return hydrateReactiveText(sig, cursor);
    }
  }

  // Binding descriptor (from explicitBindings mode in non-hoisted JSX).
  // Unwrap to the getter function — the function-getter path below handles it.
  if (isBindingDescriptor(node)) {
    return hydrateReactiveFunction((node as any).getter, cursor);
  }

  // Plain function getter (0-arity) — resolve for hydration,
  // attach effect so it stays reactive when dependencies change.
  if (typeof node === "function" && (node as any).length === 0) {
    return hydrateReactiveFunction(node as Function, cursor);
  }

  // Array → hydrate each child
  if (Array.isArray(node)) {
    return hydrateArray(node, cursor);
  }

  // A deferred template that was never built (JSX created outside any
  // component, such as what an async component returns after hydration):
  // bind its definition to the server DOM in place.
  if (isTemplateResult(node as unknown) && isUnbuiltTemplate(node as object)) {
    const deferred = node as unknown as SinwanTemplateResult;
    if (deferred.def && deferred.dynamics) {
      return hydrateServerTemplateResult(
        { def: deferred.def, dynamics: deferred.dynamics } as SinwanServerTemplateResult,
        cursor,
      );
    }
  }

  // Compiler-generated template result (live fragment from CSR): replace
  // the SSR nodes with the live template.
  if (isTemplateResult(node as unknown)) {
    return hydrateTemplateResult(
      templateToMount(node as unknown as SinwanTemplateResult),
      cursor,
    );
  }

  // Server template result (from hydration mode or SSR). Bind in-place to
  // the existing server-rendered DOM instead of creating + swapping.
  if (isServerTemplateResult(node as unknown)) {
    return hydrateServerTemplateResult(
      node as unknown as SinwanServerTemplateResult,
      cursor,
    );
  }

  // SinwanElement
  if (typeof node === "object" && node !== null && "tag" in node) {
    return hydrateElement(node as SinwanElement, cursor);
  }

  // Promise (an awaited child): adopt the
  // server nodes between its async markers, hydrate them once it resolves.
  if (node instanceof Promise) {
    return hydrateAsync(node, cursor, { idPath: nextScopePath(getCurrentInstance(), "P") });
  }

  // Fallback — skip a text node
  const textNode = advance(cursor) as Text;
  return { type: "text", node: textNode };
}

// ─── Reactive text hydration ──────────────────────────────

/**
 * Hydrate a Signal or Computed child (or a state getter's signal) of the
 * vnode path. A text value takes the server's text node (written between
 * `<!--sinwan-t:N-->` markers, which are removed; a missing one is created)
 * and updates it in place; the first node value replaces it with a reactive
 * block. A value that is a node from the start (the server wrote the node
 * itself) hydrates as a reactive block. The mounted record is a fragment whose
 * child is the text node, then the block. A getter the signal holds is read too.
 */
function hydrateReactiveText(
  reactive: { value: unknown },
  cursor: HydrationCursor,
): MountedNode {
  const read = (): unknown => resolve(reactive);
  const initial = untrack(read);
  if (initial != null && typeof initial === "object") {
    return hydrateReactiveFunction(read, cursor);
  }
  const text = reactiveText(initial);
  const textNode =
    text !== "" && isDomText(cursor.current) ? takeTextNode(cursor, text) : claimReactiveText(cursor);
  const mounted: MountedFragment = {
    type: "fragment",
    children: [{ type: "text", node: textNode }],
    anchor: null,
  };
  const bound = bindHydratedText(textNode, cursor.parent, read, (block) => {
    mounted.children = [block];
  });
  mounted.disposers = [
    () => {
      if (!bound.block()) bound.dispose();
    },
  ];
  return mounted;
}

/**
 * Hydrate a plain function getter (0-arity) that may return any SinwanNode.
 *
 * The server renders the resolved value directly. We hydrate the existing
 * DOM nodes, insert boundary anchors, and attach an effect so the whole
 * block is re-rendered when the function's signal dependencies change.
 *
 * A getter that returns a getter or a signal (a prop handed on as
 * `{() => props.label}`) is read all the way, as `mount` and the server do.
 * The server marks only text and empty values, so function markers at the
 * cursor belong to something inside the value when that is a node.
 */
function hydrateReactiveFunction(
  fn: Function,
  cursor: HydrationCursor,
): MountedNode {
  const owner = getCurrentInstance();
  const parent = cursor.parent;
  const firstNode = cursor.current;
  const read = (): unknown => resolve(fn);
  const initialValue = read();

  // If the server rendered function block markers, reuse them instead of
  // inserting our own. This avoids collapsing scalar function values into
  // adjacent text nodes during SSR.
  //
  // NOTE: The SSR <!--sinwan-r-->/<!--/sinwan-r--> markers are NOT removed
  // after hydration. They are reused as the startAnchor/endAnchor of the
  // MountedReactiveBlock, and the update effect relies on endAnchor to
  // insert replacement content (renderNodeToDOM(newValue, parent, endAnchor))
  // while removeMountedNode uses the anchors to find the node range. Removing
  // them would break the reactive update system. They stay as runtime anchors.
  const hasServerMarkers =
    (initialValue == null || typeof initialValue !== "object") &&
    firstNode &&
    firstNode.nodeType === 8 /* COMMENT_NODE */ &&
    cursor.adapter.isFunctionOpenMarker(firstNode as Comment);

  let startAnchor: Comment;
  if (hasServerMarkers) {
    startAnchor = firstNode as Comment;
    advance(cursor);
  } else {
    startAnchor = document.createComment(FUNCTION_MARKER_OPEN);
    if (firstNode) {
      parent.insertBefore(startAnchor, firstNode);
    } else {
      parent.appendChild(startAnchor);
    }
  }

  // Hydrate the resolved content. Boolean/null values have no SSR nodes,
  // so create a placeholder text node that will be replaced on update.
  let mountedContent: MountedNode;
  if (initialValue == null || typeof initialValue === "boolean") {
    const placeholder = document.createTextNode("");
    if (!hasServerMarkers) {
      parent.insertBefore(placeholder, cursor.current);
    }
    mountedContent = { type: "text", node: placeholder };
  } else {
    mountedContent = hydrateNode(initialValue as SinwanNode, cursor);
  }

  // Resolve or insert the end anchor after the hydrated content.
  let endAnchor: Comment;
  if (hasServerMarkers) {
    const endMarker = cursor.current;
    if (
      endMarker &&
      endMarker.nodeType === 8 &&
      cursor.adapter.isFunctionCloseMarker(endMarker as Comment)
    ) {
      endAnchor = endMarker as Comment;
      advance(cursor);
    } else {
      // Fallback if the close marker is missing.
      endAnchor = document.createComment(FUNCTION_MARKER_CLOSE);
      const contentNodes = getMountedDomNodes(mountedContent);
      const lastNode = contentNodes[contentNodes.length - 1];
      if (lastNode && lastNode.nextSibling) {
        parent.insertBefore(endAnchor, lastNode.nextSibling);
      } else {
        parent.appendChild(endAnchor);
      }
    }
  } else {
    endAnchor = document.createComment(FUNCTION_MARKER_CLOSE);
    const contentNodes = getMountedDomNodes(mountedContent);
    const lastNode = contentNodes[contentNodes.length - 1];
    if (lastNode && lastNode.nextSibling) {
      parent.insertBefore(endAnchor, lastNode.nextSibling);
    } else {
      parent.appendChild(endAnchor);
    }
  }

  let currentMounted = mountedContent;

  const { block, attachDispose } = createHydrationReactiveBlock(
    startAnchor,
    endAnchor,
    [mountedContent],
  );

  let initialized = false;
  attachDispose(
    effect(() => {
      const newValue = read();
      if (!initialized) {
        initialized = true;
        return;
      }
      if (currentMounted) {
        removeMountedNode(currentMounted);
      }
      currentMounted = withOptionalInstance(owner, () =>
        renderNodeToDOM(
          newValue as SinwanNode,
          parent,
          endAnchor,
          getParentNamespace(parent),
        ),
      );
      block.children = [currentMounted];
      if (owner) fireMountedHooks(owner);
      queueUpdatedHooks(owner);
    }),
  );

  return block;
}

// ─── Template result hydration ────────────────────────────

/**
 * Hydrate a compiler-generated template result.
 *
 * `_$createTemplate` already built a live DOM fragment with events and
 * reactive effects bound. During hydration we simply swap the SSR-rendered
 * subtree for the live fragment so the component is immediately interactive.
 * The number of top-level nodes in the fragment determines how many SSR
 * nodes we consume from the cursor.
 */
function hydrateTemplateResult(
  result: SinwanTemplateResult,
  cursor: HydrationCursor,
): MountedNode {
  const parent = cursor.parent;
  const fragment = result.fragment;

  // Count top-level nodes in the template fragment
  const liveNodes: Node[] = [];
  let child = fragment.firstChild;
  while (child) {
    liveNodes.push(child);
    child = child.nextSibling;
  }

  // Insert a positioning anchor comment (mirrors renderTemplateResultToDOM)
  // so getMountedDomNodes / removeMountedNode track this fragment correctly.
  const anchorComment = document.createComment("sinwan-t");
  const insertBefore = cursor.current;
  if (insertBefore) {
    parent.insertBefore(anchorComment, insertBefore);
  } else {
    parent.appendChild(anchorComment);
  }

  // Replace SSR-rendered nodes 1-for-1 with live template nodes
  // (which already have events and reactive effects bound).
  for (let i = 0; i < liveNodes.length; i++) {
    const ssrNode = cursor.current;
    if (ssrNode) {
      advance(cursor);
      parent.replaceChild(liveNodes[i]!, ssrNode);
    } else {
      parent.insertBefore(liveNodes[i]!, null);
    }
  }

  const mountedChildren: MountedNode[] = liveNodes.map((n) => {
    if (n.nodeType === 1) {
      return {
        type: "element" as const,
        node: n as Element,
        children: [],
        eventCleanups: null,
        attrDisposers: null,
        refCleanup: null,
      };
    }
    return { type: "text" as const, node: n as Text };
  });

  return {
    type: "fragment" as const,
    children: mountedChildren,
    anchor: anchorComment,
    disposers: result.disposers,
  };
}

/** The server HTML does not match a compiled template (internal signal). */
class TemplateHydrationMismatch extends Error {}

/**
 * Hydrate a compiled template against the server HTML, keeping every server
 * node: the template's parsed structure is walked next to the DOM. Elements
 * are matched by tag and get their attribute, event and ref slots bound;
 * static text is taken (split where the parser merged it with a slot's text);
 * each child slot consumes exactly the nodes the server rendered for it.
 * On a mismatch everything done so far is undone and the template is rendered
 * again on the client (`swapHydrateTemplate`).
 */
function hydrateServerTemplateResult(
  result: SinwanServerTemplateResult,
  cursor: HydrationCursor,
): MountedNode {
  const { def, dynamics } = result;
  const content = getTemplateContent(def);
  const start = cursor.current;
  const disposers: CleanupFn[] = [];

  // Where each slot lands in the parsed template.
  const elementSlots = new Map<Node, number[]>();
  const childSlots = new Map<Node, number>();
  for (let i = 0; i < def.slots.length; i++) {
    const slot = def.slots[i]!;
    const target = walkToSlot(content, slot.path, def);
    if (slot.type === "child") {
      childSlots.set(target, i);
    } else {
      const list = elementSlots.get(target);
      if (list) list.push(i);
      else elementSlots.set(target, [i]);
    }
  }

  const ctx: TemplateHydration = { def, dynamics, elementSlots, childSlots, disposers };
  try {
    const roots: MountedNode[] = [];
    for (let node = content.firstChild; node; node = node.nextSibling) {
      const mounted = hydrateTemplateNode(node, cursor, ctx);
      if (mounted) roots.push(mounted);
    }
    if (roots.length === 1 && roots[0]!.type === "element") {
      return { ...roots[0]!, attrDisposers: disposers };
    }
    return { type: "fragment", children: roots, disposers };
  } catch (err) {
    if (!(err instanceof TemplateHydrationMismatch)) throw err;
    for (const dispose of disposers) dispose();
    cursor.current = start;
    reportRecoverableError(getCurrentInstance(), new Error(`Hydration mismatch: ${err.message}; the template was rendered again on the client.`));
    if (typeof __DEV__ !== "undefined" && __DEV__) {
      devWarn(
        "SW210",
        `Hydration mismatch in ${describeOwner(getCurrentInstance())}: the server HTML does not match a compiled template (${err.message}), so it was rendered again on the client and its server nodes were replaced. Render the same content on the server and the client (no Date.now(), random values or browser-only checks while rendering).`,
      );
    }
    return swapHydrateTemplate(def, dynamics, cursor);
  }
}

interface TemplateHydration {
  def: TemplateDef;
  dynamics: unknown[];
  elementSlots: Map<Node, number[]>;
  childSlots: Map<Node, number>;
  disposers: CleanupFn[];
}

function hydrateTemplateNode(
  node: Node,
  cursor: HydrationCursor,
  ctx: TemplateHydration,
): MountedNode | null {
  const childSlot = ctx.childSlots.get(node);
  if (node.nodeType === 8 /* COMMENT_NODE */) {
    if (childSlot !== undefined) {
      hydrateTemplateChildSlot(ctx.dynamics[childSlot], cursor, ctx.disposers);
    }
    return null;
  }

  if (node.nodeType === 3 /* TEXT_NODE */) {
    const text = takeServerText(cursor, (node as Text).data);
    return text ? { type: "text", node: text } : null;
  }

  const element = node as Element;
  const server = cursor.current;
  if (
    !(isDomElement(server)) ||
    server.localName.toLowerCase() !== element.localName.toLowerCase()
  ) {
    throw new TemplateHydrationMismatch(
      `expected <${element.localName}>, found ${server ? server.nodeName.toLowerCase() : "nothing"}`,
    );
  }
  advance(cursor);

  let hasContentProp = false;
  let hasEvents = false;
  for (const i of ctx.elementSlots.get(element) ?? []) {
    const slot = ctx.def.slots[i]!;
    if (slot.type === "event") hasEvents = true;
    if (slot.type === "attr" && slot.name && HTML_CONTENT_PROPS.has(slot.name)) {
      hasContentProp = true;
    }
    bindElementSlot(slot, server, ctx.dynamics[i], ctx.disposers);
  }
  if (hasEvents) server.removeAttribute(cursor.adapter.eventAttr);

  // innerHTML / dangerouslySetInnerHTML: the server content is the element's
  // content, already set (and kept when identical).
  if (!hasContentProp) {
    const inner: HydrationCursor = {
      parent: server,
      current: server.firstChild,
      adapter: cursor.adapter,
    };
    if (childSlot !== undefined) {
      // Sole dynamic child: the slot fills the element.
      hydrateTemplateChildSlot(ctx.dynamics[childSlot], inner, ctx.disposers);
    } else {
      for (let child = element.firstChild; child; child = child.nextSibling) {
        hydrateTemplateNode(child, inner, ctx);
      }
    }
  }

  return {
    type: "element",
    node: server,
    children: [],
    eventCleanups: null,
    attrDisposers: null,
    refCleanup: null,
  };
}

/**
 * Take a static text from the server DOM. The HTML parser merges adjacent
 * text, so a longer text node that starts with it is split.
 */
function takeServerText(cursor: HydrationCursor, expected: string): Text | null {
  if (expected === "") return null;
  const node = cursor.current;
  if (!(isDomText(node)) || !node.data.startsWith(expected)) {
    throw new TemplateHydrationMismatch(
      `expected the text "${expected.slice(0, 40)}"`,
    );
  }
  if (node.data.length > expected.length) node.splitText(expected.length);
  advance(cursor);
  return node;
}

/** A template child slot: consume what the server rendered for its value. */
function hydrateTemplateChildSlot(
  value: unknown,
  cursor: HydrationCursor,
  disposers: CleanupFn[],
): void {
  if (isBindingDescriptor(value) || isReactive(value)) {
    hydrateReactiveChildSlot(value, cursor, disposers);
    return;
  }
  if (value == null || typeof value === "boolean") return;
  if (typeof value === "string" || typeof value === "number") {
    takeServerText(cursor, String(value));
    return;
  }
  const mounted = hydrateNode(value as SinwanNode, cursor);
  disposers.push(() => unmountNode(mounted));
}

/**
 * A reactive template child slot, as `bindReactiveChildSlot` binds it on the
 * client. An object becomes a node block over the server nodes; anything else
 * a live text node (the server wrote it between `sinwan-t` markers, or nothing
 * for an empty value) that turns into a node block the first time its value
 * is an object.
 */
function hydrateReactiveChildSlot(
  value: unknown,
  cursor: HydrationCursor,
  disposers: CleanupFn[],
): void {
  const getter = isBindingDescriptor(value) ? value.getter : undefined;
  const read = (): unknown => resolve(getter ?? value);
  const initial = untrack(read);
  if (initial != null && typeof initial === "object") {
    const mounted = hydrateReactiveFunction(read, cursor);
    disposers.push(() => unmountNode(mounted));
    return;
  }

  disposers.push(bindHydratedText(claimReactiveText(cursor), cursor.parent, read).dispose);
}

/** Text value of a reactive slot: nothing for `null`, `undefined` and booleans. */
function reactiveText(value: unknown): string {
  return value == null || typeof value === "boolean" ? "" : String(value);
}

/**
 * The text node of a reactive text slot: the one the server wrote between
 * `sinwan-t` markers (the markers are removed), an empty one when the markers
 * hold nothing, or an empty one inserted at the cursor when there are no
 * markers (the server wrote nothing for an empty value).
 */
function claimReactiveText(cursor: HydrationCursor): Text {
  const open = cursor.current;
  if (!isCommentNode(open) || cursor.adapter.parseTextOpenMarker(open) < 0) {
    const empty = document.createTextNode("");
    cursor.parent.insertBefore(empty, cursor.current);
    return empty;
  }
  advance(cursor);
  let textNode: Text;
  const text = cursor.current;
  if (isDomText(text)) {
    textNode = text;
    advance(cursor);
  } else {
    textNode = document.createTextNode("");
    cursor.parent.insertBefore(textNode, cursor.current);
  }
  const close = cursor.current;
  if (isCommentNode(close) && cursor.adapter.isTextCloseMarker(close)) {
    advance(cursor);
    close.remove();
  }
  open.remove();
  return textNode;
}

/** A hydrated text node bound to a reactive value by `bindHydratedText`. */
interface HydratedText {
  /** The block that replaced the text node once a value was a node, else null. */
  block(): MountedReactiveBlock | null;
  /** Stops the updates; unmounts the block when there is one. */
  dispose: CleanupFn;
}

/**
 * Bind a hydrated text node to `read`, as `bindReactiveChildSlot` does on the
 * client: text values update the node in place; the first value that is a
 * node replaces it with a reactive block (`replaceTextWithBlock`), which
 * renders every later value. `onBlock` is told when that happens.
 */
function bindHydratedText(
  textNode: Text,
  parent: Node,
  read: () => unknown,
  onBlock?: (block: MountedReactiveBlock) => void,
): HydratedText {
  const owner = getCurrentInstance();
  let nodes: ReactiveBlockHandle | null = null;
  let initialized = false;
  const dispose = effect(
    () => {
      if (nodes) {
        const handle = nodes;
        handle.clear();
        withOptionalInstance(owner, () => handle.mount(read() as SinwanNode));
        return;
      }
      const resolved = read();
      if (resolved != null && typeof resolved === "object") {
        nodes = replaceTextWithBlock(
          textNode,
          parent,
          resolved as SinwanNode,
          getParentNamespace(parent),
          owner,
          () => dispose(),
        );
        onBlock?.(nodes.block);
        return;
      }
      const next = reactiveText(resolved);
      if (textNode.data !== next) textNode.data = next;
      if (initialized && owner && owner._updatedHooks.length > 0) {
        queueUpdatedHooks(owner);
      }
      initialized = true;
    },
    { fixed: true },
  );
  return {
    block: () => nodes?.block ?? null,
    dispose: () => {
      if (nodes) {
        unmountNode(nodes.block);
      } else {
        dispose();
      }
    },
  };
}

/**
 * Fallback for templates that can't be hydrated in-place: temporarily disable
 * hydration mode, build a live fragment via _$createTemplate, and swap the SSR
 * nodes for the live fragment (the original Phase A behavior).
 */
function swapHydrateTemplate(
  def: import("../renderer/template-protocol.ts").TemplateDef,
  dynamics: unknown[],
  cursor: HydrationCursor,
): MountedNode {
  // Temporarily disable hydration mode so _$createTemplate builds a real
  // fragment, then swap the SSR nodes for the live fragment. Restore the
  // previous mode (not always `true`: this also runs outside `hydrate()`).
  const previousMode = isHydrationMode();
  setHydrationMode(false);
  try {
    const liveResult = _$createTemplate(def, dynamics);
    return hydrateTemplateResult(liveResult as SinwanTemplateResult, cursor);
  } finally {
    setHydrationMode(previousMode);
  }
}



// ─── Element hydration ────────────────────────────────────

/**
 * Hydrate an SinwanElement against existing DOM.
 */
export function hydrateElement(
  element: SinwanElement,
  cursor: HydrationCursor,
): MountedNode {
  const { tag, props, children } = element;

  // Fragment — hydrate children in place
  if (tag === "") {
    return hydrateArray(children, cursor);
  }

  // Island: its wrapper element around the component, hydrated in place.
  if (isIslandElement(element)) {
    return hydrateElement(islandWrapperElement(element as IslandElement), cursor);
  }

  if (
    tag === Show ||
    tag === For ||
    tag === Switch ||
    tag === Match ||
    tag === Index ||
    tag === Key ||
    tag === Dynamic ||
    tag === Portal ||
    tag === Virtual ||
    tag === ErrorBoundary
  ) {
    // Called directly, as on the server (no component instance: useId
    // positions stay equal on both sides).
    return hydrateElement((tag as Function)(props), cursor);
  }

  if (tag === Visible) {
    return hydrateElement(
      expandVisibleForHydrate({ tag, props, children: element.children }),
      cursor,
    );
  }

  if (isPortalElement(element)) {
    return hydratePortal(element, cursor);
  }

  if (
    isShowElement(element) ||
    isForElement(element) ||
    isSwitchElement(element) ||
    isMatchElement(element) ||
    isIndexElement(element) ||
    isKeyElement(element) ||
    isDynamicElement(element) ||
    isVirtualElement(element) ||
    isErrorBoundaryElement(element) ||
    isSuspenseElement(element) ||
    isActivityElement(element) ||
    isViewTransitionElement(element)
  ) {
    return hydrateControlFlow(element, cursor);
  }

  // Functional component
  if (typeof tag === "function") {
    return hydrateComponent(tag, props, cursor);
  }

  // Intrinsic HTML element
  if (typeof tag === "string") {
    return hydrateIntrinsic(tag, props, children, cursor);
  }

  return hydrateArray(children, cursor);
}

/**
 * Hydrate an intrinsic HTML element.
 * Reuses the existing DOM element, attaches events and reactive attributes.
 */
function hydrateIntrinsic(
  tag: string,
  props: Record<string, unknown>,
  children: SinwanNode[],
  cursor: HydrationCursor,
): MountedNode {
  // A head element (`<title>`, `<meta>`, a stylesheet…) the server moved into
  // `<head>` (`renderShell`): hydrate that copy; if there is none, render it.
  if (props[HEAD_ELEMENT_PROP] === true && !isElementAt(cursor.current, tag)) {
    const hoisted = takeHoistedHeadElement(tag, latePartOf(getCurrentInstance()));
    if (hoisted) {
      return hydrateIntrinsic(tag, { ...props, [HEAD_ELEMENT_PROP]: false }, children, {
        parent: hoisted.parentNode ?? document.head,
        current: hoisted,
        adapter: cursor.adapter,
      });
    }
    return renderElementToDOM({ tag, props, children }, cursor.parent, cursor.current);
  }

  const el = advance(cursor) as Element;

  if (!el || el.nodeType !== 1 /* ELEMENT_NODE */) {
    // Mismatch — remove the wrong node from the DOM so it doesn't stay
    // orphaned, then fall back to an empty text node.
    reportRecoverableError(
      getCurrentInstance(),
      new Error(`Hydration mismatch: expected <${tag}>, found ${el ? el.nodeName.toLowerCase() : "nothing"}.`),
    );
    if (typeof __DEV__ !== "undefined" && __DEV__) {
      devWarn(
        "SW210",
        `Hydration mismatch in ${describeOwner(getCurrentInstance())}: expected <${tag}>, found ${el ? el.nodeName.toLowerCase() : "nothing"}.`,
      );
    }
    if (el && el.parentNode) {
      el.parentNode.removeChild(el);
    }
    return { type: "text", node: document.createTextNode("") };
  }

  // Remove hydration-specific attributes
  el.removeAttribute(cursor.adapter.componentAttr);
  el.removeAttribute(cursor.adapter.eventAttr);

  // Attach reactive attributes (signals in props)
  const attrDisposers = hydrateAttributes(el, props);

  // Attach event handlers
  const eventCleanups = bindEvents(el, props);
  const refCleanup = applyRef(el, props.ref);

  // Hydrate children
  const childCursor: HydrationCursor = {
    parent: el,
    current: el.firstChild,
    adapter: cursor.adapter,
  };

  const mountedChildren: MountedNode[] = [];
  for (const child of children) {
    mountedChildren.push(hydrateNode(child, childCursor));
  }

  return {
    type: "element",
    node: el,
    children: mountedChildren,
    eventCleanups,
    attrDisposers,
    refCleanup,
  };
}

/**
 * Hydrate attributes — only attach effects for reactive (signal/computed) props.
 * Static attributes are already correct from SSR.
 */
function hydrateAttributes(
  el: Element,
  props: Record<string, unknown>,
): CleanupFn[] | null {
  let disposers: CleanupFn[] | null = null;
  const owner = getCurrentInstance();

  for (const [key, value] of Object.entries(props)) {
    if (
      key === "children" ||
      key === "key" ||
      key === "ref" ||
      isEventProp(key)
    )
      continue;

    if (
      isSignal(value) ||
      isComputed(value) ||
      (typeof value === "function" &&
        value.length === 0 &&
        !(STATE_GETTER_MARKER in value))
    ) {
      // Reactive attribute — needs an effect
      const state = { previousStyleProps: new Set<string>() };
      let initialized = false;
      const dispose = effect(() => {
        setSingleAttribute(el, key, resolve(value), state);
        if (initialized) {
          queueUpdatedHooks(owner);
        }
        initialized = true;
      });
      if (!disposers) disposers = [];
      disposers.push(dispose);
    } else if (isBindingDescriptor(value)) {
      // Binding descriptor (from explicitBindings mode) — unwrap to getter
      // and attach an effect, same as a reactive function attribute.
      const getter = (value as any).getter;
      const state = { previousStyleProps: new Set<string>() };
      let initialized = false;
      const dispose = effect(() => {
        setSingleAttribute(el, key, resolve(getter), state);
        if (initialized) {
          queueUpdatedHooks(owner);
        }
        initialized = true;
      });
      if (!disposers) disposers = [];
      disposers.push(dispose);
    } else if (
      typeof value === "function" &&
      (value as any)[STATE_GETTER_MARKER]
    ) {
      const sig = (value as any).__signal__;
      if (sig && (isSignal(sig) || isComputed(sig))) {
        const state = { previousStyleProps: new Set<string>() };
        let initialized = false;
        const dispose = effect(() => {
          setSingleAttribute(el, key, sig.value, state);
          if (initialized) {
            queueUpdatedHooks(owner);
          }
          initialized = true;
        });
        if (!disposers) disposers = [];
        disposers.push(dispose);
      }
    }
    // Static attributes: already rendered by SSR — skip
  }

  return disposers;
}

export function createHydrationReactiveBlock(
  startAnchor: Comment,
  endAnchor: Comment,
  children: MountedNode[],
): {
  block: MountedReactiveBlock;
  attachDispose: { (dispose: CleanupFn): void };
} {
  let disposeFn: CleanupFn | undefined;
  const block: MountedReactiveBlock = {
    type: "reactive-block",
    startAnchor,
    endAnchor,
    children,
    dispose: function disposeHydrationBlock() {
      if (disposeFn) {
        disposeFn();
      }
    },
  };
  return {
    block,
    attachDispose: function attachDispose(dispose: CleanupFn) {
      disposeFn = dispose;
    },
  };
}

function hydrateControlFlow(
  element: SinwanElement,
  cursor: HydrationCursor,
): MountedNode {
  if (isShowElement(element)) {
    return hydrateShow(element, cursor);
  }

  if (isForElement(element)) {
    return hydrateFor(element, cursor);
  }

  if (isSwitchElement(element)) {
    return hydrateSwitch(element, cursor);
  }

  if (isMatchElement(element)) {
    return hydrateMatch(element, cursor);
  }

  if (isIndexElement(element)) {
    return hydrateIndex(element, cursor);
  }

  if (isKeyElement(element)) {
    return hydrateKey(element, cursor);
  }

  if (isDynamicElement(element)) {
    return hydrateDynamic(element, cursor);
  }

  if (isVirtualElement(element)) {
    return hydrateVirtual(element, cursor);
  }

  if (isErrorBoundaryElement(element)) {
    return hydrateErrorBoundary(element, cursor);
  }

  if (isSuspenseElement(element)) {
    return hydrateSuspense(element, cursor);
  }

  if (isActivityElement(element)) {
    return hydrateActivity(element, cursor);
  }

  return hydrateViewTransition(element, cursor);
}

export function hydrateContent(
  content: unknown,
  cursor: HydrationCursor,
): MountedNode {
  if (content == null || typeof content === "boolean") {
    return hydrateArray([], cursor);
  }
  return Array.isArray(content)
    ? hydrateArray(content, cursor)
    : hydrateNode(content as SinwanNode, cursor);
}

/** Run `run` in hydration mode, or out of it with `on: false` (content drawn beside server nodes). */
export function inHydrationMode<T>(run: () => T, on = true): T {
  const prevMode = isHydrationMode();
  setHydrationMode(on);
  try {
    return run();
  } finally {
    setHydrationMode(prevMode);
  }
}

// Node kinds by `nodeType`, so hydration needs no `Text`/`Comment`/`Element`
// globals (a DOM given only as `document`).

/** Whether `node` is a comment. */
export function isCommentNode(node: Node | null | undefined): node is Comment {
  return node != null && node.nodeType === 8 /* COMMENT_NODE */;
}

/** The record of a server node that is kept as it is: removed with what it stands in, never bound. */
export function untouched(node: Node): MountedNode {
  return { type: "text", node: node as Text };
}

/** Whether `node` is a text node. */
function isDomText(node: Node | null | undefined): node is Text {
  return node != null && node.nodeType === 3 /* TEXT_NODE */;
}

/** Whether `node` is an element. */
function isDomElement(node: Node | null | undefined): node is Element {
  return node != null && node.nodeType === 1 /* ELEMENT_NODE */;
}

/** Whether `node` is the suspended marker the server wrote for the component at `idPath`. */
function isSuspendedMarkerFor(node: Node | null, idPath: string | undefined): boolean {
  return idPath !== undefined && isCommentNode(node) && node.data === suspendedMarkerOpen(idPath);
}

const ASYNC_MARKERS: RangeMarkers = {
  isOpen: (data) => data === ASYNC_MARKER_OPEN,
  close: ASYNC_MARKER_CLOSE,
};

const SUSPENDED_MARKERS: RangeMarkers = {
  isOpen: (data) => data.startsWith(SUSPENDED_MARKER_PREFIX),
  close: SUSPENDED_MARKER_CLOSE,
};

/**
 * Run a component's setup (with `instance` current) and hydrate its result
 * at `cursor`; used for every component and the `hydrate()` root.
 *
 * A setup that throws a promise (it suspended: `lazy`, `use(promise)`) gets a
 * promise of its setup run again once that settles. When the server marked
 * this component as suspended (`<!--sinwan-s:<path>-->`), its nodes are kept
 * and hydrated in place then, even inside a `<Suspense>`; without the marker,
 * a boundary handles it, else the nodes stay as they are (like an async
 * component without markers). When the server suspended and the browser does
 * not, the markers are stepped over.
 */
export function setupAndHydrate(
  instance: ComponentInstance,
  component: Function,
  props: Record<string, unknown>,
  cursor: HydrationCursor,
): { child: MountedNode; prevScope: EffectScope | null } {
  const marked = isSuspendedMarkerFor(cursor.current, instance.idPath);
  let result: unknown;
  let prevScope: EffectScope | null;
  let suspended = false;
  try {
    ({ result, prevScope } = runComponentSetup(instance, () => component(props)));
  } catch (err) {
    if (!isThenable(err) || (!marked && getActiveSuspenseBoundary())) throw err;
    result = retrySuspendedSetup(instance, (p) => component(p), props, err, (run) => inHydrationMode(run));
    prevScope = setActiveEffectScope(null);
    suspended = true;
  }
  if (result instanceof Promise) instance.isAsyncPending = true;
  if (marked && suspended) {
    return {
      child: hydrateAsync(result as Promise<unknown>, cursor, { markers: SUSPENDED_MARKERS }),
      prevScope,
    };
  }
  if (marked) advance(cursor);
  const child =
    result instanceof Promise
      ? hydrateAsync(result, cursor)
      : hydrateNode(result as SinwanNode, cursor);
  if (marked && isCommentNode(cursor.current) && cursor.current.data === SUSPENDED_MARKER_CLOSE) {
    advance(cursor);
  }
  return { child, prevScope };
}

/**
 * Hydrate a functional component.
 * Creates a ComponentInstance, runs setup, then hydrates the returned tree.
 */
function hydrateComponent(
  component: Function,
  props: Record<string, unknown>,
  cursor: HydrationCursor,
): MountedNode {
  const parentInstance = getCurrentInstance();
  const instance = createComponentInstance(
    component as any,
    props,
    parentInstance,
  );

  if (parentInstance) {
    parentInstance.children.push(instance);
  }

  const prevInstance = setCurrentInstance(instance);

  let child: MountedNode;

  // Setup runs with the instance as the effect scope, so its effects are
  // disposed on unmount (they used to keep running after `unmount()`).
  let prevScope: EffectScope | null = null;
  try {
    const hydrated = setupAndHydrate(instance, component, props, cursor);
    child = hydrated.child;
    prevScope = hydrated.prevScope;
    restoreEffectScope(prevScope);
  } catch (err) {
    restoreEffectScope(prevScope);
    setCurrentInstance(prevInstance);

    const boundary = getActiveSuspenseBoundary();
    if (
      boundary &&
      err &&
      typeof err === "object" &&
      typeof (err as any).then === "function"
    ) {
      boundary.promises.add(err as PromiseLike<unknown>);
      throw err;
    }

    // The nearest catcher wins: an active ErrorBoundary closer than any
    // `onError` handler takes the error (rethrown to it, not logged).
    if (errorBoundaryCatches(instance)) {
      throw err;
    }
    if (!handleComponentError(instance, err as Error)) {
      throw err;
    }
    const textNode = advance(cursor) as Text;
    return {
      type: "component",
      children: [
        { type: "text", node: textNode ?? document.createTextNode("") },
      ],
      disposers: [],
      instance,
    };
  }

  setCurrentInstance(prevInstance);
  instance.element = child;

  return {
    type: "component",
    children: [child],
    disposers: instance.effects,
    instance,
  };
}

// ─── Array hydration ───────────────────────────────────────

/**
 * Hydrate an array of children. The anchor stands before them, as in
 * `renderFragmentToDOM`: `getMountedDomNodes` gives it first, and lists place
 * the row before by it.
 */
function hydrateArray(
  nodes: SinwanNode[],
  cursor: HydrationCursor,
): MountedNode {
  const anchor = document.createComment("sinwan-f");
  cursor.parent.insertBefore(anchor, cursor.current);
  const children: MountedNode[] = [];
  for (const child of nodes) {
    children.push(hydrateNode(child, cursor));
  }
  return { type: "fragment", children, anchor };
}

// ─── Control flow hydration helpers ────────────────────────

export function makeReactiveBlock(
  initialMounted: MountedNode,
  getContent: { (): SinwanNode | null },
  getCompareValue?: { (): unknown },
): MountedNode {
  // Get all DOM nodes belonging to the initial hydrated content
  const domNodes = getMountedDomNodes(initialMounted);

  const firstNode = domNodes[0];
  // No DOM to wrap - just return the original mounted node
  const parent = firstNode?.parentNode;
  if (!firstNode || !parent) return initialMounted;

  // Insert anchor comments around the hydrated content
  const startAnchor = (parent.ownerDocument || document).createComment(
    "Sinwan-hyd-b",
  );
  const endAnchor = (parent.ownerDocument || document).createComment(
    "/Sinwan-hyd-b",
  );

  parent.insertBefore(startAnchor, firstNode);
  const lastNode = domNodes[domNodes.length - 1];
  if (lastNode.nextSibling) {
    parent.insertBefore(endAnchor, lastNode.nextSibling);
  } else {
    parent.appendChild(endAnchor);
  }

  const owner = getCurrentInstance();
  const namespace = getParentNamespace(parent);
  let isFirstRun = true;
  let prevValue: unknown;

  const { block, attachDispose } = createHydrationReactiveBlock(
    startAnchor,
    endAnchor,
    [initialMounted],
  );

  const disposeEffect = effect(() => {
    // When a comparison getter is provided (Show, Dynamic), track only the
    // value that should trigger a re-render. This mirrors the client-side
    // renderShowBlock/renderDynamicBlock optimization and prevents a wrapping
    // block from destroying/recreating its subtree when a computed `when`
    // (or component `tag`) re-evaluates to the same value — e.g. a <Show>
    // wrapping an <Index>/<For> whose `when` depends on the same list.
    if (getCompareValue) {
      const value = getCompareValue();

      // Skip first run - DOM is already hydrated
      if (isFirstRun) {
        isFirstRun = false;
        prevValue = value;
        return;
      }

      // Value unchanged — leave the existing subtree (and its fine-grained
      // reactivity) intact instead of re-rendering.
      if (Object.is(value, prevValue)) {
        return;
      }
      prevValue = value;

      const content = getContent();
      try {
        clearChildren(block);
        if (content != null) {
          block.children = renderBlockContent(
            content as SinwanNode,
            parent,
            endAnchor,
            namespace,
            owner,
          );
        } else {
          block.children = [];
        }
        fireMountedAndQueueUpdated(owner);
      } catch (e) {
        console.error("[Sinwan hydration reactive block]", e);
      }
      return;
    }

    // Calling getContent() reads reactive values, tracking dependencies
    const content = getContent();

    // Skip first run - DOM is already hydrated
    if (isFirstRun) {
      isFirstRun = false;
      return;
    }

    try {
      // Clear existing children DOM (between anchors)
      clearChildren(block);

      // Render new content between anchors
      if (content != null) {
        const newMounted = renderBlockContent(
          content as SinwanNode,
          parent,
          endAnchor,
          namespace,
          owner,
        );
        block.children = newMounted;
      } else {
        block.children = [];
      }

      fireMountedAndQueueUpdated(owner);
    } catch (e) {
      console.error("[Sinwan hydration reactive block]", e);
    }
  });

  attachDispose(disposeEffect);
  return block;
}

/**
 * Hydrate trusted HTML (`safeHtml`, `raw`): take the server nodes between
 * `<!--sinwan-h-->` and `<!--/sinwan-h-->`. Output without markers (older
 * servers) is one node, as before.
 */
function hydrateTrustedHtml(cursor: HydrationCursor): MountedNode {
  const open = cursor.current;
  if (!(isCommentNode(open)) || open.data !== TRUSTED_HTML_MARKER_OPEN) {
    const node = advance(cursor) as Text;
    return { type: "text", node };
  }
  advance(cursor);
  const children: MountedNode[] = [];
  while (cursor.current) {
    const node = advance(cursor)!;
    const isClose = isCommentNode(node) && node.data === TRUSTED_HTML_MARKER_CLOSE;
    children.push(
      isDomElement(node)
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
    if (isClose) break;
  }
  return { type: "fragment", children, anchor: open };
}

/**
 * The server text node for `text` (jsx-path hydration). Split when the parser
 * merged it with the following text; otherwise taken as is (as before).
 */
function takeTextNode(cursor: HydrationCursor, text: string): Text {
  const node = cursor.current;
  if (
    isDomText(node) &&
    text !== "" &&
    node.data.length > text.length &&
    node.data.startsWith(text)
  ) {
    node.splitText(text.length);
  }
  return advance(cursor) as Text;
}

// ─── Async content ─────────────────────────────────────────

/** Comments the server wrote around a range of nodes. */
interface RangeMarkers {
  isOpen(data: string): boolean;
  close: string;
}

/** The comment that closes `open` (such ranges can nest), added at the end of `parent` when the HTML was cut off. */
export function closeMarkerOf(open: Comment, parent: Node, { isOpen, close }: RangeMarkers): Comment {
  let depth = 0;
  for (let node = open.nextSibling; node; node = node.nextSibling) {
    if (!isCommentNode(node)) continue;
    if (isOpen(node.data)) depth++;
    else if (node.data === close && depth-- === 0) return node;
  }
  return parent.appendChild(document.createComment(close));
}

/**
 * Hydrate a promise (an async component's result, or an awaited child). The
 * server wrapped what it rendered in `<!--sinwan-a-->…<!--/sinwan-a-->`: those
 * nodes are kept as they are and hydrated in place when the promise
 * resolves, then the owner's `onMounted` and `onHydrated` hooks run.
 */
function hydrateAsync(
  promise: Promise<unknown>,
  cursor: HydrationCursor,
  { markers = ASYNC_MARKERS, idPath }: { markers?: RangeMarkers; idPath?: string } = {},
): MountedNode {
  const open = cursor.current;
  if (!(isCommentNode(open)) || !markers.isOpen(open.data)) {
    // HTML from a server without async markers: let a Suspense boundary
    // handle it as before; outside one, the part stays static.
    if (getActiveSuspenseBoundary()) throw promise;
    if (typeof __DEV__ !== "undefined" && __DEV__) {
      devWarn(
        "SW212",
        `An async component in ${describeOwner(getCurrentInstance())} has no <!--sinwan-a--> markers in the server HTML, so its server nodes stay static. Render the page with this version's hydratable renderers.`,
      );
    }
    const owner = getCurrentInstance();
    promise.then(undefined, (reason: unknown) => reportAsyncError(owner, reason));
    return { type: "text", node: document.createTextNode("") };
  }

  const parent = cursor.parent;
  const endAnchor = closeMarkerOf(open, parent, markers);
  cursor.current = endAnchor.nextSibling;

  const placeholder = domOps.createTextNode("");
  parent.insertBefore(placeholder, endAnchor);
  const waiting: MountedNode[] = [];
  for (let node = open.nextSibling; node && node !== endAnchor; node = node.nextSibling) {
    waiting.push(untouched(node));
  }
  const mounted: MountedAsync = {
    type: "async",
    startAnchor: open,
    endAnchor,
    placeholder,
    children: waiting,
    disposed: false,
  };
  const owner = getCurrentInstance();
  const adapter = cursor.adapter;

  promise.then(
    (resolved) => {
      if (mounted.disposed) return;
      if (owner) owner.isAsyncPending = false;
      const host = endAnchor.parentNode ?? parent;
      const inner: HydrationCursor = { parent: host, current: open.nextSibling, adapter };
      const prevMode = isHydrationMode();
      setHydrationMode(true);
      try {
        const hydrateResolved = () =>
          resolved && typeof resolved === "object" && "tag" in resolved
            ? hydrateElement(resolved as SinwanElement, inner)
            : hydrateNode(resolved as SinwanNode, inner);
        mounted.children = [withScopePath(owner, idPath, hydrateResolved)];
      } catch (err) {
        reportAsyncError(owner, err);
        return;
      } finally {
        setHydrationMode(prevMode);
      }
      domOps.remove(placeholder);
      if (owner) {
        fireMountedHooks(owner);
        fireHydratedHooks(owner);
      }
      queueUpdatedHooks(owner);
    },
    (reason: unknown) => {
      if (mounted.disposed) return;
      // Like a synchronous setup error: nearest ErrorBoundary / onError, else
      // logged. The component never mounts.
      reportAsyncError(owner, reason);
    },
  );

  return mounted;
}

function reportAsyncError(owner: ReturnType<typeof getCurrentInstance>, reason: unknown): void {
  const error = reason instanceof Error ? reason : new Error(String(reason));
  if (owner) handleComponentError(owner, error);
  else console.error("[Sinwan] Unhandled component error:", error);
}

// ─── Head elements ─────────────────────────────────────────

/** Whether `node` is a `tag` element in place (not one the server moved to the head). */
function isElementAt(node: Node | null, tag: string): boolean {
  return (
    isDomElement(node) &&
    node.localName === tag &&
    !node.hasAttribute(HEAD_ELEMENT_ATTR)
  );
}

/**
 * The first `tag` element the server moved into `<head>` that is not hydrated
 * yet, from the late part `part` (`""`: from the page itself).
 */
function takeHoistedHeadElement(tag: string, part: string): Element | null {
  for (const candidate of document.head.querySelectorAll(tag)) {
    if (candidate.getAttribute(HEAD_ELEMENT_ATTR) !== part) continue;
    candidate.removeAttribute(HEAD_ELEMENT_ATTR);
    return candidate;
  }
  return null;
}
