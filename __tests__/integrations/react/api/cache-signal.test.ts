/**
 * `cacheSignal`: the abort signal of the current server render, per request
 * (it lives in the render's request context, 2.6.1).
 */

import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { cacheSignal } from "../../../../src/react/cache-signal.ts";
import { renderToReadableStream } from "../../../../src/react/render-to-readable-stream.ts";
import { prerender } from "../../../../src/react/prerender.ts";
import { renderToString } from "../../../../src/server/renderer.ts";
import { createSSRContext, withSSRContext } from "../../../../src/event/ssr-context.ts";
import { jsx } from "../../../../src/jsx/jsx-runtime.ts";

const DOM_KEYS = ["window", "document"] as const;
let saved: Record<string, unknown> = {};

function serverSide(): void {
  saved = {};
  for (const key of DOM_KEYS) {
    saved[key] = Reflect.get(globalThis, key);
    Reflect.deleteProperty(globalThis, key);
  }
}

function restore(): void {
  for (const key of DOM_KEYS) {
    if (saved[key] !== undefined) Reflect.set(globalThis, key, saved[key]);
  }
}

const text = (stream: ReadableStream<Uint8Array>) => new Response(stream).text();
const strip = (html: string) => html.replace(/<!--[^>]*-->/g, "").replace(/ data-sinwan-id="c\d+"/g, "");

describe("cacheSignal — browser", () => {
  it("returns null on the client", () => {
    expect(cacheSignal()).toBeNull();
  });
});

describe("cacheSignal — server", () => {
  beforeEach(serverSide);
  afterEach(restore);

  it("returns null outside a render", () => {
    expect(cacheSignal()).toBeNull();
  });

  it("returns the request context's signal, else null", () => {
    const controller = new AbortController();
    const context = createSSRContext();
    context.signal = controller.signal;
    expect(withSSRContext(context, () => cacheSignal())).toBe(controller.signal);
    expect(withSSRContext(createSSRContext(), () => cacheSignal())).toBeNull();
  });

  it("is the signal given to renderToReadableStream, during setup", async () => {
    const controller = new AbortController();
    const seen: { signal: AbortSignal | null } = { signal: null };
    const Probe = () => {
      seen.signal = cacheSignal();
      return jsx("p", { children: "x" });
    };
    await text(await renderToReadableStream(jsx(Probe, {}), { signal: controller.signal }));
    expect(seen.signal).toBe(controller.signal);
  });

  it("is the signal given to prerender, and to the native renderers' option", async () => {
    const controller = new AbortController();
    const seen: Array<AbortSignal | null> = [];
    const Probe = () => {
      seen.push(cacheSignal());
      return jsx("p", { children: "x" });
    };
    await prerender(jsx(Probe, {}), { signal: controller.signal });
    await renderToString(jsx(Probe, {}), { signal: controller.signal });
    await renderToString(jsx(Probe, {}));
    expect(seen).toEqual([controller.signal, controller.signal, null]);
  });

  it("never mixes up renders that run at the same time", async () => {
    const first = new AbortController();
    const second = new AbortController();
    const Slow = async (props: { label: string; delay: number }) => {
      // Read in the body, before the first await (the render's context).
      const signal = cacheSignal();
      await new Promise((resolve) => setTimeout(resolve, props.delay));
      const owner = signal === first.signal ? "first" : signal === second.signal ? "second" : "none";
      return jsx("p", { children: `${props.label}:${owner}` });
    };
    const [a, b] = await Promise.all([
      renderToReadableStream(jsx(Slow, { label: "a", delay: 20 }), { signal: first.signal }),
      renderToReadableStream(jsx(Slow, { label: "b", delay: 5 }), { signal: second.signal }),
    ]);
    expect(strip(await text(a))).toBe("<p>a:first</p>");
    expect(strip(await text(b))).toBe("<p>b:second</p>");
  });
});
