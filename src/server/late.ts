/**
 * SinwanJS Server — late parts.
 *
 * With the `late` option of the streams, the content of every `<Suspense>` is
 * rendered beside the page. What is ready in time stands in the page; for the
 * rest the fallback is sent, and the content follows in the same response, at
 * the end of the document, where a small script puts it in its place.
 */

import type { SinwanElement, SinwanNode } from "../types.ts";
import { HEAD_ELEMENT_ATTR } from "../common/element-markers.ts";
import { escapeHtml } from "../common/escaper.ts";
import {
  createPartScope,
  nextPartPath,
  type ComponentInstance,
} from "../component/instance.ts";
import { resolveFallbackDelay } from "../control-flow/shared/resolveFallbackDelay.ts";
import type { FetchCacheEntry } from "../event/ssr-context.ts";
import {
  LATE_DATA_ATTR,
  LATE_LIMIT_ATTR,
  LATE_SCRIPT,
  LATE_TEMPLATE_ATTR,
  LATE_WRAPPER_ATTR,
  isLateRedirect,
} from "../hydration/late-script.ts";
import { latePartId, lateWithMarkers } from "../hydration/markers.ts";
import type { ServerRender } from "./component.ts";
import { createMarkerCounters, type HydrationMarkerCounters } from "./hydration-markers.ts";

/** What a part that failed does instead of being rendered by the browser. */
export interface LateAnswer {
  /** An address of this site that starts with one `/`, or a full one with `http` or `https`. Anything else counts as a failure. */
  readonly redirect: string;
}

/** Options of late parts: slow `<Suspense>` content is sent after the page. */
export interface LateOptions {
  /** Longest wait for one part, in ms. Then the browser renders it itself. Default 10,000. */
  readonly timeout?: number;
  /** Nonce for the script tags. Not needed for a policy that allows `LATE_SCRIPT_HASH`. */
  readonly nonce?: string;
  /**
   * A part failed or took too long. Default: `console.error`. The browser never
   * gets the reason, only an answer given here.
   */
  readonly onError?: (error: unknown) => LateAnswer | void;
}

/** A piece of HTML, or something whose place is only known when it is sent. */
export type StreamChunk = string | HeadPiece | LatePart;

/** A head element of a late part (`<title>`, `<meta>`…). */
interface HeadPiece {
  readonly head: string;
  readonly id: string;
}

type PartState = "running" | "ready" | "failed" | "stopped";

/** The content of one `<Suspense>`. */
interface LatePart {
  readonly id: string;
  /** Its position in the tree of `useId`. */
  readonly path: string;
  /** The foreign element the content stands in, which its template needs too. */
  readonly namespace: ForeignNamespace;
  readonly hydratable: boolean;
  readonly content: StreamChunk[];
  readonly fetches: UsedFetches;
  readonly hints: Map<string, string> | undefined;
  readonly inner: LatePart[];
  readonly settled: Promise<void>;
  fallback: StreamChunk[];
  state: PartState;
  error: unknown;
  redirect: string | undefined;
  stop(): void;
}

export type ForeignNamespace = "svg" | "math" | null;

/** Where a stream is, as far as late parts need to know. */
export interface LateScope {
  owner: ComponentInstance;
  render: ServerRender;
  markers: HydrationMarkerCounters | null;
  write: (chunk: StreamChunk) => void;
  part?: LatePart;
  namespace?: ForeignNamespace;
}

/** Stream `node` into a scope. */
type Draw<S> = (node: SinwanNode, scope: S) => Promise<void>;

type LateData = Record<string, Record<string, FetchCacheEntry>>;

/**
 * Where chunks are written to: what they add to the head and to the data
 * beside the HTML. The browser shows the first `<title>`, so that of a part
 * goes in front of the page's; the late script does the same.
 */
export interface LateTarget {
  /** The document's head, when it is not sent yet. */
  head: string[] | null;
  data: LateData;
  /** This is the page itself and nothing is sent yet: a part that wants to redirect throws its error. */
  unsent?: boolean;
}

