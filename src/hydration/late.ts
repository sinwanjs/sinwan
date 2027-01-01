/// <reference lib="dom" />

/**
 * SinwanJS Hydration — late parts that arrive while the page runs.
 *
 * The script the server writes (`late-script.ts`) keeps a store on the window.
 * Hydration leaves a function there for each part it waits for.
 */

import type { FetchCacheEntry } from "../event/ssr-context.ts";

export interface LateStore {
  /** Called once with the content of the part, or with nothing when it does not come. */
  readonly wait: Map<string, (content?: DocumentFragment) => void>;
  /** The `useFetch` answers of each part that has arrived. */
  readonly data: Record<string, Record<string, FetchCacheEntry>>;
  /** No part comes any more: the document ended, or the connection broke. */
  readonly over: boolean;
  /** Replace what stands after the comment `open` with `content`; its head elements go to the `<head>`. */
  put(open: Comment, content: DocumentFragment): void;
}

const LATE_STORE_KEY = Symbol.for("sinwan.late");

/** The store of the page, `undefined` when the server had nothing to send later. */
export function lateStore(): LateStore | undefined {
  if (typeof window === "undefined") return undefined;
  const store: LateStore | undefined = Reflect.get(window, LATE_STORE_KEY);
  return store;
}
