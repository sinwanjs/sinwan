import type { SinwanElement, SinwanNode } from "../../../types.ts";
import type { MountedNode } from "../../../renderer/types.ts";
import { effect, untrack } from "../../../reactivity/effect.ts";
import { signal, type CleanupFn } from "../../../reactivity/index.ts";
import {
  fireHydratedHooks,
  getCurrentInstance,
  reportCaughtError,
  withInstance,
  withScopePath,
} from "../../../component/instance.ts";
import { isThenable } from "../../../component/suspend.ts";
import { domOps } from "../../../renderer/dom-ops.ts";
import { getParentNamespace } from "../../../renderer/render-element.ts";
import {
  popSuspenseBoundary,
  pushSuspenseBoundary,
  type AsyncComponentResults,
  type SuspenseBoundary,
} from "../../../renderer/suspense-boundary.ts";
import { unmountNode } from "../../../renderer/unmount.ts";
import {
  ERROR_BOUNDARY_MARKER_CLOSE,
  ERROR_BOUNDARY_MARKER_FAILED,
  ERROR_BOUNDARY_MARKER_OPEN,
} from "../../../hydration/markers.ts";
import {
  closeMarkerOf,
  createHydrationReactiveBlock,
  hydrateContent,
  inHydrationMode,
  isCommentNode,
  untouched,
  type HydrationCursor,
} from "../../../hydration/walk.ts";
import { clearChildren } from "../../shared/clearChildren.ts";
import { fireMountedAndQueueUpdated } from "../../shared/fireMountedAndQueueUpdated.ts";
import { hostOf } from "../../shared/hostOf.ts";
import { renderBlockContent } from "../../shared/renderBlockContent.ts";
import {
  createErrorBoundaryScope,
  destroyErrorBoundaryScope,
  discardFailedContent,
  popErrorBoundary,
  pushErrorBoundary,
  suspendsAround,
  toError,
} from "./stack.ts";

type ErrorFallback = {
  (error: Error, reset: CleanupFn): SinwanNode;
};

/** What the server rendered for this boundary, between its comments. */
interface BoundaryPlace {
  readonly open: Comment;
  readonly close: Comment;
  /** The content failed on the server, so its fallback stands there. */
  readonly failed: boolean;
}

const MARKERS = {
  isOpen: (data: string) =>
    data === ERROR_BOUNDARY_MARKER_OPEN || data === ERROR_BOUNDARY_MARKER_FAILED,
  close: ERROR_BOUNDARY_MARKER_CLOSE,
};

/** The place of the boundary at the cursor; `undefined` in HTML without its comments. */
function boundaryPlaceAt({ current: open, parent }: HydrationCursor): BoundaryPlace | undefined {
  if (!isCommentNode(open) || !MARKERS.isOpen(open.data)) return undefined;
  return {
    open,
    close: closeMarkerOf(open, parent, MARKERS),
    failed: open.data === ERROR_BOUNDARY_MARKER_FAILED,
  };
}

function nodesBetween(open: Node, close: Node): Node[] {
  const nodes: Node[] = [];
  for (let node = open.nextSibling; node && node !== close; node = node.nextSibling) nodes.push(node);
  return nodes;
}

/**
 * Hydrate an `<ErrorBoundary>` from existing SSR DOM.
 *
 * Content the server rendered is hydrated in place. Where the server rendered
 * the fallback, the content is drawn beside it: when it works here it takes
 * the fallback's place, when it fails here too the fallback is hydrated. While
 * content waits for a promise, what the server rendered stays.
 */
