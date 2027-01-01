/**
 * SinwanJS Server — component runner shared by every server renderer.
 *
 * One `ServerRender` per call (`renderToString`, `renderToHydratableString`,
 * the streams, the shell): its own request context (useFetch cache, pending
 * requests, base URL) and its root instances. Request state is installed in
 * the global slots only while a component's setup runs (synchronously), so
 * renders that run at the same time never see each other's state, and the
 * parent of a component is passed down explicitly instead of read from the
 * current instance (which a sibling may still hold across an `await`).
 */

import type { SinwanComponent } from "../types.ts";
import {
  createComponentInstance,
  fireUnmountedHooks,
  restoreEffectScope,
  runComponentSetup,
  setCurrentInstance,
  startTreeIds,
  type ComponentInstance,
} from "../component/instance.ts";
import { HEAD_ELEMENT_ATTR, HEAD_ELEMENT_PROP } from "../common/element-markers.ts";
import { isThenable, whenSettled } from "../component/suspend.ts";
import {
  createSSRContext,
  setSSRContext,
  type SSRContext,
} from "../event/ssr-context.ts";

/** Options every server renderer accepts. */
export interface ServerRenderOptions {
  /** Prefix for `useId` values (pass the same to `hydrate`). */
  identifierPrefix?: string;
  /** Origin for relative `useFetch` URLs on the server (`"http://localhost:3000"`). */
  baseUrl?: string;
  /**
   * Receives the `useFetch` results when the render ends: `"METHOD:url"` →
   * `{ data, statusCode, error }` (`FetchCacheEntry`); with `hoistHead`, also
   * `head`, the HTML of the head elements.
   */
  out?: { fetchData?: Record<string, unknown>; head?: string };
  /**
   * Move `<title>`, `<meta>`, stylesheet `<link precedence>`, `<script async>`
   * and `<style precedence>` out of the body: their HTML goes to `out.head`
   * (for the document's `<head>`), marked so hydration finds them there.
   * `renderShell` turns it on.
   */
  hoistHead?: boolean;
  /**
   * The request's abort signal: `cacheSignal()` (`sinwan/react`) returns it
   * during the render, so work started by components can be cancelled.
   */
  signal?: AbortSignal;
}

export interface ServerRender {
  /** The request context: `useFetch` cache, pending requests, base URL. */
  ssr: SSRContext;
  identifierPrefix: string;
  out: ServerRenderOptions["out"];
  /** Root instances, torn down when the render ends. */
  roots: ComponentInstance[];
  /** Head elements collected out of the body (`hoistHead`), else `null`. */
  head: string[] | null;
  /** Throws once the render, or the late part it belongs to, was stopped. */
  ensureRunning?: () => void;
}

/** How many times a component is set up again while its `useFetch` calls start new requests. */
const MAX_FETCH_PASSES = 5;

/** How many times a component that keeps suspending (throwing promises) is set up again. */
const MAX_SUSPENSE_PASSES = 50;

export function createServerRender(options?: ServerRenderOptions): ServerRender {
  const ssr = createSSRContext();
  if (options?.baseUrl) ssr.baseUrl = options.baseUrl;
  if (options?.signal) ssr.signal = options.signal;
  if (options?.hoistHead) ssr.hints = new Map();
  return {
    ssr,
    identifierPrefix: options?.identifierPrefix ?? "",
    out: options?.out,
    roots: [],
    head: options?.hoistHead ? [] : null,
  };
}

function serverHost(): null {
  return null;
}

/** A hidden root instance for renders of a node tree (not of one component). */
export function createServerHost(render: ServerRender): ComponentInstance {
  serverHost();
  const host = createComponentInstance(
    serverHost as unknown as SinwanComponent<any>,
    {},
    null,
  );
  startTreeIds(host);
  host.identifierPrefix = render.identifierPrefix;
  render.roots.push(host);
  return host;
}

/**
 * Run a component's setup on the server under a new instance whose parent is
 * `owner` (`null`: the render's root component). If the setup starts
 * `useFetch` requests, they are awaited and the setup runs again with their
 * results in the cache, so the returned result renders the data. A setup that
 * throws a promise (it suspended: `lazy`, `use(promise)`) runs again once the
 * promise settles; `suspended` then tells the hydratable renderers to mark
 * its HTML (`suspendedWithMarkers`).
 * `isolated`: the instance does not inherit the owner's `provide` values.
 */
