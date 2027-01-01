/**
 * SinwanJS Component Runtime — Instance Management
 *
 * Each component rendered on the client gets a ComponentInstance
 * that tracks its lifecycle hooks, effects, parent/child tree,
 * and provide/inject context.
 *
 * A global `currentInstance` stack lets lifecycle hooks (onMounted, etc.)
 * register themselves during setup or synchronous lifecycle callbacks —
 * same pattern as Vue's getCurrentInstance.
 */

import type { SinwanComponent } from "../types.ts";
import type { MountedNode } from "../renderer/types.ts";
import type { CleanupFn } from "../reactivity/index.ts";
import { nextTick } from "../reactivity/scheduler.ts";
import {
  setActiveEffectScope,
  untrack,
  type EffectScope,
} from "../reactivity/effect.ts";

// ─── ComponentInstance ─────────────────────────────────────

let uidCounter = 0;

/**
 * The catcher of an `<ErrorBoundary>`, set on the scope instance its content
 * is rendered under (src/control-flow/components/error-boundary/stack.ts).
 */
export interface ErrorBoundaryCatcher {
  /** True while the boundary renders its content: errors are rethrown to it. */
  rendering: boolean;
  /** Show the fallback for an error raised later (async, a later re-render). */
  fail(error: Error): void;
}

export interface ComponentInstance {
  /** Unique identifier for this instance. */
  uid: number;

  /** The component definition (setup function). */
  component: SinwanComponent<any>;

  /** Props passed to this component. */
  props: Record<string, any>;

  /** The rendered DOM subtree (set after render). */
  element: MountedNode | null;

  /** Parent instance in the component tree. */
  parent: ComponentInstance | null;

  /** Child component instances. */
  children: ComponentInstance[];

  /** All effect dispose functions owned by this component. */
  effects: CleanupFn[];

  // ─── Lifecycle hook queues ────────────────────────────

  /** Callbacks to fire after the component is mounted to DOM. */
  _mountedHooks: (() => void)[];

  /** Callbacks to fire when the component is unmounted. */
  _unmountedHooks: (() => void)[];

  /** Callbacks to fire after any reactive update in this component. */
  _updatedHooks: (() => void)[];

  /** Callbacks to fire when the component's effects are disposed. */
  _disposeHooks: (() => void)[];

  /** Callbacks to fire after the component is hydrated. */
  _hydratedHooks: (() => void)[];

  /** Error handler callbacks. */
  _errorHooks: ((err: Error) => void)[];

  /** Set on an `<ErrorBoundary>` scope instance: the boundary that catches below it. */
  _errorBoundary?: ErrorBoundaryCatcher;

  /** Set on a root by `createRoot`/`hydrateRoot` (`sinwan/react`): its error callbacks. */
  _rootErrors?: RootErrorHandlers;

  // ─── Provide/Inject context ───────────────────────────

  /** Values provided by this instance (for inject in children). */
  provides: Record<string | symbol, unknown>;

  // ─── React-compatible identifier prefix ─────────────────

  /** Prefix for useId-generated identifiers (inherited from parent). */
  identifierPrefix: string;

  /**
   * Position in a server-rendered or hydrated tree (`"0"`, `"0.2"`, …), so
   * `useId` gives the same ids on the server and in the browser. Unset under
   * `mount()` roots, where ids come from `uid`.
   */
  idPath?: string;

  /** The next numbers for `idPath`: of a child (shared with transparent scope instances), of a late part, of another scope. */
  _idChildren?: { next: number; parts?: number; scopes?: number };

  /** Set in the browser on the scope of a late part, and on an island in one: its ID, under which the server sent its data. */
  _latePart?: string;

  // ─── State flags ──────────────────────────────────────

  isMounted: boolean;
  isUnmounted: boolean;

  /** True while an async component's promise is pending (mounted hooks deferred). */
  isAsyncPending: boolean;

