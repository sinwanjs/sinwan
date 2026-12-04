import type { SinwanElement, SinwanNode } from "../../../types.ts";
import type { MountedNode } from "../../../renderer/types.ts";
import { effect } from "../../../reactivity/effect.ts";
import { signal, type CleanupFn } from "../../../reactivity/index.ts";
import {
  fireUnmountedHooks,
  getCurrentInstance,
  reportCaughtError,
  withInstance,
} from "../../../component/instance.ts";
import {
  createHydrationReactiveBlock,
  hydrateContent,
  type HydrationCursor,
} from "../../../hydration/walk.ts";
import { clearChildren } from "../../shared/clearChildren.ts";
import { fireMountedAndQueueUpdated } from "../../shared/fireMountedAndQueueUpdated.ts";
import { renderBlockContent } from "../../shared/renderBlockContent.ts";
import { withOptionalInstance } from "../../shared/withOptionalInstance.ts";
import {
  createErrorBoundaryScope,
  destroyErrorBoundaryScope,
  discardFailedContent,
  popErrorBoundary,
  pushErrorBoundary,
} from "./stack.ts";

type ErrorFallback = {
  (error: Error, reset: CleanupFn): SinwanNode;
};

/**
 * Hydrate an `<ErrorBoundary>` from existing SSR DOM.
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

  const startAnchor = document.createComment("sinwan-b");
  const endAnchor = document.createComment("/sinwan-b");
  const parent = cursor.parent;
  const currentDOMNode = cursor.current;

  parent.insertBefore(startAnchor, currentDOMNode);

  const { block, attachDispose } = createHydrationReactiveBlock(
    startAnchor,
    endAnchor,
    [],
  );

  let initialized = false;

  // Content renders under this scope, so later errors inside it reach the
  // boundary (client.ts explains the scope).
  const scope = createErrorBoundaryScope(owner, (error) => {
    if (!failure.peek()) failure.value = error;
  });

  function resetBoundary(): void {
    failure.value = null;
    resetSignal.value = resetSignal.value + 1;
  }

  function fallbackFor(error: Error): SinwanNode {
    const fallback = props.fallback;
    return typeof fallback === "function"
      ? (fallback as ErrorFallback)(error, resetBoundary)
      : fallback;
  }

  const dispose = effect(() => {
    void resetSignal.value;
    const failed = failure.value;

    if (initialized) {
      clearChildren(block);
      if (failed) {
        block.children = renderBlockContent(fallbackFor(failed), parent, endAnchor, null, owner);
      } else {
        let caught: Error | null = null;
        pushErrorBoundary(block, scope);
        try {
          block.children = renderBlockContent(
            props.children,
            parent,
            endAnchor,
            null,
            scope,
          );
        } catch (err) {
          caught = err instanceof Error ? err : new Error(String(err));
          reportCaughtError(scope, caught);
        } finally {
          popErrorBoundary();
        }
        if (caught) {
          discardFailedContent(block, scope);
          block.children = renderBlockContent(fallbackFor(caught), parent, endAnchor, null, owner);
        }
      }
      fireMountedAndQueueUpdated(owner);
      return;
    }

    pushErrorBoundary(block, scope);
    // Where the boundary's server HTML starts: if the children throw, the
    // server threw too and rendered the fallback here, so the fallback is
    // hydrated onto that HTML instead of being rendered a second time.
    const contentStart = cursor.current;
    let caught: Error | null = null;
    try {
      const child = withInstance(scope, () => hydrateContent(props.children, cursor));
      block.children = [child];
      parent.insertBefore(endAnchor, cursor.current);
    } catch (err) {
      caught = err instanceof Error ? err : new Error(String(err));
          reportCaughtError(scope, caught);
    } finally {
      popErrorBoundary();
    }
    if (caught) {
      clearChildren(block);
      // Components the failed hydration attempt created; the server DOM is
      // kept and re-used for the fallback below.
      for (const child of [...scope.children]) fireUnmountedHooks(child);
      cursor.current = contentStart;
      const fallbackContent = fallbackFor(caught);
      block.children = [
        withOptionalInstance(owner, () => hydrateContent(fallbackContent, cursor)),
      ];
      parent.insertBefore(endAnchor, cursor.current);
    }
    initialized = true;
  });

  attachDispose(() => {
    dispose();
    destroyErrorBoundaryScope(scope);
  });
  return block;
}
