/**
 * SinwanJS Components — Islands (partial hydration).
 *
 * `island(Component, options?)` marks a component as a hydration boundary.
 * Wherever it appears in the render tree:
 *
 *   • The surrounding HTML stays static (no hydration markers).
 *   • The component subtree is rendered to a hydratable string with a fresh
 *     marker context (component / text / event indices restart at 0).
 *   • The output is wrapped in a tag carrying `data-sinwan-island="<name>"`
 *     and a JSON-encoded `data-sinwan-island-props` attribute so the client
 *     can call `hydrate(Component, el, props)` for that island only.
 *
 * Islands work with every server renderer (static `renderToString` /
 * `streamPage` and hydratable `renderToHydratableString` / `streamShell`
 * variants) — the marker wrapper is identical in all of them.
 */

import type { SinwanComponent, SinwanElement, SinwanNode } from "../types.ts";
import { isComputed } from "../reactivity/computed.ts";
import { isSignal } from "../reactivity/signal.ts";
import { devWarn } from "../dev/warn.ts";
import { createLiveProps } from "./live-props.ts";
import { getCurrentInstance, shareTreeIds } from "./instance.ts";

/** Sentinel tag used for island elements — recognised by every renderer. */
export const ISLAND_TAG = Symbol("sinwan.island");

/** Attribute that flags an island root in the SSR output. */
export const ISLAND_ATTR = "data-sinwan-island";

/** Attribute carrying the JSON-encoded props for an island. */
export const ISLAND_PROPS_ATTR = "data-sinwan-island-props";

/**
 * The island's position in the server's component tree, so `useId` inside it
 * gives the same ids when `hydrateIslands` hydrates it as its own root.
 */
export const ISLAND_PATH_ATTR = "data-sinwan-island-path";

/** Island wrappers already hydrated (by `hydrate` or `hydrateIslands`). */
const hydratedIslands = new WeakSet<Element>();

/** Remember that `element` (an island wrapper) is hydrated. */
export function markIslandHydrated(element: Element): void {
  hydratedIslands.add(element);
}

/** Whether `element` (an island wrapper) is already hydrated. */
export function isIslandHydrated(element: Element): boolean {
  return hydratedIslands.has(element);
}

/** The island's props as JSON, with a clear error when they cannot be serialized. */
export function islandPropsJson(meta: IslandMeta, props: Record<string, unknown>): string {
  try {
    return meta.serializeProps(props);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    throw new Error(`island(${meta.name}): failed to serialise props — ${message}`);
  }
}

let autoId = 0;

export interface IslandOptions {
  /**
   * Public name used to look the component up at hydration time. Default:
   * the component's display name (`cc(function Counter() {...})` → "Counter").
   */
  name?: string;
  /** HTML tag emitted around the island. Defaults to `"div"`. */
  tag?: string;
  /**
   * Custom serialiser for props. Defaults to `JSON.stringify`. Throwing here
   * surfaces a server error rather than emitting a broken marker.
   */
  serializeProps?: (props: unknown) => string;
}

export interface IslandMeta {
  readonly component: SinwanComponent<any>;
  readonly name: string;
  readonly tag: string;
  readonly serializeProps: (props: unknown) => string;
}

/**
 * Internal element shape produced by an island wrapper. The renderer reads
 * `props.__island` to find the metadata and the original props.
 */
export interface IslandElement extends SinwanElement {
  tag: typeof ISLAND_TAG;
  props: {
    __island: IslandMeta;
    __props: Record<string, unknown>;
    children: never[];
  };
  children: never[];
}

/**
 * Wrap a component as an island so the renderer treats it as a hydration
 * boundary. The returned component still behaves like the original on the
 * client (when `hydrate()` is called against it directly).
 */
