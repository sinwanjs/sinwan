/**
 * Thin wrapper that ties React-style "transition" / "deferred" priorities to
 * Sinwan's existing batch / nextTick scheduler. Sinwan effects are
 * synchronous, so transition work is deferred via `nextTick` rather than a
 * concurrent reconciler.
 *
 * Also tracks running **actions** (transitions, `useActionState` actions,
 * form actions), sync and async, so `useOptimistic` can drop its optimistic
 * updates when they have all finished.
 */

import { batch } from "../../reactivity/batch.ts";
import { nextTick } from "../../reactivity/scheduler.ts";

/** Run `fn` inside a single Sinwan batch (atomic re-renders). */
export function runInBatch<T>(fn: () => T): T {
  let result!: T;
  batch(() => {
    result = fn();
  });
  return result;
}

/** Defer non-urgent work to the next tick. */
export function deferToNextTick(fn: () => void): void {
  nextTick(fn);
}

/** Pending transition stack — used by `useTransition` / `startTransition`. */
let transitionDepth = 0;
export function inTransition(): boolean {
  return transitionDepth > 0;
}
export function withTransition<T>(fn: () => T): T {
  transitionDepth++;
  try {
    return fn();
  } finally {
    transitionDepth--;
  }
}

// ─── Running actions ───────────────────────────────────────

let pendingActions = 0;
const settledListeners = new Set<() => void>();

/** Whether an action (sync part or awaited promise) is running. */
export function isActionPending(): boolean {
  return pendingActions > 0;
}

/**
 * Call `listener` once, the next time no action is running (call it while
 * one runs: `isActionPending()`). Returns a function that cancels it.
 */
export function whenActionsSettle(listener: () => void): () => void {
  settledListeners.add(listener);
  return () => settledListeners.delete(listener);
}

/**
 * Count an action as running from now (a queued `useActionState` dispatch).
 * Returns the function that ends it; calling it again does nothing.
 */
export function beginAction(): () => void {
  pendingActions++;
  let ended = false;
  return () => {
    if (ended) return;
    ended = true;
    pendingActions--;
    if (pendingActions > 0) return;
    const listeners = [...settledListeners];
    settledListeners.clear();
    for (const listener of listeners) listener();
  };
}

function isPromiseLike(value: unknown): value is PromiseLike<unknown> {
  return (
    value !== null &&
    (typeof value === "object" || typeof value === "function") &&
    typeof (value as { then?: unknown }).then === "function"
  );
}

/**
 * Run `fn` as an action: inside a batch and the transition marker, counted
 * as running until it returns or, when it returns a promise, until that
 * promise settles. Returns what `fn` returns; a synchronous throw ends the
 * action and is rethrown.
 */
export function runAction<T>(fn: () => T): T {
  const endAction = beginAction();
  let result: T;
  try {
    result = withTransition(() => runInBatch(fn));
  } catch (error) {
    endAction();
    throw error;
  }
  if (isPromiseLike(result)) {
    Promise.resolve(result).then(endAction, endAction);
  } else {
    endAction();
  }
  return result;
}
