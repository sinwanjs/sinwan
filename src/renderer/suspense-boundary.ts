/// <reference lib="dom" />

/**
 * SinwanJS Client Renderer — Suspense boundary stack
 *
 * Tracks the active Suspense boundary during rendering so that
 * `renderComponentToDOM` can propagate thrown promises to the nearest
 * boundary instead of treating them as fatal errors.
 */

/** How an async component's promise settled. */
export type AsyncComponentResult =
  | { status: "fulfilled"; value: unknown }
  | { status: "rejected"; reason: unknown; reported?: boolean };

/**
 * Settled async component results of one Suspense boundary, kept across its
 * render attempts. Keyed by component, then by the component's occurrence
 * order in an attempt: two `<UserCard>`s are two entries, and a retry renders
 * them in the same order, so each instance finds its own result.
 */
export type AsyncComponentResults = Map<Function, Map<number, AsyncComponentResult>>;

export interface SuspenseBoundary {
  /** Promises that have been thrown inside this boundary. */
  promises: Set<PromiseLike<unknown>>;
  /** Callback fired when a promise settles (the boundary re-renders). */
  onResolved: () => void;
  /** Settled async component results, shared by every attempt of the boundary. */
  asyncComponentResults?: AsyncComponentResults;
  /** Occurrences of each component rendered so far in this attempt. */
  asyncComponentCursor?: Map<Function, number>;
}

/**
 * The occurrence index of `component` in the boundary's current attempt
 * (0 for the first `<UserCard>`, 1 for the second, …).
 */
export function nextAsyncComponentSlot(
  boundary: SuspenseBoundary,
  component: Function,
): number {
  boundary.asyncComponentCursor ??= new Map();
  const slot = boundary.asyncComponentCursor.get(component) ?? 0;
  boundary.asyncComponentCursor.set(component, slot + 1);
  return slot;
}

/** The settled result cached for that occurrence, if any. */
export function getAsyncComponentResult(
  boundary: SuspenseBoundary,
  component: Function,
  slot: number,
): AsyncComponentResult | undefined {
  return boundary.asyncComponentResults?.get(component)?.get(slot);
}

/**
 * Cache how `promise` settles for that occurrence. Rejections are cached too:
 * the retry then rethrows the error instead of running the setup again.
 */
export function cacheAsyncComponentResult(
  boundary: SuspenseBoundary,
  component: Function,
  slot: number,
  promise: Promise<unknown>,
): void {
  const results = boundary.asyncComponentResults;
  if (!results) return;
  let bySlot = results.get(component);
  if (!bySlot) {
    bySlot = new Map();
    results.set(component, bySlot);
  }
  const store = bySlot;
  promise.then(
    (value) => {
      store.set(slot, { status: "fulfilled", value });
    },
    (reason: unknown) => {
      store.set(slot, { status: "rejected", reason });
    },
  );
}

const stack: SuspenseBoundary[] = [];

/** Push a boundary onto the active stack before rendering its children. */
export function pushSuspenseBoundary(boundary: SuspenseBoundary): void {
  stack.push(boundary);
}

/** Pop the most-recently pushed boundary. */
export function popSuspenseBoundary(): void {
  stack.pop();
}

/** Return the currently active (innermost) Suspense boundary, or null. */
export function getActiveSuspenseBoundary(): SuspenseBoundary | null {
  return stack.length > 0 ? stack[stack.length - 1] : null;
}
