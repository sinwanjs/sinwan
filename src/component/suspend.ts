/**
 * Components that "suspend": a setup that throws a promise (`lazy` before
 * its module loaded, `use(promise)` before it settled).
 *
 * Inside a `<Suspense>` boundary the boundary handles it (fallback, retry).
 * Without one, the renderers treat the component like an async component:
 * once the promise settles, the setup runs again on the same instance (same
 * place in the tree, same `useId` position), and its result is rendered.
 * The server waits the same way and marks the HTML of a suspended component
 * (`<!--sinwan-s:<tree position>-->…<!--/sinwan-s-->`) so hydration can keep
 * those nodes while the browser waits for the same promise.
 */

import {
  fireUnmountedHooks,
  restoreEffectScope,
  runComponentSetup,
  setCurrentInstance,
  type ComponentInstance,
} from "./instance.ts";

/** Whether `value` is a thenable (a promise or promise-like). */
export function isThenable(value: unknown): value is PromiseLike<unknown> {
  return (
    value !== null &&
    (typeof value === "object" || typeof value === "function") &&
    typeof (value as { then?: unknown }).then === "function"
  );
}

/** A promise that fulfils when `thenable` settles, fulfilled or rejected. */
export function whenSettled(thenable: PromiseLike<unknown>): Promise<void> {
  return Promise.resolve(thenable).then(
    () => undefined,
    () => undefined,
  );
}

/**
 * Forget what a failed setup left on `instance`, without firing it: child
 * instances, effects, lifecycle and error hooks, provided values, and the
 * per-setup state that hooks keep under symbol keys (hook slots, signal
 * slots, the `useId` counter). The instance keeps its place in the tree.
 */
export function resetSuspendedInstance(instance: ComponentInstance): void {
  for (const child of instance.children.splice(0)) fireUnmountedHooks(child);
  for (const dispose of instance.effects.splice(0)) dispose();
  instance._mountedHooks.length = 0;
  instance._unmountedHooks.length = 0;
  instance._updatedHooks.length = 0;
  instance._disposeHooks.length = 0;
  instance._hydratedHooks.length = 0;
  instance._errorHooks.length = 0;
  for (const key of Reflect.ownKeys(instance.provides)) {
    Reflect.deleteProperty(instance.provides, key);
  }
  for (const key of Object.getOwnPropertySymbols(instance)) {
    Reflect.deleteProperty(instance, key);
  }
  if (instance._idChildren) instance._idChildren.next = 0;
}

/**
 * The setup result of a component that suspended outside any `<Suspense>`:
 * a promise of its setup run again on the same instance once `thenable`
 * settles (and again while it keeps suspending). A setup error rejects it,
 * which the renderers report like an async component's rejection.
 * `around` wraps each new setup run (hydration runs it in hydration mode, so
 * compiled templates describe the server nodes instead of building new ones).
 */
export function retrySuspendedSetup(
  instance: ComponentInstance,
  component: (props: Record<string, unknown>) => unknown,
  props: Record<string, unknown>,
  thenable: PromiseLike<unknown>,
  around: <T>(run: () => T) => T = (run) => run(),
): Promise<unknown> {
  return whenSettled(thenable).then(() => {
    if (instance.isUnmounted) return null;
    resetSuspendedInstance(instance);
    const prevInstance = setCurrentInstance(instance);
    try {
      const { result, prevScope } = around(() => runComponentSetup(instance, () => component(props)));
      restoreEffectScope(prevScope);
      return result;
    } catch (err) {
      if (isThenable(err)) return retrySuspendedSetup(instance, component, props, err, around);
      throw err;
    } finally {
      setCurrentInstance(prevInstance);
    }
  });
}
