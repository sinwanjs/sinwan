import {
  createComponentInstance,
  fireUnmountedHooks,
  nextScopePath,
  reportCaughtError,
  type ComponentInstance,
} from "../../../component/instance.ts";
import { isThenable } from "../../../component/suspend.ts";
import { getActiveSuspenseBoundary } from "../../../renderer/suspense-boundary.ts";
import type { MountedReactiveBlock } from "../../../renderer/types.ts";
import type { SinwanComponent } from "../../../types.ts";

/** Active ErrorBoundary blocks (rendering their content right now). */
export const errorBoundaryStack: MountedReactiveBlock[] = [];

/** The scope instance of each active boundary (parallel to the stack). */
const activeScopes: ComponentInstance[] = [];

export function hasActiveErrorBoundary(): boolean {
  return errorBoundaryStack.length > 0;
}

/** What a fallback gets for a thrown value: anything can be thrown. */
export function toError(err: unknown): Error {
  return err instanceof Error ? err : new Error(String(err));
}

/** The component behind every boundary scope: renders nothing, named for warnings. */
const ErrorBoundaryScope: SinwanComponent = () => null;
Reflect.set(ErrorBoundaryScope, "_displayName", "ErrorBoundary");

/**
 * Create the scope instance an `<ErrorBoundary>` renders its content under.
 * It sits between the owner component and the content in the instance tree,
 * so any error raised inside the content, now or later (an async component
 * that rejects, content a `Show` renders afterwards), finds the boundary by
 * walking up, like an `onError` handler (`handleComponentError`).
 */
export function createErrorBoundaryScope(
  owner: ComponentInstance | null,
  fail: (error: Error) => void,
): ComponentInstance {
  const scope = createComponentInstance(ErrorBoundaryScope, {}, owner, nextScopePath(owner, "E"));
  scope._errorBoundary = {
    rendering: false,
    fail: (error) => {
      reportCaughtError(scope, error);
      fail(toError(error));
    },
  };
  if (owner) owner.children.push(scope);
  return scope;
}

/** Tear the scope down with the boundary (unmount hooks, leave the owner's children). */
export function destroyErrorBoundaryScope(scope: ComponentInstance): void {
  fireUnmountedHooks(scope);
}

/**
 * After a render of the content threw: remove what it had already put between
 * the block's anchors (siblings rendered before the failing component, a
 * parent element) and unmount the components it created under the scope, so
 * only the fallback remains. Nodes up to `after` were there before and stay.
 */
export function discardFailedContent(
  block: MountedReactiveBlock,
  scope: ComponentInstance,
  after: Node = block.startAnchor,
): void {
  const parent = block.endAnchor.parentNode;
  if (parent) {
    let node = after.nextSibling;
    while (node && node !== block.endAnchor) {
      const next = node.nextSibling;
      parent.removeChild(node);
      node = next;
    }
  }
  for (const child of [...scope.children]) {
    fireUnmountedHooks(child);
  }
}

/**
 * Whether what the content threw is for the `<Suspense>` around the boundary:
 * a promise it waits for, not an error. That renders everything again, so the
 * scope of this try goes.
 */
export function suspendsAround(err: unknown, scope: ComponentInstance): boolean {
  if (!isThenable(err) || !getActiveSuspenseBoundary()) return false;
  destroyErrorBoundaryScope(scope);
  return true;
}

/** Make a boundary active while its content renders: errors are rethrown to it. */
export function pushErrorBoundary(
  block: MountedReactiveBlock,
  scope: ComponentInstance,
): void {
  errorBoundaryStack.push(block);
  activeScopes.push(scope);
  if (scope._errorBoundary) scope._errorBoundary.rendering = true;
}

export function popErrorBoundary(): void {
  errorBoundaryStack.pop();
  const scope = activeScopes.pop();
  if (scope?._errorBoundary) scope._errorBoundary.rendering = false;
}

/**
 * Whether an error thrown by `instance` while rendering should be rethrown
 * to an ErrorBoundary that is rendering right now. Walking up, the nearest
 * catcher wins: an `onError` handler first means no (it handles the error);
 * a boundary scope means yes while that boundary renders, and no otherwise
 * (`handleComponentError` then hands the error to the boundary's `fail`).
 */
export function errorBoundaryCatches(instance: ComponentInstance): boolean {
  let current: ComponentInstance | null = instance;
  while (current) {
    if (current._errorHooks.length > 0) return false;
    if (current._errorBoundary) return current._errorBoundary.rendering;
    current = current.parent;
  }
  return false;
}