/** The late parts of one render. */
export interface LateParts {
  /** The render of what stands outside the parts. */
  readonly render: ServerRender;
  readonly nonce: string | undefined;
  /** Start the content of a `<Suspense>`, wait as long as it may hold up the page, and write it. */
  place<S extends LateScope>(element: SinwanElement, scope: S, draw: Draw<S>): Promise<void>;
  /** The HTML of chunks, as things stand now. Parts that are not ready follow in `rest`. */
  html(chunks: readonly StreamChunk[], target: LateTarget): string;
  /** The script that puts the parts in their place, when one is still to come. */
  script(): string;
  /** Write the parts that were not ready, each as soon as it is. `withData: false` leaves their `useFetch` answers out. */
  rest(write: (html: string) => void, withData?: boolean): Promise<void>;
  /** Stop the parts among chunks that are not written after all. */
  drop(chunks: readonly StreamChunk[]): void;
  /** Stop everything that still runs. */
  stop(): void;
}

/** Thrown into the render of a part that was stopped. */
class PartStopped extends Error {}

/** The answers of `useFetch` one part has read, on top of those the whole render has. */
class UsedFetches extends Map<string, FetchCacheEntry> {
  constructor(private readonly all: Map<string, FetchCacheEntry>) {
    super();
  }
  override has(key: string): boolean {
    return this.all.has(key);
  }
  override get(key: string): FetchCacheEntry | undefined {
    const entry = this.all.get(key);
    if (entry) super.set(key, entry);
    return entry;
  }
  override set(key: string, entry: FetchCacheEntry): this {
    this.all.set(key, entry);
    return super.set(key, entry);
  }
}

const DEFAULT_TIMEOUT = 10_000;
const MAX_TIMER = 2_147_483_647;
/** How much longer than the server the browser waits, for a connection that broke. */
const BROWSER_GRACE = 5_000;

function reportError(error: unknown): void {
  console.error("[Sinwan] A late part failed, the browser renders it:", error);
}

/** `AbortSignal` that also aborts with `parent`; `release` forgets the parent. */
function childSignal(parent: AbortSignal | undefined): { controller: AbortController; release: () => void } {
  const controller = new AbortController();
  const follow = () => controller.abort(parent?.reason);
  if (parent?.aborted) follow();
  else parent?.addEventListener("abort", follow, { once: true });
  return { controller, release: () => parent?.removeEventListener("abort", follow) };
}

/** Fulfils when `work` does, or after `ms`; without `ms`, after the work that is ready right now. */
function within(work: Promise<void>, ms: number): Promise<void> {
  return new Promise((resolve) => {
    if (ms <= 0 && typeof setImmediate === "function") {
      setImmediate(resolve);
      void work.then(resolve);
      return;
    }
    const timer = setTimeout(resolve, ms);
    void work.then(() => {
      clearTimeout(timer);
      resolve();
    });
  });
}

/** The foreign element that is open after `html`, when `before` was open in front of it. */
export function namespaceAfter(before: ForeignNamespace, html: string): ForeignNamespace {
  const open: ForeignNamespace[] = [before];
  for (const [, close, name] of html.matchAll(/<(\/?)(svg|math|foreignObject)\b/gi)) {
    if (close) open.pop();
    else open.push(elementNamespace(name ?? "") ?? null);
  }
  return open.at(-1) ?? null;
}

/** The namespace the children of `tag` are in, `undefined` when it is the same as around it. */
export function elementNamespace(tag: string): ForeignNamespace | undefined {
  const name = tag.toLowerCase();
  if (name === "svg" || name === "math") return name;
  return name === "foreignobject" ? null : undefined;
}

/** `html`, an element, with the attribute that tells which part's head element it is. */
function markHead(html: string, id: string): string {
  return html.replace(/^<[^\s>]+/, (tag) => `${tag} ${HEAD_ELEMENT_ATTR}="${id}"`);
}