  /**
   * True while `softShowInstance` re-runs setup to re-register hooks/effects.
   * `_$createTemplate` must not clone a new DOM tree in this window.
   */
  _replayingSetup: boolean;
}

/** Extra information given to a root's error callbacks. */
export interface RootErrorInfo {
  /** The components above the failing one, nearest first (`"\n    at Name"` lines). */
  componentStack: string;
}

/**
 * A root's error callbacks (`createRoot(el, { onUncaughtError, … })`):
 * - `uncaught` — an error nothing handled (no `onError`, no `ErrorBoundary`);
 *   replaces the `[Sinwan] Unhandled component error` log;
 * - `caught` — an error an `ErrorBoundary` or `onError` handled;
 * - `recoverable` — hydration found server HTML that did not match and
 *   rendered that part again.
 */
export interface RootErrorHandlers {
  uncaught?: (error: unknown, info: RootErrorInfo) => void;
  caught?: (error: unknown, info: RootErrorInfo) => void;
  recoverable?: (error: unknown, info: RootErrorInfo) => void;
}

function rootOf(instance: ComponentInstance): ComponentInstance {
  let current = instance;
  while (current.parent) current = current.parent;
  return current;
}

function componentStackOf(instance: ComponentInstance): string {
  let stack = "";
  for (let current: ComponentInstance | null = instance; current; current = current.parent) {
    const component = current.component as { _displayName?: string; name?: string };
    stack += `\n    at ${component._displayName || component.name || "Anonymous"}`;
  }
  return stack;
}

/** Tell the root that an `ErrorBoundary` or `onError` handled `error` thrown at `instance`. */
export function reportCaughtError(instance: ComponentInstance, error: unknown): void {
  const handlers = rootOf(instance)._rootErrors;
  handlers?.caught?.(error, { componentStack: componentStackOf(instance) });
}

/** Tell the root that hydration recovered from `error` at `instance` (rendered again). */
export function reportRecoverableError(instance: ComponentInstance | null, error: unknown): void {
  if (!instance) return;
  const handlers = rootOf(instance)._rootErrors;
  handlers?.recoverable?.(error, { componentStack: componentStackOf(instance) });
}

/**
 * Create a fresh ComponentInstance.
 */
export function createComponentInstance(
  component: SinwanComponent<any>,
  props: Record<string, any>,
  parent: ComponentInstance | null,
  idPath?: string,
): ComponentInstance {
  const instance = createInstanceRecord(component, props, parent);
  const parentIds = parent?._idChildren;
  if (parent?.idPath !== undefined && parentIds) {
    instance.idPath = idPath ?? `${parent.idPath}.${(parentIds.next++).toString(36)}`;
    instance._idChildren = { next: 0 };
  }
  return instance;
}

/**
 * Make `instance` the root of a tree whose `useId` values are its tree path
 * (server renders and `hydrate`), so they match between server and client.
 */
export function startTreeIds(instance: ComponentInstance): void {
  instance.idPath = "0";
  instance._idChildren = { next: 0 };
}

/**
 * Make an internal scope instance (the one around an island that `mount`
 * renders) invisible to `useId`: it takes its owner's position, and its
 * children are numbered as the owner's.
 */
export function shareTreeIds(scope: ComponentInstance, owner: ComponentInstance): void {
  if (owner.idPath === undefined || !owner._idChildren) return;
  if (scope._idChildren) owner._idChildren.next--;
  scope.idPath = owner.idPath;
  scope._idChildren = owner._idChildren;
}

/** The component behind the scope of a `<Suspense>` that may arrive late: renders nothing. */
const LatePartScope: SinwanComponent = () => null;
Reflect.set(LatePartScope, "_displayName", "Suspense");

/**
 * The tree position of the next late part of `owner`: `"0.S0"`, `"0.S1"`…
 * Components count in lower case, so no component has the same position.
 */
export function nextPartPath(owner: ComponentInstance): string {
  const ids = (owner._idChildren ??= { next: 0 });
  const index = ids.parts ?? 0;
  ids.parts = index + 1;
  return `${owner.idPath ?? "0"}.S${index.toString(36)}`;
}

