import { getSSRContext } from "../event/ssr-context.ts";

/**
 * React-compatible `cacheSignal()` — `[SHARED]`.
 *
 * The `AbortSignal` of the current server render, so work started during
 * the render can be cancelled with the request.
 *
 * - In the browser: always `null`.
 * - On the server: the `signal` given to the render (`renderToReadableStream`,
 *   `prerender`, `renderToPipeableStream`, or any server renderer's `signal`
 *   option), while a component sets up; else `null`. Each render has its own,
 *   so concurrent requests never see each other's. Call it in the component
 *   body, before the first `await` (like `useFetch`).
 *
 * @example
 * ```ts
 * import { cacheSignal } from "sinwan/react";
 *
 * async function Report() {
 *   const signal = cacheSignal();
 *   const res = await fetch(url, { signal: signal ?? undefined });
 *   return <pre>{await res.text()}</pre>;
 * }
 * ```
 */
export function cacheSignal(): AbortSignal | null {
  return getSSRContext()?.signal ?? null;
}
