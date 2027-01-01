import type { SinwanElement, SinwanNode } from "../../../types.ts";
import { reportCaughtError, type ComponentInstance } from "../../../component/instance.ts";
import type { MountedReactiveBlock } from "../../../renderer/types.ts";
import { effect } from "../../../reactivity/effect.ts";
import { signal, type CleanupFn } from "../../../reactivity/index.ts";
import { ERROR_BOUNDARY_TYPE } from "../../const.ts";
import { ErrorBoundary as ErrorBoundaryFactory } from "../../identity.ts";
import { clearChildren } from "../../shared/clearChildren.ts";
import { fireMountedAndQueueUpdated } from "../../shared/fireMountedAndQueueUpdated.ts";
import { renderBlockContent } from "../../shared/renderBlockContent.ts";
import { registerControlFlowBlock } from "../../registry.ts";
import {
  createErrorBoundaryScope,
  destroyErrorBoundaryScope,
  discardFailedContent,
  popErrorBoundary,
  pushErrorBoundary,
  suspendsAround,
  toError,
} from "./stack.ts";

export { errorBoundaryStack, hasActiveErrorBoundary } from "./stack.ts";
export {
  isErrorBoundaryElement,
  type ErrorBoundaryProps,
} from "../../identity.ts";

/** Same function as the identity factory; importing it keeps this registration. */
export const ErrorBoundary: typeof ErrorBoundaryFactory = ErrorBoundaryFactory;

function hostOf(parent: Node, anchor: Node | null): Node {
  return anchor?.parentNode ?? parent;
}

/**
 * Client render path for `<ErrorBoundary>`.
 *
 * The content renders under a scope instance (`createErrorBoundaryScope`), so
 * the boundary catches errors raised while it renders (rethrown to the
 * `catch` below) and errors raised later anywhere inside it: an async
 * component that rejects, or content a `Show` renders afterwards. Those call
 * `fail`, which switches the boundary to its fallback.
 */
export function renderErrorBoundaryBlock(
  element: SinwanElement,
  block: MountedReactiveBlock,
  parent: Node,
  namespace: string | null,
  owner: ComponentInstance | null,
): () => void {
  type ErrorFallback = {
    (error: Error, reset: CleanupFn): SinwanNode;
  };
  const props = element.props as {
    fallback?: SinwanNode | ErrorFallback;
    children?: SinwanNode;
  };

  const resetSignal = signal(0);
  // An error raised after the content rendered (async, a later re-render).
  const failure = signal<Error | null>(null);
  let initialized = false;

  const scope = createErrorBoundaryScope(owner, (error) => {
    // The first error wins until `reset`.
    if (!failure.peek()) failure.value = error;
  });

  function resetBoundary(): void {
    failure.value = null;
    resetSignal.value = resetSignal.value + 1;
  }

  // The fallback renders under the owner, outside the scope: an error in the
  // fallback goes to the next catcher up, never back to this boundary.
  function renderFallback(error: Error) {
    const fallback = props.fallback;
    const fallbackContent: SinwanNode =
      typeof fallback === "function"
        ? (fallback as ErrorFallback)(error, resetBoundary)
        : fallback;
    return renderBlockContent(
      fallbackContent,
      hostOf(parent, block.endAnchor),
      block.endAnchor,
      namespace,
      owner,
    );
  }

  const disposeEffect = effect(() => {
    void resetSignal.value; // track for re-renders
    const failed = failure.value;

    clearChildren(block);

    if (failed) {
      block.children = renderFallback(failed);
    } else {
      let caught: Error | null = null;
      pushErrorBoundary(block, scope);
      try {
        block.children = renderBlockContent(
          props.children,
          hostOf(parent, block.endAnchor),
          block.endAnchor,
          namespace,
          scope,
        );
      } catch (err) {
        if (suspendsAround(err, scope)) {
          discardFailedContent(block, scope);
          throw err;
        }
        caught = toError(err);
        reportCaughtError(scope, caught);
      } finally {
        popErrorBoundary();
      }
      if (caught) {
        discardFailedContent(block, scope);
        block.children = renderFallback(caught);
      }
    }

    if (initialized) {
      fireMountedAndQueueUpdated(owner);
    }
    initialized = true;
  });

  return () => {
    disposeEffect();
    destroyErrorBoundaryScope(scope);
  };
}

registerControlFlowBlock(
  ERROR_BOUNDARY_TYPE,
  renderErrorBoundaryBlock,
  ErrorBoundary,
);