/**
 * The tree position of the next `<ErrorBoundary>` (`"E"`) or awaited promise
 * (`"P"`) of `owner`: `"0.E0"`, `"0.P1"`… `undefined` when `owner` has none.
 * Taken when the node is reached, so it does not depend on what is ready first.
 */
export function nextScopePath(owner: ComponentInstance | null, kind: "E" | "P"): string | undefined {
  const ids = owner?._idChildren;
  if (owner?.idPath === undefined || !ids) return undefined;
  const index = ids.scopes ?? 0;
  ids.scopes = index + 1;
  return `${owner.idPath}.${kind}${index.toString(36)}`;
}

/**
 * Run `run` under `owner` with its components counted from `idPath`: a scope
 * the server created and the browser needs no instance for. Without `idPath`
 * they are counted as the owner's.
 */
export function withScopePath<T>(
  owner: ComponentInstance | null,
  idPath: string | undefined,
  run: () => T,
): T {
  if (!owner) return run();
  if (idPath === undefined) return withInstance(owner, run);
  const { idPath: ownPath, _idChildren: ownIds } = owner;
  owner.idPath = idPath;
  owner._idChildren = { next: 0 };
  try {
    return withInstance(owner, run);
  } finally {
    owner.idPath = ownPath;
    owner._idChildren = ownIds;
  }
}

/**
 * Create the scope a late part, or on the server an `<ErrorBoundary>` or an
 * awaited promise, renders its content under. Its components are counted from
 * its own position, so `useId` does not depend on whether that content or the
 * rest of the page was rendered first.
 */
export function createPartScope(owner: ComponentInstance, idPath: string | undefined): ComponentInstance {
  const scope = createComponentInstance(LatePartScope, {}, owner, idPath);
  owner.children.push(scope);
  return scope;
}

/** The ID of the late part `instance` stands in, `""` for the page itself. */
export function latePartOf(instance: ComponentInstance | null): string {
  for (let current = instance; current; current = current.parent) {
    if (current._latePart !== undefined) return current._latePart;
  }
  return "";
}

function createInstanceRecord(
  component: SinwanComponent<any>,
  props: Record<string, any>,
  parent: ComponentInstance | null,
): ComponentInstance {
  return {
    uid: uidCounter++,
    component,
    props,
    element: null,
    parent,
    children: [],
    effects: [],
    _mountedHooks: [],
    _unmountedHooks: [],
    _updatedHooks: [],
    _disposeHooks: [],
    _hydratedHooks: [],
    _errorHooks: [],
    // Inherit parent's provides (prototype chain for lookup)
    provides: parent ? Object.create(parent.provides) : Object.create(null),
    identifierPrefix: parent?.identifierPrefix ?? "",
    isMounted: false,
    isUnmounted: false,
    isAsyncPending: false,
    _replayingSetup: false,
  };
}

// ─── Current instance stack ────────────────────────────────

// The active component instance must be shared across every Sinwan bundle
// (e.g. `sinwan` and `sinwan/react`). Each entry point is bundled with
// `splitting: false`, so a plain module-scoped variable would be duplicated
// per bundle and the renderer's `setCurrentInstance` would not be visible
// to hooks living in another bundle. We anchor the slot on `globalThis`
// using a registered Symbol so all copies of this module share one cell.
const CURRENT_INSTANCE_KEY = Symbol.for("sinwan.currentInstance");
type GlobalSlot = {
  [CURRENT_INSTANCE_KEY]?: ComponentInstance | null;
};
const globalSlot = globalThis as unknown as GlobalSlot;
if (!(CURRENT_INSTANCE_KEY in globalSlot)) {
  globalSlot[CURRENT_INSTANCE_KEY] = null;
}

/**
 * Get the currently active component instance.
 * Used by lifecycle hooks to register themselves.
 */
export function getCurrentInstance(): ComponentInstance | null {
  return globalSlot[CURRENT_INSTANCE_KEY] ?? null;
}