export async function runServerComponent(
  component: SinwanComponent<any>,
  props: Record<string, unknown>,
  owner: ComponentInstance | null,
  render: ServerRender,
  options?: { isolated?: boolean },
): Promise<{ instance: ComponentInstance; result: unknown; suspended: boolean }> {
  let idPath: string | undefined;
  let suspended = false;
  let suspensions = 0;
  for (let pass = 1; ; pass++) {
    render.ensureRunning?.();
    const instance = createComponentInstance(component, props, owner, idPath);
    idPath = instance.idPath;
    // An island is its own app: it sees no provide() from the page.
    if (options?.isolated) instance.provides = Object.create(null);
    if (owner) {
      owner.children.push(instance);
    } else {
      startTreeIds(instance);
      instance.identifierPrefix = render.identifierPrefix;
      render.roots.push(instance);
    }

    const pending = render.ssr.pendingFetches;
    const before = pending.size;
    let result: unknown;
    try {
      result = runSetup(instance, render.ssr, () => component(props));
    } catch (err) {
      if (!isThenable(err) || ++suspensions > MAX_SUSPENSE_PASSES) throw err;
      // Suspended: wait for the promise, then set the component up again
      // (`lazy` renders its module, `use` returns the value or throws).
      suspended = true;
      pass--;
      await whenSettled(err);
      disposeServerInstance(instance, render);
      continue;
    }
    if (pending.size === before || pass >= MAX_FETCH_PASSES) {
      return { instance, result, suspended };
    }

    // Discard this pass: the next one renders with the fetched data. An
    // async result of this pass may reject meanwhile (it had no data).
    if (result instanceof Promise) result.catch(ignoreRejection);
    await Promise.allSettled([...pending].slice(before));
    disposeServerInstance(instance, render);
  }
}

function ignoreRejection(): void {}

/** Run `fn` as the setup of `instance`, with the request context installed meanwhile. */
function runSetup<T>(instance: ComponentInstance, ssr: SSRContext, fn: () => T): T {
  const prevInstance = setCurrentInstance(instance);
  const prevSSR = setSSRContext(ssr);
  try {
    const { result, prevScope } = runComponentSetup(instance, fn);
    restoreEffectScope(prevScope);
    return result;
  } finally {
    setSSRContext(prevSSR);
    setCurrentInstance(prevInstance);
  }
}

/** Dispose an instance (effects, `onDispose`) and forget it. */
function disposeServerInstance(instance: ComponentInstance, render: ServerRender): void {
  fireUnmountedHooks(instance);
  const index = render.roots.indexOf(instance);
  if (index !== -1) render.roots.splice(index, 1);
}

/** The HTML of the head elements and resource hints a `hoistHead` render has collected. */
export function collectedHead(render: ServerRender): string {
  const hints = render.ssr.hints ? [...render.ssr.hints.values()].join("") : "";
  return hints + (render.head ?? []).join("");
}

/**
 * End a render: hand the `useFetch` results to `out`, then tear the tree down
 * (effects stop, `onDispose` runs; `onUnmounted` does not, nothing was mounted).
 */
export function finishServerRender(render: ServerRender): void {
  if (render.out && render.ssr.fetchCache.size) {
    render.out.fetchData = Object.fromEntries(render.ssr.fetchCache);
  }
  if (render.out && render.head) render.out.head = collectedHead(render);
  const roots = render.roots.splice(0);
  for (const root of roots) fireUnmountedHooks(root);
}

/**
 * Write a rendered intrinsic element, or move it to the render's head list
 * (a head element during a `hoistHead` render, marked with `data-sinwan-head`).
 */
export function placeElement(
  render: ServerRender,
  props: Record<string, unknown>,
  tag: string,
  attrs: string,
  inner: string | null,
): string {
  if (render.head && props[HEAD_ELEMENT_PROP] === true) {
    const marked = `${attrs} ${HEAD_ELEMENT_ATTR}=""`;
    render.head.push(inner === null ? `<${tag}${marked}>` : `<${tag}${marked}>${inner}</${tag}>`);
    return "";
  }
  return inner === null ? `<${tag}${attrs}>` : `<${tag}${attrs}>${inner}</${tag}>`;
}
