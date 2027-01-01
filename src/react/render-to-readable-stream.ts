import type { ReactNode } from "./_types/core.ts";
import type { SinwanNode } from "../types.ts";
import type { RenderToReadableStreamOptions } from "./_types/server.ts";
import { startShellStream } from "./_internal/shell.ts";

export interface ReactReadableStream extends ReadableStream<Uint8Array> {
  allReady: Promise<void>;
}

/**
 * React-compatible `renderToReadableStream` — `[SERVER]` (Bun-first).
 *
 * Renders hydratable HTML as a web `ReadableStream`. The returned promise
 * fulfils when the **shell** has rendered — everything before the first
 * `<Suspense>` boundary, or the whole page without one (with `late`:
 * everything outside the parts that come later) — and rejects (after
 * `onError`) if the render fails before that, so the server can still answer
 * with an error page. Later errors call `onError` and error the stream.
 * Bootstrap tags are appended after the content. `allReady` fulfils when
 * everything has been rendered (rejects with a later error). `options.signal` aborts the render and is
 * what `cacheSignal()` returns inside it.
 *
 * SSR: server-only. Bun-native (`ReadableStream`); Node 18+ compatible.
 *
 * @example
 * ```ts
 * import { renderToReadableStream } from "sinwan/react";
 *
 * const stream = await renderToReadableStream(<App />, {
 *   bootstrapModules: ["/client.js"],
 * });
 * return new Response(stream, { headers: { "content-type": "text/html" } });
 * ```
 */
export async function renderToReadableStream(
  node: ReactNode,
  options: RenderToReadableStreamOptions = {},
): Promise<ReactReadableStream> {
  const render = startShellStream(node as SinwanNode, options);

  const abort = () => render.cancel(options.signal?.reason);
  if (options.signal?.aborted) abort();
  options.signal?.addEventListener("abort", abort);
  const detach = () => options.signal?.removeEventListener("abort", abort);

  try {
    await render.shell;
  } catch (error) {
    detach();
    options.onError?.(error);
    throw error;
  }

  // Everything has been rendered (whether or not it has been read yet).
  const allReady = render.done;

  const stream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const chunk = await render.next();
        if (chunk) {
          controller.enqueue(chunk);
          return;
        }
        controller.close();
        detach();
      } catch (error) {
        detach();
        options.onError?.(error);
        controller.error(error);
      }
    },
    cancel(reason) {
      detach();
      render.cancel(reason);
    },
  }) as ReactReadableStream;

  stream.allReady = allReady;
  return stream;
}
