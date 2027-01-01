/// <reference lib="dom" />

/**
 * SinwanJS Hydration — Islands runtime
 *
 * `hydrateIslands(registry, root?)` finds every `[data-sinwan-island]`
 * element under `root` (defaults to `document`), looks up the matching
 * component in `registry` by `data-sinwan-island="<name>"`, deserialises
 * its `data-sinwan-island-props`, and calls `hydrate(Component, el, props)`
 * to make that island interactive — without touching the rest of the page.
 * Islands that are already live are skipped, so calling it again (for new
 * content) is safe.
 *
 * Islands are produced by `island(Component, { name })` on the server. Each
 * island carries an independent hydration marker counter, so they can be
 * hydrated lazily and in any order.
 */

import type { SinwanComponent } from "../types.ts";
import type { AppInstance } from "../renderer/types.ts";
import { hydrateApp } from "./hydrate.ts";
import { lateStore } from "./late.ts";
import { LATE_MISSING_PREFIX, LATE_WAITING_PREFIX, parseLateMarker } from "./markers.ts";
import {
  ISLAND_ATTR,
  ISLAND_PATH_ATTR,
  ISLAND_PROPS_ATTR,
  isIslandHydrated,
  markIslandHydrated,
} from "../component/island.ts";

export type IslandRegistry = Record<string, SinwanComponent<any>>;

export interface HydrateIslandsOptions {
  /**
   * Optional callback invoked when an island name has no entry in the
   * registry. Defaults to a `console.warn` in development (nothing in
   * production).
   */
  onMissing?: (name: string, element: Element) => void;
  /** Prefix for `useId` values (the one given to the server renderer). */
  identifierPrefix?: string;
  /**
   * Optional callback invoked when props JSON fails to parse. Defaults to a
   * `console.error`. The island is skipped on parse failure.
   */
  onError?: (name: string, error: unknown, element: Element) => void;
  /**
   * Optional callback invoked for each island once it is live, also for those
   * in a late part of the page, which arrive after `hydrateIslands` returned.
   */
  onHydrated?: (island: HydratedIsland) => void;
}

export interface HydratedIsland {
  /** The island name (`data-sinwan-island` attribute). */
  name: string;
  /** The DOM element that was hydrated. */
  element: Element;
  /** The `AppInstance` returned by `hydrate()` — call `.unmount()` to detach. */
  instance: AppInstance;
}

/**
 * Hydrate every island under `root` using `registry` to resolve component
 * names. Returns an array of `{ name, element, instance }` tuples so callers
 * can later unmount specific islands. Islands in a part of the page that has
 * not arrived yet are hydrated when it does (`onHydrated` tells about them).
 */
export function hydrateIslands(
  registry: IslandRegistry,
  root: ParentNode = typeof document !== "undefined" ? document : (null as any),
  options: HydrateIslandsOptions = {},
): HydratedIsland[] {
  if (!root) {
    throw new Error("hydrateIslands(): a DOM root is required");
  }

  const onMissing =
    options.onMissing ??
    ((name) => {
      if (typeof __DEV__ !== "undefined" && __DEV__) {
        // eslint-disable-next-line no-console
        console.warn(
          `[sinwan] island "${name}" has no matching component in the registry — skipping.`,
        );
      }
    });
  const onError =
    options.onError ??
    ((name, err) => {
      // eslint-disable-next-line no-console
      console.error(`[sinwan] island "${name}" failed to hydrate:`, err);
    });

  const hydrated: HydratedIsland[] = [];
  const hydrateUnder = (place: ParentNode) => {
    collectIslandElements(place).forEach(hydrateIsland);
    for (const open of waitingParts(place)) followPart(open, hydrateUnder);
  };

  const hydrateIsland = (el: Element) => {
    const name = el.getAttribute(ISLAND_ATTR);
    if (!name) return;
    // Already live (hydrated by an earlier call, by `hydrate`, or mounted).
    if (isIslandHydrated(el)) return;

    const component = registry[name];
    if (!component) {
      onMissing(name, el);
      return;
    }

    let props: Record<string, unknown> = {};
    const raw = el.getAttribute(ISLAND_PROPS_ATTR);
    if (raw) {
      try {
        props = JSON.parse(raw);
      } catch (err) {
        onError(name, err, el);
        return;
      }
    }

    const instance = hydrateApp(
      component,
      el,
      props,
      { identifierPrefix: options.identifierPrefix },
      el.getAttribute(ISLAND_PATH_ATTR) ?? undefined,
    );
    markIslandHydrated(el);
    const island: HydratedIsland = { name, element: el, instance };
    hydrated.push(island);
    options.onHydrated?.(island);
  };

  hydrateUnder(root);
  return [...hydrated];
}

/** The places under `root` whose content is still to come and which no component waits for. */
function waitingParts(root: ParentNode): Comment[] {
  const store = lateStore();
  const out: Comment[] = [];
  if (!store || store.over) return out;
  const walker = document.createTreeWalker(root, 128 /* SHOW_COMMENT */);
  while (walker.nextNode()) {
    const open = walker.currentNode as Comment;
    const marker = parseLateMarker(open.data);
    if (marker?.place === "waiting" && !store.wait.has(marker.id)) out.push(open);
  }
  return out;
}

/** Puts the content of a late part in its place when it arrives, then calls `hydrateUnder` for its elements. */
function followPart(open: Comment, hydrateUnder: (place: ParentNode) => void): void {
  const store = lateStore();
  const id = open.data.slice(LATE_WAITING_PREFIX.length);
  store?.wait.set(id, (content) => {
    if (!content) {
      open.data = LATE_MISSING_PREFIX + id;
      return;
    }
    store.put(open, content);
    const parent = open.parentNode;
    if (parent) hydrateUnder(parent);
  });
}

/**
 * Walk the DOM under `root` and return every element carrying the island
 * attribute. Implemented manually rather than via `querySelectorAll(...)`
 * because some non-browser DOM emulators (notably happy-dom) reject
 * attribute selectors that contain dashes.
 */
function collectIslandElements(root: ParentNode): Element[] {
  const out: Element[] = [];
  const visit = (node: Element) => {
    if (node.getAttribute && node.getAttribute(ISLAND_ATTR) != null) {
      out.push(node);
    }
    const children = node.children;
    if (children) {
      for (let i = 0; i < children.length; i++) {
        visit(children[i]);
      }
    }
  };

  if ((root as Element).nodeType === 1) {
    visit(root as Element);
  } else {
    const children = (root as ParentNode).children;
    if (children) {
      for (let i = 0; i < children.length; i++) {
        visit(children[i]);
      }
    }
  }
  return out;
}