/**
 * Set the current instance (called by renderer before setup).
 * Returns the previous instance for restoration.
 */
export function setCurrentInstance(
  instance: ComponentInstance | null,
): ComponentInstance | null {
  const prev = globalSlot[CURRENT_INSTANCE_KEY] ?? null;
  globalSlot[CURRENT_INSTANCE_KEY] = instance;
  return prev;
}

/**
 * Run a function with `instance` as the current component instance.
 * Automatically restores the previous instance when done.
 */
export function withInstance<T>(instance: ComponentInstance, fn: () => T): T {
  const prev = setCurrentInstance(instance);
  try {
    return fn();
  } finally {
    setCurrentInstance(prev);
  }
}

// The instance whose setup is running. `signal()` registers into that
// instance's signal slots only while it is also the current instance, so a
// setup replay (Activity soft-show, HMR) gets its signals back, in every build.
// Shared through globalThis like the current instance (read by signal.ts).
const SETUP_INSTANCE_KEY = Symbol.for("sinwan.setupInstance");

/**
 * Run `fn` as the setup of `instance`: signals it creates are registered on
 * the instance's slots. Nested setups (child components mounted while the
 * parent's template is built) mark themselves and restore the parent.
 */
export function withSetupInstance<T>(
  instance: ComponentInstance,
  fn: () => T,
): T {
  const prev: unknown = Reflect.get(globalThis, SETUP_INSTANCE_KEY);
  Reflect.set(globalThis, SETUP_INSTANCE_KEY, instance);
  try {
    return fn();
  } finally {
    Reflect.set(globalThis, SETUP_INSTANCE_KEY, prev);
  }
}

/**
 * Run a component's setup function with `instance` as the active effect scope,
 * so effects created via `effect()` in the setup body auto-register on
 * `instance.effects` and are disposed on unmount / soft-hide / HMR hot-swap.
 *
 * After setup returns, the scope is cleared (set to null) so the subsequent
 * render phase does NOT auto-register renderer-internal DOM-binding effects —
 * those are tracked via `node.disposers` and must survive Activity/Key
 * soft-hide (which disposes `instance.effects` but preserves the DOM).
 *
 * `setCurrentInstance(instance)` must already be active (callers do this).
 * Returns the previous effect scope so the caller can restore it after the
 * render phase completes. On setup error the previous scope is restored and
 * the error rethrown.
 */
export function runComponentSetup<T>(
  instance: ComponentInstance,
  fn: () => T,
): { result: T; prevScope: EffectScope | null } {
  const prevScope = setActiveEffectScope(instance as unknown as EffectScope);
  try {
    // The body runs once: its signal reads are never tracked by the effect
    // that renders it (mount, hydration and the server alike).
    const result = withSetupInstance(instance, () => untrack(fn));
    // Clear the scope for the render phase — renderer-internal effects
    // (reactive text/attribute bindings) must NOT auto-register here.
    setActiveEffectScope(null);
    return { result, prevScope };
  } catch (err) {
    setActiveEffectScope(prevScope);
    throw err;
  }
}

/**
 * Restore the effect scope saved by `runComponentSetup` after rendering is
 * complete. Safe to call with any scope value (including null).
 */
export function restoreEffectScope(scope: EffectScope | null): void {
  setActiveEffectScope(scope);
}

// ─── Lifecycle execution ───────────────────────────────────

/**
 * Fire all onMounted hooks for an instance and its children (depth-first).
 */
export function fireMountedHooks(instance: ComponentInstance): void {
  if (instance.isUnmounted || instance.isAsyncPending) {
    return;
  }

  // Children first
  for (const child of instance.children) {
    fireMountedHooks(child);
  }

  if (!instance.isMounted) {
    instance.isMounted = true;
    for (const hook of instance._mountedHooks) {
      hook();
    }
  }
}

/**
 * Fire all onUnmounted hooks and dispose all effects for an instance
 * and its children (depth-first, children first).
 */
