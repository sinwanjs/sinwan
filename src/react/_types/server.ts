/**
 * Server (SSR) result shapes — React compatible.
 */

import type { LateOptions } from "../../server/late.ts";

export interface RenderToReadableStreamOptions {
  identifierPrefix?: string;
  namespaceURI?: string;
  nonce?: string;
  bootstrapScriptContent?: string;
  bootstrapScripts?: ReadonlyArray<string | BootstrapScript>;
  bootstrapModules?: ReadonlyArray<string | BootstrapScript>;
  progressiveChunkSize?: number;
  signal?: AbortSignal;
  onError?: (error: unknown) => string | void | undefined;
  onPostpone?: (reason: string) => void;
  formState?: unknown;
  /**
   * Send the content of a `<Suspense>` that is not ready after the page, in
   * the same response: its fallback stands there until then. Not in React,
   * which always does it; off by default. The nonce is `nonce`, unless one is
   * given here.
   */
  late?: boolean | LateOptions;
}

export interface BootstrapScript {
  src: string;
  integrity?: string;
  crossOrigin?: string;
}

export interface RenderToPipeableStreamOptions extends Omit<
  RenderToReadableStreamOptions,
  "signal"
> {
  onShellReady?: () => void;
  onShellError?: (error: unknown) => void;
  onAllReady?: () => void;
}

export interface PipeableStream {
  pipe<W extends NodeJS_WritableStream>(destination: W): W;
  abort(reason?: unknown): void;
}

/**
 * Minimal `node:stream`-shaped writable surface declared locally so we don't
 * import `node:stream` types unconditionally (Bun ships a compatible shim).
 */
export interface NodeJS_WritableStream {
  write(chunk: string | Uint8Array): boolean;
  end(): void;
  on(event: string, listener: (...args: any[]) => void): unknown;
}

export interface ResumeOptions extends RenderToReadableStreamOptions {}
export interface ResumeToPipeableStreamOptions extends RenderToPipeableStreamOptions {}