/** JSON that cannot end the `<script>` it stands in. */
export function escapeJsonForScript(json: string): string {
  return json
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

export function nonceAttribute(nonce: string | undefined): string {
  return nonce ? ` nonce="${escapeHtml(nonce)}"` : "";
}

export function createLateParts(whole: ServerRender, given: true | LateOptions): LateParts {
  const options = given === true ? {} : given;
  const timeout = options.timeout ?? DEFAULT_TIMEOUT;
  const startedAt = Date.now();
  const answers = whole.ssr.fetchCache;
  const life = childSignal(whole.ssr.signal);
  const outside: LatePart[] = [];
  /** Parts whose fallback was sent. */
  const waiting = new Set<LatePart>();
  let arrived: LatePart[] = [];
  let wake: (() => void) | undefined;
  let stopped = false;

  const render: ServerRender = {
    ...whole,
    ssr: {
      ...whole.ssr,
      fetchCache: new UsedFetches(answers),
      runningFetches: new Map(),
      signal: life.controller.signal,
    },
    ensureRunning() {
      if (stopped) throw new PartStopped();
    },
  };

  function answerTo(error: unknown): string | undefined {
    try {
      const answer = options.onError ? options.onError(error) : reportError(error);
      if (!answer) return undefined;
      if (isLateRedirect(answer.redirect)) return answer.redirect;
      reportError(new TypeError(`onError gave an address that is not allowed: ${answer.redirect}`));
    } catch (failure) {
      reportError(failure);
    }
    return undefined;
  }

  function start<S extends LateScope>(node: SinwanNode, scope: S, draw: Draw<S>): LatePart {
    const path = nextPartPath(scope.owner);
    const { controller, release } = childSignal(scope.render.ssr.signal);
    const fetches = new UsedFetches(answers);
    const hints = scope.render.ssr.hints && new Map<string, string>();
    const { promise: settled, resolve: settle } = Promise.withResolvers<void>();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const end = (state: PartState) => {
      part.state = state;
      clearTimeout(timer);
      release();
      if (state !== "ready") {
        controller.abort();
        for (const inner of part.inner) inner.stop();
      }
      settle();
    };
    const fail = (error: unknown) => {
      if (part.state !== "running") return;
      part.error = error;
      part.redirect = answerTo(error);
      end("failed");
    };
    const ensureRunning = () => {
      if (part.state !== "running") throw new PartStopped();
    };
    const part: LatePart = {
      id: latePartId(whole.identifierPrefix, path),
      path,
      namespace: scope.namespace ?? null,
      hydratable: scope.markers !== null,
      content: [],
      fetches,
      hints,
      inner: [],
      settled,
      fallback: [],
      state: "running",
      error: undefined,
      redirect: undefined,
      stop() {
        if (part.state === "running") end("stopped");
        else for (const inner of part.inner) inner.stop();
      },
    };
    (scope.part?.inner ?? outside).push(part);

    if (timeout <= MAX_TIMER) {
      timer = setTimeout(
        () => fail(new Error(`A late part took longer than ${timeout} ms.`)),
        timeout,
      );
    }
    void draw(node, {
      ...scope,
      owner: createPartScope(scope.owner, path),
      render: {
        ...scope.render,
        ssr: { ...scope.render.ssr, fetchCache: fetches, hints, signal: controller.signal },
        head: null,
        ensureRunning,
      },
      markers: scope.markers && createMarkerCounters(),
      part,
      write(chunk) {
        ensureRunning();
        part.content.push(chunk);
      },
    }).then(() => {
      if (part.state === "running") end("ready");
    }, fail);
    return part;
  }

  function html(chunks: readonly StreamChunk[], target: LateTarget): string {
    let out = "";
    for (const chunk of chunks) {
      if (typeof chunk === "string") out += chunk;
      else if ("head" in chunk) {
        if (!target.head) out += chunk.head;
        else if (target.unsent && chunk.head.startsWith("<title")) {
          target.head.unshift(markHead(chunk.head, chunk.id));
        } else target.head.push(markHead(chunk.head, chunk.id));
      } else out += partHtml(chunk, target);
    }
    return out;
  }

  function partHtml(part: LatePart, target: LateTarget): string {
    if (part.state === "ready") {
      addData(part, target);
      if (target.head && part.hints) target.head.push(...part.hints.values());
      const content = html(part.content, target);
      return part.hydratable ? lateWithMarkers(content, part.id, "ready") : content;
    }
    if (part.redirect !== undefined && target.unsent) throw part.error;
    const fallback = html(part.fallback, target);
    if (part.state === "failed" && part.redirect === undefined) {
      return lateWithMarkers(fallback, part.id, "missing");
    }
    waiting.add(part);
    void part.settled.then(() => {
      arrived.push(part);
      wake?.();
    });
    return lateWithMarkers(fallback, part.id, "waiting");
  }

  function addData(part: LatePart, target: LateTarget): void {
    if (part.hydratable && part.fetches.size) target.data[part.id] = Object.fromEntries(part.fetches);
  }

  /** A part that was not ready: its template, its data, and the comment that says it is complete. */
  function closing(part: LatePart, withData: boolean): string {
    const { id, namespace } = part;
    const data = (value: object) =>
      `<script type="application/json" ${LATE_DATA_ATTR}="${id}">${escapeJsonForScript(JSON.stringify(value))}</script>`;
    if (part.redirect !== undefined) {
      return `${data({ redirect: part.redirect })}<!--sinwan-late-go:${id}-->`;
    }
    if (part.state !== "ready") return `<!--sinwan-late-x:${id}-->`;
    const target: LateTarget = { head: [], data: {} };
    addData(part, target);
    const content = html(part.content, target);
    const hints = [...(part.hints?.values() ?? [])].map((hint) => markHead(hint, `${id}:hint`));
    const inside = namespace
      ? `<${namespace} ${LATE_WRAPPER_ATTR}>${content}</${namespace}>`
      : content;
    return (
      `<template ${LATE_TEMPLATE_ATTR}="${id}">${hints.join("")}${target.head?.join("")}${inside}</template>` +
      (withData && Object.keys(target.data).length ? data({ lateData: target.data }) : "") +
      `<!--sinwan-late:${id}-->`
    );
  }

  return {
    render,
    nonce: options.nonce,

    async place(element, scope, draw) {
      const { children, fallback, fallbackDelay } = element.props as {
        children?: SinwanNode;
        fallback?: SinwanNode;
        fallbackDelay?: unknown;
      };
      const part = start(children, scope, draw);
      await within(part.settled, startedAt + resolveFallbackDelay(fallbackDelay) - Date.now());
      if (part.state !== "ready") {
        try {
          await draw(fallback, {
            ...scope,
            owner: createPartScope(scope.owner, `${part.path}.F`),
            write: (chunk) => part.fallback.push(chunk),
          });
        } catch (error) {
          part.stop();
          throw error;
        }
      }
      scope.write(part);
    },

    html,

    script() {
      if (waiting.size === 0) return "";
      const limit = timeout + BROWSER_GRACE;
      const attr = limit <= MAX_TIMER ? ` ${LATE_LIMIT_ATTR}="${limit}"` : "";
      return `<script${attr}${nonceAttribute(options.nonce)}>${LATE_SCRIPT}</script>`;
    },

    async rest(write, withData = true) {
      while (waiting.size > 0) {
        if (arrived.length === 0) await new Promise<void>((resolve) => (wake = resolve));
        const ready = arrived;
        arrived = [];
        let out = "";
        for (const part of ready) {
          waiting.delete(part);
          out += closing(part, withData);
          if (part.redirect === undefined) continue;
          write(out);
          return;
        }
        write(out);
      }
    },

    drop(chunks) {
      for (const chunk of chunks) {
        if (typeof chunk === "object" && "stop" in chunk) chunk.stop();
      }
    },

    stop() {
      stopped = true;
      for (const part of outside) part.stop();
      life.controller.abort();
      life.release();
    },
  };
}
