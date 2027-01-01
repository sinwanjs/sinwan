/// <reference lib="dom" />

/**
 * SinwanJS Hydration — Entry Point
 *
 * `hydrate(component, container, props?)` walks existing server-rendered
 * DOM and attaches reactivity + event listeners without creating new nodes.
 *
 * Algorithm:
 *   1. Run setup() → create signals, effects, lifecycle hooks
 *   2. Walk existing DOM (don't create new nodes)
 *   3. Match reactive text slots (<!--sinwan-t:N-->) to signal effects
 *   4. Attach event listeners to elements
 *   5. Fire onMounted hooks
 */

import type { SinwanComponent } from "../types.ts";
import type { AppInstance, MountedNode } from "../renderer/types.ts";
import { unmountNode } from "../renderer/mount.ts";
import { getMountedDomNodes } from "../renderer/unmount.ts";
import {
  createComponentInstance,
  setCurrentInstance,
  restoreEffectScope,
  startTreeIds,
  fireMountedHooks,
  fireHydratedHooks,
  fireUnmountedHooks,
  handleComponentError,
  type RootErrorHandlers,
} from "../component/instance.ts";
import { domOps } from "../renderer/dom-ops.ts";
import { setHydrationMode } from "../renderer/template.ts";
import { devWarn } from "../dev/warn.ts";
import type { EffectScope } from "../reactivity/effect.ts";
import { setupAndHydrate, type HydrationCursor } from "./walk.ts";
import { DEFAULT_HYDRATION_ADAPTER, latePartId, latePartPath } from "./markers.ts";
import type { HydrationAdapter } from "./adapter.ts";

/** Options of `hydrate`. */
interface HydrateOptions {
  identifierPrefix?: string;
  adapter?: HydrationAdapter;
  /** Error callbacks of the root (`hydrateRoot` from `sinwan/react`). */
  errors?: RootErrorHandlers;
}

/** A container that holds a hydrated (or mounted) app. */
interface AppContainer extends Element {
  __sinwan_app__?: AppInstance;
}

/**
 * Hydrate a component against existing server-rendered DOM.
 *
 * Unlike `mount()`, this does NOT clear the container or create new DOM nodes.
 * Instead it walks the existing DOM, attaching reactivity and events.
 * Hydrating a container that already holds an app returns that app (its
 * server markers are used up; SW211 in development).
 *
 * @example
 * // Server rendered the HTML, now on the client:
 * const app = hydrate(Counter, document.getElementById("app")!, { initial: 5 });
 * // DOM is now interactive
 * app.unmount();
 */
export function hydrate(
  component: SinwanComponent<any>,
  container: Element,
  props?: Record<string, unknown>,
  options?: HydrateOptions,
): AppInstance {
  return hydrateApp(component, container, props, options);
}

/**
 * `hydrate`, with the root's `useId` tree position (`hydrateIslands` passes
 * the island's position in the server's tree).
 */
export function hydrateApp(
  component: SinwanComponent<any>,
  container: Element,
  props?: Record<string, unknown>,
  options?: HydrateOptions,
  idPath?: string,
): AppInstance {
  const appContainer = container as AppContainer;
  const existing = appContainer.__sinwan_app__;
  if (existing && !ownsContent(existing, container)) {
    // The container's content was replaced since: dispose the stale app.
    if (existing._instance) fireUnmountedHooks(existing._instance);
    delete appContainer.__sinwan_app__;
  } else if (existing) {
    if (typeof __DEV__ !== "undefined" && __DEV__) {
      devWarn(
        "SW211",
        "hydrate() was called on a container that already holds a Sinwan app; the existing app is returned. Hydrate each container once (a boot script and a module that both call hydrate, or hydrateIslands called twice on the same root).",
      );
    }
    return existing;
  }

  const mergedProps = props ?? {};
  const adapter = options?.adapter ?? DEFAULT_HYDRATION_ADAPTER;

  // Create root component instance; its useId values are tree positions,
  // the same as the server's.
  const instance = createComponentInstance(component, mergedProps, null);
  startTreeIds(instance);
  if (idPath) instance.idPath = idPath;
  if (options?.identifierPrefix) {
    instance.identifierPrefix = options.identifierPrefix;
  }
  const part = idPath && latePartPath(idPath);
  if (part) instance._latePart = latePartId(instance.identifierPrefix, part);
  if (options?.errors) instance._rootErrors = options.errors;

  let root: MountedNode;

  // Set instance as current for setup + hydration walk
  setCurrentInstance(instance);
  let prevScope: EffectScope | null = null;

  try {
    // Enable hydration mode so _$createTemplate returns def + dynamics
    // (instead of building a live fragment), allowing the walker to bind
    // effects/events to the EXISTING server-rendered DOM.
    setHydrationMode(true);

    // 1. Run setup — creates signals, computed, registers hooks; its effects
    //    belong to the root instance (disposed on unmount).
    // 2-4. Walk existing DOM, attach reactivity + events
    const cursor: HydrationCursor = {
      parent: container,
      current: container.firstChild,
      adapter,
    };
    const hydrated = setupAndHydrate(instance, component, mergedProps, cursor);
    root = hydrated.child;
    prevScope = hydrated.prevScope;
  } catch (err) {
    restoreEffectScope(prevScope);
    setHydrationMode(false);
    setCurrentInstance(null);
    handleComponentError(instance, err as Error);
    return {
      root: { type: "text", node: domOps.createTextNode("") },
      unmount() {},
      _instance: instance,
    };
  }

  // Restore — disable hydration mode after the walk is complete.
  restoreEffectScope(prevScope);
  setHydrationMode(false);
  setCurrentInstance(null);

  instance.element = root;

  const app: AppInstance = {
    root,
    unmount() {
      fireUnmountedHooks(instance);
      unmountNode(root);
      container.innerHTML = "";
      if (appContainer.__sinwan_app__ === app) delete appContainer.__sinwan_app__;
    },
    _instance: instance,
  };
  appContainer.__sinwan_app__ = app;

  // 5. Fire onMounted hooks (bottom-up), then onHydrated hooks
  fireMountedHooks(instance);
  fireHydratedHooks(instance);

  return app;
}

/** Whether `app`'s nodes are still the container's content. */
function ownsContent(app: AppInstance, container: Element): boolean {
  const nodes = getMountedDomNodes(app.root);
  if (nodes.length === 0) return container.firstChild === null;
  return nodes.some((node) => node.parentNode !== null && container.contains(node));
}
