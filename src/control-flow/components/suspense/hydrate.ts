import type { SinwanElement, SinwanNode } from "../../../types.ts";
import type { MountedNode } from "../../../renderer/types.ts";
import { effect, untrack } from "../../../reactivity/effect.ts";
import { signal } from "../../../reactivity/index.ts";
import {
  createPartScope,
  fireHydratedHooks,
  fireMountedHooks,
  fireUnmountedHooks,
  getCurrentInstance,
  handleComponentError,
  queueUpdatedHooks,
  withInstance,
  type ComponentInstance,
} from "../../../component/instance.ts";
import { isThenable } from "../../../component/suspend.ts";
import {
  pushSuspenseBoundary,
  popSuspenseBoundary,
  type AsyncComponentResults,
  type SuspenseBoundary,
} from "../../../renderer/suspense-boundary.ts";
import { domOps } from "../../../renderer/dom-ops.ts";
import { renderNodeToDOM } from "../../../renderer/render-children.ts";
import { getParentNamespace } from "../../../renderer/render-element.ts";
import { isHydrationMode, setHydrationMode } from "../../../renderer/template.ts";
import {
  getMountedDomNodes,
  removeMountedNode,
  unmountNode,
} from "../../../renderer/unmount.ts";
import { lateStore } from "../../../hydration/late.ts";
import { LATE_CLOSE_PREFIX, latePartId, parseLateMarker } from "../../../hydration/markers.ts";
import {
  createHydrationReactiveBlock,
  hydrateNode,
  untouched,
  type HydrationCursor,
} from "../../../hydration/walk.ts";
import { resolveFallbackDelay } from "../../shared/resolveFallbackDelay.ts";
import { fireMountedAndQueueUpdated } from "../../shared/fireMountedAndQueueUpdated.ts";
import { hostOf } from "../../shared/hostOf.ts";
import { withOptionalInstance } from "../../shared/withOptionalInstance.ts";

/** Suspense children as a list (none, one node or an array). */
function toChildArray(children: SinwanNode | undefined): SinwanNode[] {
  return children == null ? [] : Array.isArray(children) ? children : [children];
}

/** Where the server left the content of this `<Suspense>` for later (`late` option of the streams). */
interface LatePlaceAt {
  readonly id: string;
  /** Its content stands there. Otherwise its fallback does. */
  readonly ready: boolean;
  /** The content can still arrive. */
  readonly coming: boolean;
  readonly open: Comment;
  readonly close: Comment;
}

function isComment(node: Node | null): node is Comment {
  return node?.nodeType === 8;
}

/** The scopes of the late part `id`, where components count and read as on the server. */
function scopesOf(owner: ComponentInstance, id: string) {
  const path = id.slice(latePartId(owner.identifierPrefix, "").length);
  return {
    content() {
      const scope = createPartScope(owner, path);
      scope._latePart = id;
      return scope;
    },
    fallback: () => createPartScope(owner, `${path}.F`),
  };
}

/** The late part at the cursor, if the server marked one there. */
function latePlaceAt({ current: open, parent }: HydrationCursor): LatePlaceAt | undefined {
  const marker = isComment(open) ? parseLateMarker(open.data) : undefined;
  if (!marker || !isComment(open)) return undefined;
  const { id, place } = marker;
  const data = LATE_CLOSE_PREFIX + id;
  let close: Node | null = open.nextSibling;
  while (close && !(isComment(close) && close.data === data)) close = close.nextSibling;
  if (!isComment(close)) close = parent.appendChild(document.createComment(data));

  const ready = place === "ready";
  const store = lateStore();
  const coming = place === "waiting" && store !== undefined && !store.over;
  return { id, ready, coming, open, close: close as Comment };
}

/**
 * Hydrate a `<Suspense>` boundary from SSR children (or fallback on throw).
 * The first pass adopts the server HTML; with `fallbackDelay`, later
 * suspensions render nothing until the delay has passed, then the fallback.
 *
 * When the server sent the page before the content was ready, the first pass
 * adopts the fallback. The content is hydrated in place when it arrives, or
 * rendered here when it does not.
 */