export function hydrateErrorBoundary(
  element: SinwanElement,
  cursor: HydrationCursor,
): MountedNode {
  const props = element.props as {
    fallback?: SinwanNode | ErrorFallback;
    children?: SinwanNode;
  };
  const resetSignal = signal(0);
  // An error raised after hydration (async, a later re-render).
  const failure = signal<Error | null>(null);
  const owner = getCurrentInstance();
  const { parent, adapter } = cursor;

  const place = boundaryPlaceAt(cursor);
  const startAnchor = place?.open ?? document.createComment("sinwan-b");
  const endAnchor = place?.close ?? document.createComment("/sinwan-b");
  if (place) cursor.current = endAnchor.nextSibling;
  else parent.insertBefore(startAnchor, cursor.current);

  const { block, attachDispose } = createHydrationReactiveBlock(
    startAnchor,
    endAnchor,
    [],
  );

  let initialized = false;
  /** The server's nodes, while they stay because the content waits for a promise. */
  let waiting: Node[] | null = null;
  const asyncComponentResults: AsyncComponentResults = new Map();

  // Content renders under this scope, so later errors inside it reach the
  // boundary (client.ts explains the scope).
  const scope = createErrorBoundaryScope(owner, (error) => {
    if (!failure.peek()) failure.value = error;
  });
  const fallbackPath = scope.idPath && `${scope.idPath}.F`;

  function resetBoundary(): void {
    failure.value = null;
    resetSignal.value = resetSignal.value + 1;
  }

  function retry(): void {
    if (waiting) resetSignal.value = resetSignal.value + 1;
  }

  function fallbackFor(error: Error): SinwanNode {
    const fallback = props.fallback;
    return typeof fallback === "function"
      ? (fallback as ErrorFallback)(error, resetBoundary)
      : fallback;
  }

  /** Renders at the end of the block. */
  const draw = (content: SinwanNode, below = owner): MountedNode[] =>
    renderBlockContent(content, parent, endAnchor, getParentNamespace(hostOf(parent, endAnchor)), below);

  const drawContent = (child: SinwanNode) => draw(child, scope);

  const drawFallback = (error: Error) => {
    block.children = withScopePath(owner, fallbackPath, () => draw(fallbackFor(error)));
  };

  const hydrateFallback = (error: Error, at: HydrationCursor) => {
    block.children = [withScopePath(owner, fallbackPath, () => hydrateContent(fallbackFor(error), at))];
  };

  /**
   * Renders the content, one child after the other. Gives its nodes, the error
   * that stopped it, or `null` when it waits for a promise: it is tried again
   * once that settles. Without `waits` a `<Suspense>` around the boundary
   * waits instead.
   */
  const attempt = (
    render: (child: SinwanNode) => MountedNode[],
    waits: boolean,
  ): MountedNode[] | Error | null => {
    const nodes: MountedNode[] = [];
    const boundary: SuspenseBoundary = { promises: new Set(), onResolved: retry, asyncComponentResults };
    pushErrorBoundary(block, scope);
    if (waits) pushSuspenseBoundary(boundary);
    try {
      const children = Array.isArray(props.children) ? props.children : [props.children];
      for (const child of children) nodes.push(...render(child));
      return nodes;
    } catch (err) {
      for (const node of nodes) unmountNode(node);
      if (waits && isThenable(err)) {
        for (const promise of boundary.promises.add(err)) promise.then(retry, retry);
        return null;
      }
      if (suspendsAround(err, scope)) throw err;
      const error = toError(err);
      reportCaughtError(scope, error);
      return error;
    } finally {
      if (waits) popSuspenseBoundary();
      popErrorBoundary();
    }
  };

  const wait = (server: Node[]) => {
    waiting = server;
    block.children = server.map(untouched);
  };

  /** The start of the block, where the server's nodes are. */
  const inBlock = (): HydrationCursor => ({
    parent: hostOf(parent, endAnchor),
    current: startAnchor.nextSibling,
    adapter,
  });

  /** Draws the content behind the server's nodes, and decides which of the two stay. */
  const drawBeside = (server: Node[]) => {
    const content = inHydrationMode(() => attempt(drawContent, true), false);
    waiting = null;
    if (!Array.isArray(content)) discardFailedContent(block, scope, server.at(-1));
    if (!content) {
      wait(server);
    } else if (place?.failed && content instanceof Error) {
      const before = owner?.children.length;
      inHydrationMode(() => hydrateFallback(content, inBlock()));
      if (!initialized) return;
      fireMountedAndQueueUpdated(owner);
      for (const child of owner?.children.slice(before) ?? []) fireHydratedHooks(child);
    } else {
      for (const node of server) domOps.remove(node);
      if (content instanceof Error) inHydrationMode(() => drawFallback(content), false);
      else block.children = content;
    }
  };

  /** First pass: takes over what the server wrote. */
  const adopt = () => {
    if (place?.failed) {
      drawBeside(nodesBetween(startAnchor, endAnchor));
      return;
    }
    const at = place ? inBlock() : cursor;
    const start = at.current;
    const content = attempt(
      (child) => [withInstance(scope, () => hydrateContent(child, at))],
      place !== undefined,
    );
    if (!content) {
      discardFailedContent(block, scope, endAnchor.previousSibling ?? undefined);
      wait(nodesBetween(startAnchor, endAnchor));
    } else if (!(content instanceof Error)) {
      block.children = content;
    } else if (place) {
      discardFailedContent(block, scope);
      inHydrationMode(() => drawFallback(content), false);
    } else {
      discardFailedContent(block, scope);
      cursor.current = start;
      hydrateFallback(content, cursor);
    }
    if (!place) parent.insertBefore(endAnchor, cursor.current);
  };

  /** Any later pass. */
  const render = (failed: Error | null) => {
    if (waiting && !failed) {
      drawBeside(waiting);
      return;
    }
    waiting = null;
    clearChildren(block);
    const content = failed ?? attempt(drawContent, false);
    if (content instanceof Error) {
      if (!failed) discardFailedContent(block, scope);
      drawFallback(content);
    } else {
      block.children = content ?? [];
    }
  };

  const dispose = effect(() => {
    void resetSignal.value;
    const failed = failure.value;
    untrack(() => {
      if (!initialized) {
        adopt();
        initialized = true;
        return;
      }
      render(failed);
      fireMountedAndQueueUpdated(owner);
    });
  });

  attachDispose(() => {
    dispose();
    destroyErrorBoundaryScope(scope);
  });
  return block;
}
