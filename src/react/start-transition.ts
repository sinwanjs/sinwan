import { runAction, inTransition } from "./_internal/scheduler.ts";
import { clearTransitionTypes } from "./add-transition-type.ts";

/**
 * React-compatible top-level `startTransition` — `[CLIENT]`.
 *
 * Imperatively run a transition outside of any component. Mirrors React's
 * standalone export. Sinwan runs the callback as an action: inside a batch,
 * tagged as a transition (so `addTransitionType` works), and counted as
 * running until a returned promise settles (`useOptimistic` waits for it).
 *
 * SSR: safe.
 * Reactivity: bridge.
 *
 * @example
 * ```ts
 * import { startTransition } from "sinwan/react";
 *
 * startTransition(() => navigate("/about"));
 * ```
 */
export function startTransition(callback: () => void | Promise<void>): void {
  if (!inTransition()) {
    clearTransitionTypes();
  }
  runAction(() => callback());
}
