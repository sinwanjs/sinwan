import { resolveDeps, useSlot } from "./_internal/bridge.ts";
import { onMounted, onUnmounted } from "../component/lifecycle.ts";
import { isServer } from "./_internal/is-server.ts";
import { effect as sinwanEffect, untrack } from "../reactivity/effect.ts";
import { depsAreEqual } from "./use-memo.ts";
import type { EffectCallback, GetterDependencyList } from "./_types/hooks.ts";

interface LayoutEffectSlot {
  deps: any[] | undefined;
  cleanup: (() => void) | void;
  dispose: (() => void) | undefined;
  registered?: boolean;
}

/**
 * React-compatible `useLayoutEffect` — `[CLIENT]`.
 *
 * Runs synchronously right after the component's DOM is inserted (refs are
 * set, the browser has not painted yet), then synchronously whenever a state
 * getter in `deps` changes (or, without `deps`, a signal it read), the
 * previous cleanup first. On the server it is a no-op (React-compatible).
 *
 * SSR: guarded.
 * Reactivity: deps are watched inside a Sinwan `effect()` created at mount,
 * so a re-run sees the DOM updated by the same change.
 *
 * @example
 * ```tsx
 * import { useLayoutEffect, useRef } from "sinwan/react";
 *
 * const Measure = () => {
 *   const ref = useRef<HTMLDivElement>(null);
 *   useLayoutEffect(() => {
 *     console.log(ref.current!.getBoundingClientRect());
 *   }, []);
 *   return <div ref={ref} />;
 * };
 * ```
 */
export function useLayoutEffect(
  effect: EffectCallback,
  deps?: GetterDependencyList,
): void {
  const slot = useSlot<LayoutEffectSlot>(() => ({
    deps: undefined,
    cleanup: undefined,
    dispose: undefined,
  }));

  if (isServer()) {
    if (typeof __DEV__ !== "undefined" && __DEV__) {
      console.warn(
        "Warning: useLayoutEffect does nothing on the server, because its effect cannot " +
          "be encoded into the server renderer's output format. This will lead to a mismatch " +
          "between the initial, non-hydrated UI and the intended UI. To avoid this, useLayoutEffect " +
          "should only be used in components that render exclusively on the client.",
      );
    }
    return;
  }
  if (slot.registered) return;
  slot.registered = true;

  let unmounted = false;
  const runCleanup = () => {
    if (typeof slot.cleanup === "function") {
      slot.cleanup();
      slot.cleanup = undefined;
    }
  };

  if (deps === undefined) {
    // ── No dependency array ──────────────────────────────────────────────
    // Created at mount, so its first run sees the DOM; it re-runs whenever a
    // signal read inside changes.
    onMounted(() => {
      if (unmounted || slot.dispose) return;
      slot.dispose = sinwanEffect(() => {
        if (unmounted) return;
        runCleanup();
        slot.cleanup = effect() as (() => void) | void;
      });
    });
  } else {
    // ── Dependency array (empty [] or [a, b, ...]) ───────────────────────
    // Watched from mount: the watcher subscribes after the component's DOM
    // bindings, so when a dependency changes it re-runs after the DOM has
    // been updated in the same flush. The callback itself is untracked:
    // only the listed dependencies re-run it.
    onMounted(() => {
      if (unmounted || slot.dispose) return;
      slot.dispose = sinwanEffect(() => {
        const currentDeps = resolveDeps(deps);
        if (
          slot.deps === undefined ||
          currentDeps === undefined ||
          !depsAreEqual(slot.deps, currentDeps)
        ) {
          slot.deps = currentDeps;
          runCleanup();
          slot.cleanup = untrack(effect) as (() => void) | void;
        }
      });
    });
  }

  onUnmounted(() => {
    unmounted = true;
    slot.dispose?.();
    runCleanup();
  });
}
