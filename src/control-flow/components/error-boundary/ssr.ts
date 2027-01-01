import { createPartScope, nextScopePath, type ComponentInstance } from "../../../component/instance.ts";
import type { SinwanElement, SinwanNode } from "../../../types.ts";
import type { ErrorBoundaryProps } from "../../identity.ts";
import { toError } from "./stack.ts";

/** What an `<ErrorBoundary>` rendered on the server: its content, or its fallback because that failed. */
export interface RenderedErrorBoundary<T> {
  readonly output: T;
  readonly failed: boolean;
}

/**
 * SSR/stream helper: render ErrorBoundary children, catching errors into fallback.
 * Content and fallback each render under a scope of their own, so what a failed
 * content has counted for `useId` changes nothing for what stands after it.
 * `reset` is the SSR no-op (or test) reset passed to functional fallbacks.
 */
export async function renderErrorBoundaryNode<T>(
  element: SinwanElement,
  owner: ComponentInstance,
  reset: () => void,
  render: (node: SinwanNode, owner: ComponentInstance) => Promise<T>,
): Promise<RenderedErrorBoundary<T>> {
  const props = element.props as ErrorBoundaryProps;
  const scope = createPartScope(owner, nextScopePath(owner, "E"));
  try {
    return { output: await render(props.children as SinwanNode, scope), failed: false };
  } catch (err) {
    const error = toError(err);
    const fallback = props.fallback;
    const fallbackContent =
      typeof fallback === "function" ? fallback(error, reset) : fallback;
    const below = createPartScope(owner, `${scope.idPath}.F`);
    return { output: await render(fallbackContent as SinwanNode, below), failed: true };
  }
}
