import type { ReactNode } from "./_types/core.ts";
import type { SinwanNode } from "../types.ts";
import type {
  PipeableStream,
  NodeJS_WritableStream,
  RenderToPipeableStreamOptions,
} from "./_types/server.ts";
import { bootstrapHtml, startShellStream } from "./_internal/shell.ts";

/**
 * React-compatible `renderToPipeableStream` — `[SERVER]`.
 *
 * Starts rendering right away (like React). `onShellReady` fires when the
 * shell has rendered — everything before the first `<Suspense>` boundary,
 * or the whole page without one — so the usual pattern works:
 * `onShellReady() { res.setHeader(…); pipe(res); }`. If the render fails
 * before that, `onShellError` then `onError` are called and nothing is
 * written. `pipe(destination)` writes what is ready and the rest as it
 * comes, then the bootstrap tags, ends the destination and calls
 * `onAllReady`. Errors after the shell call `onError` (the destination is
 * left open). `abort()` stops the render and ends the destination.
 *
 * SSR: server-only.
 *
 * @example
 * ```ts
 * import { renderToPipeableStream } from "sinwan/react";
 * import { createServer } from "node:http";
 *
 * createServer((_, res) => {
 *   const { pipe } = renderToPipeableStream(<App />, {
 *     onShellReady() {
 *       res.setHeader("content-type", "text/html");
 *       pipe(res);
 *     },
 *   });
 * }).listen(3000);
 * ```
 */
export function renderToPipeableStream(
  node: ReactNode,
  options: RenderToPipeableStreamOptions = {},
): PipeableStream {
  const render = startShellStream(node as SinwanNode, {
    identifierPrefix: options.identifierPrefix,
  });
  let aborted = false;
  let piping = false;

  render.shell.then(
    () => {
      if (!aborted) options.onShellReady?.();
    },
    (error: unknown) => {
      if (aborted) return;
      options.onShellError?.(error);
      options.onError?.(error);
    },
  );

  const pump = async (destination: NodeJS_WritableStream) => {
    const encoder = new TextEncoder();
    try {
      for (;;) {
        const chunk = await render.next();
        if (aborted) return;
        if (!chunk) break;
        destination.write(chunk);
      }
      const bootstrap = bootstrapHtml(options);
      if (bootstrap) destination.write(encoder.encode(bootstrap));
      destination.end();
      options.onAllReady?.();
    } catch (error) {
      // Before the shell, the shell callbacks above reported it.
      if (!aborted && render.shellReady()) options.onError?.(error);
    }
  };

  let target: NodeJS_WritableStream | null = null;
  return {
    pipe<W extends NodeJS_WritableStream>(destination: W): W {
      if (!piping) {
        piping = true;
        target = destination;
        void pump(destination);
      }
      return destination;
    },
    abort(reason?: unknown) {
      if (aborted) return;
      aborted = true;
      render.cancel(reason);
      try {
        target?.end();
      } catch {
        /* the destination may already be closed */
      }
    },
  };
}