export function fireUnmountedHooks(instance: ComponentInstance): void {
  // Children first
  const children = [...instance.children];
  for (const child of children) {
    fireUnmountedHooks(child);
  }

  if (!instance.isUnmounted) {
    instance.isUnmounted = true;

    // Only fire unmounted hooks if it was ever mounted
    if (instance.isMounted) {
      instance.isMounted = false;
      for (const hook of instance._unmountedHooks) {
        hook();
      }
    }

    // Fire dispose hooks when effects are torn down
    for (const hook of instance._disposeHooks) {
      hook();
    }

    // ALWAYS dispose effects owned by this component
    for (const dispose of instance.effects) {
      dispose();
    }
    instance.effects.length = 0;

    // Remove from parent to prevent memory leaks.
    // Use swap-with-last for O(1) removal (order is irrelevant for cleanup
    // tracking, and avoids O(n²) cost when many siblings unmount in a flush).
    if (instance.parent) {
      const siblings = instance.parent.children;
      const idx = siblings.indexOf(instance);
      if (idx !== -1) {
        const last = siblings.length - 1;
        if (idx !== last) {
          siblings[idx] = siblings[last];
        }
        siblings.pop();
      }
    }
  }
}

const REACT_HOOK_KEY = Symbol.for("sinwan.react.hook_slots");
const SIGNAL_SLOTS_KEY = Symbol.for("sinwan.signal_slots");

export function resetHookCursorLocal(instance: ComponentInstance): void {
  const hookSlots = (
    instance as unknown as Record<symbol, { cursor?: number }>
  )[REACT_HOOK_KEY];
  if (hookSlots) hookSlots.cursor = 0;

  // Also reset the native signal slot cursor so signal() reuses existing
  // signals on the next component setup run (HMR hot-swap).
  const sigSlots = (instance as unknown as Record<symbol, { cursor?: number }>)[
    SIGNAL_SLOTS_KEY
  ];
  if (sigSlots) sigSlots.cursor = 0;
}

function clearReactEffectSlots(instance: ComponentInstance): void {
  const slots = (instance as unknown as Record<symbol, { slots?: unknown[] }>)[
    REACT_HOOK_KEY
  ];
  if (!slots?.slots) return;
  for (const slot of slots.slots) {
    if (slot && typeof slot === "object") {
      const s = slot as Record<string, unknown>;
      if ("dispose" in s && ("cleanup" in s || "deps" in s)) {
        // onUnmounted hooks already called cleanup and disposed the effect.
        // Just clear the slot state so registerEffect will re-register on show.
        s.dispose = undefined;
        s.cleanup = undefined;
        s.deps = undefined;
      }
    }
  }
}

/**
 * Soft-hide an instance — calls unmount hooks, disposes effects, and
 * clears lifecycle hook arrays so they can be re-registered later.
 * The instance stays in the component tree and state is preserved.
 * Used by Activity boundaries.
 */
export function softHideInstance(instance: ComponentInstance): void {
  // Children first
  for (const child of [...instance.children]) {
    softHideInstance(child);
  }

  if (instance.isMounted) {
    instance.isMounted = false;
    for (const hook of instance._unmountedHooks) {
      hook();
    }
  }

  // Dispose all effects
  for (const dispose of instance.effects) {
    dispose();
  }
  instance.effects.length = 0;

  // Fire dispose hooks when effects are torn down (Activity soft-hide)
  for (const hook of instance._disposeHooks) {
    hook();
  }

  // Clear lifecycle hooks so they can be re-registered on show
  instance._mountedHooks.length = 0;
  instance._unmountedHooks.length = 0;
  instance._updatedHooks.length = 0;
  instance._disposeHooks.length = 0;
  instance._hydratedHooks.length = 0;

  // Clear React effect slots
  clearReactEffectSlots(instance);
}

/**
 * Soft-show an instance — re-runs setup to re-register effects and
 * lifecycle hooks, then fires mounted hooks.
 * State (hook slots) is preserved because useSlot reuses existing slots.
 * Used by Activity boundaries.
 */
