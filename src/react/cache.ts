import { getSSRContext } from "../event/ssr-context.ts";
import { isServer } from "./_internal/is-server.ts";

interface CacheEntry {
  value: unknown;
  isError: boolean;
}

interface CacheNode {
  children: Map<unknown, CacheNode>;
  entry?: CacheEntry;
}

function getEntry(node: CacheNode, args: unknown[]): CacheEntry | undefined {
  let current: CacheNode = node;
  for (const arg of args) {
    const next = current.children.get(arg);
    if (!next) return undefined;
    current = next;
  }
  return current.entry;
}

function setEntry(node: CacheNode, args: unknown[], entry: CacheEntry): void {
  let current: CacheNode = node;
  for (const arg of args) {
    let next = current.children.get(arg);
    if (!next) {
      next = { children: new Map() };
      current.children.set(arg, next);
    }
    current = next;
  }
  current.entry = entry;
}

/**
 * React-compatible `cache(fn)` — `[SHARED]`.
 *
 * Returns a memoized version of `fn` with the same type signature: called
 * again with the same arguments (`Object.is`, one by one), it returns the
 * first result, or throws the first error, without calling `fn`. Each
 * `cache(fn)` call makes an independent cache.
 *
 * Where the cache lives:
 * - **On the server**, one cache per render (request), like React's: calls
 *   made while a component sets up (in the body, before the first `await`)
 *   share it; it is dropped with the render, so one user's data never
 *   reaches another request. Outside a render, `fn` is called every time and
 *   nothing is cached (as React does outside components).
 * - **In the browser**, one cache for the page, kept until the page closes.
 *
 * @example
 * ```ts
 * import { cache } from "sinwan/react";
 *
 * const getUser = cache(async (id: string) => fetchUser(id));
 * ```
 */
export function cache<F extends (...args: any[]) => any>(fn: F): F {
  const pageRoot: CacheNode = { children: new Map() };
  const key = {};

  function rootFor(): CacheNode | null {
    if (!isServer()) return pageRoot;
    const caches = getSSRContext()?.caches;
    if (!caches) return null;
    let root = caches.get(key) as CacheNode | undefined;
    if (!root) {
      root = { children: new Map() };
      caches.set(key, root);
    }
    return root;
  }

  const cached = function (
    this: ThisParameterType<F>,
    ...args: Parameters<F>
  ): ReturnType<F> {
    const root = rootFor();
    if (!root) return fn.apply(this, args);
    const entry = getEntry(root, args);

    if (entry) {
      if (entry.isError) throw entry.value;
      return entry.value as ReturnType<F>;
    }

    try {
      const result = fn.apply(this, args);
      setEntry(root, args, { value: result, isError: false });
      return result;
    } catch (error) {
      setEntry(root, args, { value: error, isError: true });
      throw error;
    }
  };
  return cached as F;
}
