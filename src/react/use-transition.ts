import {
  useSignalSlot,
  useSlot,
  createStateGetter,
} from "./_internal/bridge.ts";
import { runAction, inTransition } from "./_internal/scheduler.ts";
import { clearTransitionTypes } from "./add-transition-type.ts";
import type { StateGetter, TransitionStartFunction } from "./_types/hooks.ts";

/**
 * React-compatible `useTransition` — `[CLIENT]`.
 *
 * Returns `[isPending, startTransition]`. `startTransition(callback)` runs
 * the callback as an action (inside a batch, marked as a transition) and
 * keeps `isPending` on until it returns or, when it returns a promise,
 * until that promise settles.
 *
 * `isPending` is a state getter: pass it whole to JSX (`disabled={isPending}`)
 * or call it (`isPending() ? "Saving…" : "Save"`).
 *
 * SSR: safe (`isPending()` is `false`).
 *
 * @example
 * ```tsx
 * import { useTransition } from "sinwan/react";
 *
 * const Tabs = () => {
 *   const [isPending, startTransition] = useTransition();
 *   const switchTab = (id: string) =>
 *     startTransition(async () => { await load(id); });
 *   return <button disabled={isPending} onClick={() => switchTab("a")}>{isPending() ? "…" : "Switch"}</button>;
 * };
 * ```
 */
export function useTransition(): [StateGetter<boolean>, TransitionStartFunction] {
  const isPending = useSignalSlot<boolean>(() => false);

  const startTransition = useSlot<TransitionStartFunction>(() => (callback) => {
    if (!inTransition()) {
      clearTransitionTypes();
    }
    isPending.value = true;
    let result: unknown;
    try {
      result = runAction(() => callback());
    } catch (e) {
      isPending.value = false;
      throw e;
    }
    if (result && typeof (result as PromiseLike<unknown>).then === "function") {
      Promise.resolve(result).then(
        () => (isPending.value = false),
        () => (isPending.value = false),
      );
      return;
    }
    isPending.value = false;
  });

  return [createStateGetter(isPending), startTransition];
}