export function softShowInstance(instance: ComponentInstance): void {
  if (instance.isMounted || instance.isUnmounted) return;

  // Guard against double execution — if hooks are already registered
  // from a previous soft-show, skip the re-run.
  if (
    instance._mountedHooks.length > 0 ||
    instance._updatedHooks.length > 0 ||
    instance._unmountedHooks.length > 0
  ) {
    return;
  }

  // Reset hook cursor so hooks reuse their slots
  resetHookCursorLocal(instance);

  // Re-run setup to re-register effects and lifecycle hooks.
  // The component function should be idempotent; any state that
  // must survive soft-hide/soft-show should live in hook slots.
  // Run with `instance` as the active effect scope so user `effect()`
  // calls re-register on `instance.effects`.
  const prev = setCurrentInstance(instance);
  let prevScope: EffectScope | null = null;
  instance._replayingSetup = true;
  try {
    const setup = runComponentSetup(instance, () =>
      instance.component(instance.props),
    );
    prevScope = setup.prevScope;
  } catch (err) {
    handleComponentError(instance, err as Error);
  } finally {
    instance._replayingSetup = false;
    restoreEffectScope(prevScope);
    setCurrentInstance(prev);
  }

  // Children first
  for (const child of [...instance.children]) {
    softShowInstance(child);
  }

  if (!instance.isMounted) {
    instance.isMounted = true;
    for (const hook of instance._mountedHooks) {
      hook();
    }
  }
}

/**
 * Fire onUpdated hooks for the current instance.
 */
export function fireUpdatedHooks(instance: ComponentInstance): void {
  for (const hook of instance._updatedHooks) {
    hook();
  }
}

/**
 * Fire all onHydrated hooks for an instance and its children (depth-first).
 */
export function fireHydratedHooks(instance: ComponentInstance): void {
  // An async component still waiting fires them when its content is hydrated.
  if (instance.isAsyncPending) return;

  // Children first
  for (const child of instance.children) {
    fireHydratedHooks(child);
  }

  for (const hook of instance._hydratedHooks) {
    hook();
  }
}

const queuedUpdatedHooks = new Set<ComponentInstance>();

/**
 * Queue onUpdated hooks to run after the current reactive flush.
 * Multiple DOM effects in the same flush produce one updated callback.
 */
export function queueUpdatedHooks(instance: ComponentInstance | null): void {
  if (
    !instance ||
    !instance.isMounted ||
    instance.isUnmounted ||
    instance._updatedHooks.length === 0 ||
    queuedUpdatedHooks.has(instance)
  ) {
    return;
  }

  queuedUpdatedHooks.add(instance);
  nextTick(() => {
    queuedUpdatedHooks.delete(instance);
    if (instance.isMounted && !instance.isUnmounted) {
      fireUpdatedHooks(instance);
    }
  });
}

/**
 * Handle an error in the component tree: walks up to the nearest catcher, an
 * instance with `onError` handlers or an `<ErrorBoundary>` scope (which then
 * shows its fallback). Returns `true` if one was found, `false` otherwise.
 */
export function handleComponentError(
  instance: ComponentInstance,
  err: Error,
): boolean {
  let current: ComponentInstance | null = instance;
  while (current) {
    if (current._errorHooks.length > 0) {
      for (const hook of current._errorHooks) {
        hook(err);
      }
      reportCaughtError(instance, err);
      return true;
    }
    if (current._errorBoundary) {
      // The boundary's `fail` reports it as caught (createErrorBoundaryScope).
      current._errorBoundary.fail(err);
      return true;
    }
    current = current.parent;
  }
  // No handler found: the root's `onUncaughtError`, else a log.
  const uncaught = rootOf(instance)._rootErrors?.uncaught;
  if (uncaught) uncaught(err, { componentStack: componentStackOf(instance) });
  else console.error("[Sinwan] Unhandled component error:", err);
  return false;
}