export function hydrateSuspense(
  element: SinwanElement,
  cursor: HydrationCursor,
): MountedNode {
  const props = element.props as {
    fallback: SinwanNode;
    children?: SinwanNode;
    fallbackDelay?: unknown;
  };
  const delay = resolveFallbackDelay(props.fallbackDelay);
  let fallbackTimer: ReturnType<typeof setTimeout> | undefined;
  const cancelFallbackTimer = () => {
    clearTimeout(fallbackTimer);
    fallbackTimer = undefined;
  };
  const retrySignal = signal(0);
  const owner = getCurrentInstance();

  const startAnchor = document.createComment("sinwan-b");
  const endAnchor = document.createComment("/sinwan-b");
  const { parent, adapter } = cursor;

  parent.insertBefore(startAnchor, cursor.current);

  const { block, attachDispose } = createHydrationReactiveBlock(
    startAnchor,
    endAnchor,
    [],
  );

  /** Renders `node` at the end of the block, below the component that owns it. */
  const renderInBlock = (node: SinwanNode, below = owner): MountedNode => {
    const host = hostOf(parent, endAnchor);
    return withOptionalInstance(below, () =>
      renderNodeToDOM(node, host, endAnchor, getParentNamespace(host)),
    );
  };

  let initialized = false;
  let disposed = false;
  let retryScheduled = false;
  let fallbackNode: MountedNode | null = null;
  let contentNodes: MountedNode[] = [];
  /** What the content and the fallback of a late part belong to. */
  let contentScope: ComponentInstance | null = null;
  let fallbackScope: ComponentInstance | null = null;
  /** The ID of the late part this place waits for. */
  let waitingFor: string | undefined;
  const asyncComponentResults: AsyncComponentResults = new Map();

  /** Renders the children again, once whatever runs now is done. */
  const retry = () => {
    if (disposed || retryScheduled) return;
    retryScheduled = true;
    queueMicrotask(() => {
      retryScheduled = false;
      if (!disposed) retrySignal.value = retrySignal.value + 1;
    });
  };

  /**
   * Runs `attempt` as the boundary of what suspends in it. Returns whether it
   * suspended: then the children are rendered again when the promise settles,
   * either way. The retry rethrows a rejection as that component's error (no
   * unhandled rejection).
   */
  const suspends = (attempt: () => void): boolean => {
    const boundary: SuspenseBoundary = {
      promises: new Set(),
      onResolved: retry,
      asyncComponentResults,
    };
    pushSuspenseBoundary(boundary);
    let suspended = false;
    try {
      attempt();
    } catch (err) {
      if (!isThenable(err)) throw err;
      boundary.promises.add(err);
      suspended = true;
    } finally {
      popSuspenseBoundary();
    }
    for (const promise of boundary.promises) promise.then(retry, retry);
    return suspended;
  };

  const dropFallbackScope = () => {
    if (fallbackScope) fireUnmountedHooks(fallbackScope);
    fallbackScope = null;
  };

  const show = (nodes: MountedNode[]) => {
    block.children = contentNodes = nodes;
  };

  /**
   * Hydrates the children on the content of a late part, which stands between
   * its markers. An error goes to the nearest catcher, as from an async
   * component: returns whether there was none.
   */
  const adoptPart = ({ open, close }: LatePlaceAt, scope: ComponentInstance): boolean => {
    const nodes: MountedNode[] = [];
    const at: HydrationCursor = {
      parent: hostOf(parent, open),
      current: open.nextSibling,
      adapter,
    };
    let suspended = false;
    let failure: Error | undefined;
    try {
      suspended = suspends(() =>
        withInstance(scope, () => {
          for (const child of toChildArray(props.children)) {
            if (child != null) nodes.push(hydrateNode(child, at));
          }
        }),
      );
    } catch (err) {
      failure = err instanceof Error ? err : new Error(String(err));
    }
    if (suspended || failure) {
      const taken = new Set(nodes.flatMap(getMountedDomNodes));
      for (let node = open.nextSibling; node && node !== close; node = node.nextSibling) {
        if (!taken.has(node)) nodes.push(untouched(node));
      }
    }
    show(nodes);
    domOps.remove(open);
    domOps.remove(close);
    if (failure) handleComponentError(scope, failure);
    return !failure;
  };

  /** The content of a late part has arrived, or does not come (`content` is missing). */
  const arrive = (place: LatePlaceAt, scope: ComponentInstance, content?: DocumentFragment) => {
    const { open, close } = place;
    const store = lateStore();
    contentScope = scope;
    if (!content || !store) {
      domOps.remove(open);
      domOps.remove(close);
      block.children = fallbackNode ? [fallbackNode] : [];
      contentNodes = [];
      retry();
      return;
    }
    dropFallbackScope();
    if (fallbackNode) unmountNode(fallbackNode);
    fallbackNode = null;
    store.put(open, content);

    const prevMode = isHydrationMode();
    setHydrationMode(true);
    const adopted = adoptPart(place, scope);
    setHydrationMode(prevMode);
    if (!adopted) return;
    fireMountedHooks(scope);
    fireHydratedHooks(scope);
    queueUpdatedHooks(owner);
  };

  /** First pass: takes over what the server wrote. */
  const adopt = () => {
    const place = latePlaceAt(cursor);
    if (place && owner) {
      const { id, open, close } = place;
      const scopes = scopesOf(owner, id);
      cursor.current = close.nextSibling;
      parent.insertBefore(endAnchor, cursor.current);
      if (place.ready) {
        contentScope = scopes.content();
        adoptPart(place, contentScope);
      } else {
        fallbackScope = scopes.fallback();
        const at: HydrationCursor = { parent, current: open.nextSibling, adapter };
        fallbackNode = withInstance(fallbackScope, () => hydrateNode(props.fallback, at));
        block.children = [untouched(open), fallbackNode, untouched(close)];
        if (place.coming) {
          waitingFor = id;
          lateStore()?.wait.set(id, (content) => arrive(place, scopes.content(), content));
        } else arrive(place, scopes.content());
      }
      return;
    }

    const nodes: MountedNode[] = [];
    const suspended = suspends(() => {
      for (const child of toChildArray(props.children)) {
        if (child != null) nodes.push(hydrateNode(child, cursor));
      }
    });
    // Content hydrated before the suspending child stays tracked, so the
    // retry removes it with the fallback.
    if (suspended) nodes.push(hydrateNode(props.fallback, cursor));
    parent.insertBefore(endAnchor, cursor.current);
    show(nodes);
  };

  /** Any later pass: renders the children, and the fallback while they wait. */
  const render = () => {
    for (const node of contentNodes) removeMountedNode(node);
    contentNodes = [];

    const nodes: MountedNode[] = [];
    let done = false;
    try {
      const suspended = suspends(() => {
        for (const child of toChildArray(props.children)) {
          if (child != null) nodes.push(renderInBlock(child, contentScope ?? owner));
        }
      });
      done = !suspended;
    } finally {
      if (!done) {
        for (const node of nodes) removeMountedNode(node);
      }
    }
    if (done) {
      cancelFallbackTimer();
      if (fallbackNode) removeMountedNode(fallbackNode);
      fallbackNode = null;
      dropFallbackScope();
      show(nodes);
    } else {
      if (!fallbackNode && delay === 0) {
        fallbackNode = renderInBlock(props.fallback);
      } else if (!fallbackNode) {
        // Started once per suspension: retries while waiting keep the timer.
        fallbackTimer ??= setTimeout(() => {
          fallbackTimer = undefined;
          if (disposed || fallbackNode) return;
          fallbackNode = renderInBlock(props.fallback);
          block.children = [fallbackNode];
          fireMountedAndQueueUpdated(owner);
        }, delay);
      }
      block.children = fallbackNode ? [fallbackNode] : [];
    }
    fireMountedAndQueueUpdated(owner);
  };

  const dispose = effect(() => {
    void retrySignal.value;
    const pass = initialized ? render : adopt;
    initialized = true;
    untrack(pass);
  });

  attachDispose(() => {
    disposed = true;
    cancelFallbackTimer();
    dispose();
    if (waitingFor) lateStore()?.wait.delete(waitingFor);
    dropFallbackScope();
    if (contentScope) fireUnmountedHooks(contentScope);
  });
  return block;
}