export function island<P extends Record<string, unknown> = {}>(
  component: SinwanComponent<P>,
  options: IslandOptions = {},
): SinwanComponent<P> {
  if (typeof component !== "function") {
    throw new TypeError("island(): component must be a function component");
  }

  const meta: IslandMeta = {
    component,
    name: options.name ?? defaultIslandName(component),
    tag: options.tag ?? "div",
    serializeProps: options.serializeProps ?? defaultSerialize,
  };

  const wrapper = function IslandWrapper(props: P): IslandElement {
    // Strip framework-injected `children` from the serialised props — they
    // are already rendered into the island's hydration markers and would
    // explode `JSON.stringify` if they contained JSX.
    //
    // Reactive props arrive as getters (`start={count.value}` is passed as
    // `() => count.value`): read them through the live-props view, as `cc`
    // does, so the current value is serialised instead of a dropped function.
    const cleanProps: Record<string, unknown> = {};
    if (props) {
      const live = createLiveProps(props as Record<string, unknown>);
      for (const key of Object.keys(props)) {
        if (key === "children") continue;
        cleanProps[key] = serializableValue(live[key]);
      }
    }

    return {
      tag: ISLAND_TAG,
      props: {
        __island: meta,
        __props: cleanProps,
        children: [],
      },
      children: [],
    } as IslandElement;
  } as unknown as SinwanComponent<P>;

  // Friendly name for tooling.
  Object.defineProperty(wrapper, "name", {
    value: `island(${meta.name})`,
    configurable: true,
  });

  return wrapper;
}

/** Type-guard: does `value` look like an island element? */
export function isIslandElement(value: unknown): value is IslandElement {
  return (
    value != null &&
    typeof value === "object" &&
    (value as SinwanElement).tag === ISLAND_TAG
  );
}

const UNNAMED = new Set(["", "component", "AnonymousComponent"]);

/**
 * The name an island is registered under when `options.name` is omitted:
 * the `cc` display name, else the function name. `cc` returns a function
 * named "component", so `component.name` alone would give every `cc` island
 * the same name.
 */
function defaultIslandName(component: SinwanComponent<any>): string {
  const display: unknown = Reflect.get(component, "_displayName");
  if (typeof display === "string" && !UNNAMED.has(display)) return display;
  if (!UNNAMED.has(component.name)) return component.name;
  const name = `island_${++autoId}`;
  if (typeof __DEV__ !== "undefined" && __DEV__) {
    devWarn(
      "SW209",
      `island() got an anonymous component and named it "${name}", which the client registry cannot know. Pass { name }, or define the component with a named function: cc(function Counter() {...}).`,
    );
  }
  return name;
}

/** A Signal or Computed prop is serialised as its current value. */
function serializableValue(value: unknown): unknown {
  if (isSignal(value) || isComputed(value)) return value.peek();
  return value;
}

function defaultSerialize(props: unknown): string {
  return JSON.stringify(props ?? {});
}

/**
 * Escape a JSON string so it can live inside an HTML attribute value
 * (double-quoted) without breaking parsing or enabling injection.
 */
export function escapeIslandPropsJson(json: string): string {
  return json
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029")
    .replace(/\0/g, "");
}

/**
 * An island's root on the client: its own app, so it sees no `provide()`
 * from the page (as on the server), and invisible to `useId` numbering so
 * the island's ids match the server's.
 */
function IslandRoot(props: { island: IslandElement }): SinwanNode {
  const instance = getCurrentInstance();
  if (instance) {
    instance.provides = Object.create(null);
    if (instance.parent) shareTreeIds(instance, instance.parent);
  }
  const { __island, __props } = props.island.props;
  return { tag: __island.component, props: __props, children: [] };
}

/**
 * The wrapper element of an island (`<div data-sinwan-island=… >`) around its
 * component, as the server renders it. `mount` renders it; `hydrate` adopts
 * the server's wrapper. Either way the wrapper is marked as live, so
 * `hydrateIslands` leaves it alone.
 */
export function islandWrapperElement(island: IslandElement): SinwanElement {
  const { __island, __props } = island.props;
  const attrs: Record<string, unknown> = {
    [ISLAND_ATTR]: __island.name,
    ref: (el: Element | null) => {
      if (el) markIslandHydrated(el);
    },
  };
  try {
    attrs[ISLAND_PROPS_ATTR] = islandPropsJson(__island, __props);
  } catch {
    // Props that do not serialize only matter to hydrateIslands on the server's HTML.
  }
  const root: SinwanElement = {
    tag: IslandRoot as unknown as SinwanElement["tag"],
    props: { island },
    children: [],
  };
  return { tag: __island.tag, props: { ...attrs, children: root }, children: [root] };
}
