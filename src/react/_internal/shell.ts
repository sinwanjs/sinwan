/**
 * Shared by the React-style stream renderers (`renderToReadableStream`,
 * `renderToPipeableStream`, `prerender`): a hydratable stream started at
 * call time, its "shell" (React's name for what is outside every
 * `<Suspense>` boundary), and the bootstrap tags.
 */

import { escapeHtml } from "../../common/escaper.ts";
import { streamHydratableNode } from "../../server/stream.ts";
import type { SinwanNode } from "../../types.ts";
import type { BootstrapScript, RenderToReadableStreamOptions } from "../_types/server.ts";

/** The options both stream renderers hand on. */
type ShellStreamOptions = Pick<
  RenderToReadableStreamOptions,
  | "identifierPrefix"
  | "signal"
  | "late"
  | "nonce"
  | "bootstrapScriptContent"
  | "bootstrapScripts"
  | "bootstrapModules"
>;

/** A hydratable render read as it is produced. */
export interface ShellStream {
  /**
   * Fulfils when the shell has rendered: the stream reached its first
   * `<Suspense>` boundary, or ended without one. With `late`, when everything
   * outside the late parts has rendered. Rejects with the render's error if it
   * fails before that.
   */
  shell: Promise<void>;
  /** Whether the shell has rendered. */
  shellReady(): boolean;
  /** Fulfils when the whole render has been produced; rejects with its error. */
  done: Promise<void>;
  /** The next chunk, `null` at the end; throws the render's error. */
  next(): Promise<Uint8Array | null>;
  /** Stop the render (the stream ends early). */
  cancel(reason?: unknown): void;
}

/**
 * Start rendering `node` now; chunks are kept until read. The bootstrap tags
 * come after the content, in front of the late parts.
 */
export function startShellStream(
  node: SinwanNode,
  options: ShellStreamOptions,
): ShellStream {
  const chunks: Uint8Array[] = [];
  let finished = false;
  let failure: { error: unknown } | null = null;
  let ready = false;
  let waiter: (() => void) | null = null;
  let resolveShell!: () => void;
  let rejectShell!: (error: unknown) => void;
  const shell = new Promise<void>((resolve, reject) => {
    resolveShell = resolve;
    rejectShell = reject;
  });
  // A caller that only reads chunks still sees the error there.
  shell.catch(() => {});
  let resolveDone!: () => void;
  let rejectDone!: (error: unknown) => void;
  const done = new Promise<void>((resolve, reject) => {
    resolveDone = resolve;
    rejectDone = reject;
  });
  done.catch(() => {});

  const markReady = () => {
    if (ready) return;
    ready = true;
    resolveShell();
  };
  const wake = () => {
    const resume = waiter;
    waiter = null;
    resume?.();
  };

  const { identifierPrefix, signal, nonce } = options;
  const late = options.late && { nonce, ...(options.late === true ? {} : options.late) };
  const reader = streamHydratableNode(
    node,
    { identifierPrefix, signal, late },
    {
      onBoundary: late ? undefined : markReady,
      afterPage() {
        markReady();
        return bootstrapHtml(options);
      },
    },
  ).getReader();

  void (async () => {
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value);
        wake();
      }
      finished = true;
      markReady();
      resolveDone();
    } catch (error) {
      failure = { error };
      if (!ready) rejectShell(error);
      rejectDone(error);
    }
    wake();
  })();

  return {
    shell,
    shellReady: () => ready,
    done,
    async next() {
      for (;;) {
        const chunk = chunks.shift();
        if (chunk) return chunk;
        if (failure) throw failure.error;
        if (finished) return null;
        await new Promise<void>((resume) => (waiter = resume));
      }
    },
    cancel(reason) {
      void reader.cancel(reason);
    },
  };
}

/**
 * Bootstrap tags written after the content: the inline script, then
 * `bootstrapScripts` (async classic scripts), then `bootstrapModules` (async
 * with `late`: they would wait for the last part otherwise).
 * The inline content has `<script`/`</script` escaped (as React does) so it
 * cannot end its tag; attribute values are HTML-escaped.
 */
export function bootstrapHtml(options: {
  bootstrapScriptContent?: string;
  bootstrapScripts?: ReadonlyArray<string | BootstrapScript>;
  bootstrapModules?: ReadonlyArray<string | BootstrapScript>;
  nonce?: string;
  late?: RenderToReadableStreamOptions["late"];
}): string {
  const nonce = options.nonce ? ` nonce="${escapeHtml(options.nonce)}"` : "";
  const parts: string[] = [];
  if (options.bootstrapScriptContent !== undefined) {
    parts.push(`<script${nonce}>${escapeScriptContent(options.bootstrapScriptContent)}</script>`);
  }
  for (const script of options.bootstrapScripts ?? []) parts.push(scriptTag(script, nonce, "classic"));
  const kind = options.late ? "async module" : "module";
  for (const script of options.bootstrapModules ?? []) parts.push(scriptTag(script, nonce, kind));
  return parts.join("");
}

/** `<script` and `</script` (any case) with the `s` written as a `s` escape. */
export function escapeScriptContent(content: string): string {
  return content.replace(
    /(<\/|<)(s)(cript)/gi,
    (_match, prefix: string, s: string, rest: string) =>
      `${prefix}${s === "s" ? "\\u0073" : "\\u0053"}${rest}`,
  );
}

function scriptTag(
  script: string | BootstrapScript,
  nonce: string,
  kind: "classic" | "module" | "async module",
): string {
  const src = typeof script === "string" ? script : script.src;
  const integrity =
    typeof script === "object" && script.integrity ? ` integrity="${escapeHtml(script.integrity)}"` : "";
  const crossOrigin =
    typeof script === "object" && script.crossOrigin ? ` crossorigin="${escapeHtml(script.crossOrigin)}"` : "";
  const type = kind === "classic" ? "" : ` type="module"`;
  const async = kind === "module" ? "" : ` async=""`;
  return `<script src="${escapeHtml(src)}"${type}${nonce}${integrity}${crossOrigin}${async}></script>`;
}
