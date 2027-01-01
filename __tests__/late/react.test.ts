import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { renderToPipeableStream, renderToReadableStream } from "../../src/react/index.ts";
import { jsx } from "../../src/jsx/jsx-runtime.ts";
import { Suspense } from "../../src/component/control-flow.ts";
import type { RenderToReadableStreamOptions } from "../../src/react/_types/server.ts";
import type { SinwanComponent, SinwanNode } from "../../src/types.ts";
import { LATE_SCRIPT } from "../../src/hydration/late-script.ts";
import { follow, gate, settle } from "./browser.ts";

const { window: win, document: doc } = globalThis;
beforeEach(() => {
  Reflect.deleteProperty(globalThis, "window");
  Reflect.deleteProperty(globalThis, "document");
});
afterEach(() => {
  if (win) Reflect.set(globalThis, "window", win);
  if (doc) Reflect.set(globalThis, "document", doc);
});

const wait = (slow: Promise<SinwanNode>) => jsx((async () => await slow) as unknown as SinwanComponent, {});
const later = (slow: Promise<SinwanNode>) => jsx(Suspense, { fallback: "…", children: wait(slow) });
const options: RenderToReadableStreamOptions = {
  late: true,
  nonce: "n1",
  bootstrapScripts: ["/old.js"],
  bootstrapModules: ["/client.js"],
};
const read = (html: string) => html.replace(LATE_SCRIPT, "LATE");
const FIRST =
  `<main><!--sinwan-l:0.0.S0-->…<!--/sinwan-l:0.0.S0--><i>end</i></main>` +
  `<script data-sinwan-limit="15000" nonce="n1">LATE</script>` +
  `<script src="/old.js" nonce="n1" async=""></script>` +
  `<script src="/client.js" type="module" nonce="n1" async=""></script>`;
const LAST = `<template data-sinwan-late="0.0.S0"><!--sinwan-a-->done<!--/sinwan-a--></template><!--sinwan-late:0.0.S0-->`;

describe("late parts in the React renderers", () => {
  test("renderToReadableStream: the shell is what stands outside the parts, allReady their end", async () => {
    const [outside, part] = [gate<SinwanNode>(), gate<SinwanNode>()];
    const started = renderToReadableStream(
      jsx("main", { children: [later(part.passed), wait(outside.passed)] }),
      options,
    );
    let shell = false;
    void started.then(() => (shell = true));
    await settle(8);
    expect(shell).toBe(false);
    outside.open(jsx("i", { children: "end" }));
    const stream = await started;
    let all = false;
    void stream.allReady.then(() => (all = true));
    const page = follow(stream);
    await settle(8);
    const first = read(await page.next()).replace(/<!--\/?sinwan-a-->| data-sinwan-id="c0"/g, "");
    expect(first).toBe(FIRST);
    expect(all).toBe(false);
    part.open("done");
    await page.done;
    expect(await page.next()).toBe(LAST);
    expect(all).toBe(true);
  });

  test("a nonce of its own, and an error outside the parts", async () => {
    const part = gate<SinwanNode>();
    const stream = await renderToReadableStream(later(part.passed), { ...options, late: { nonce: "n2" } });
    part.open("done");
    expect(await new Response(stream).text()).toContain(`<script data-sinwan-limit="15000" nonce="n2">`);
    const errors: unknown[] = [];
    const Broken = (() => {
      throw new Error("page");
    }) as SinwanComponent;
    const broken = renderToReadableStream(
      jsx("main", { children: [later(new Promise(() => {})), jsx(Broken, {})] }),
      { late: true, onError: (error) => void errors.push(error) },
    );
    await expect(broken).rejects.toThrow("page");
    expect(errors).toHaveLength(1);
  });

  test("renderToPipeableStream", async () => {
    const part = gate<SinwanNode>();
    const log: string[] = [];
    const chunks: Uint8Array[] = [];
    const { pipe } = renderToPipeableStream(
      jsx("main", { children: [later(part.passed), jsx("i", { children: "end" })] }),
      {
        ...options,
        onShellReady: () => void log.push("shell"),
        onAllReady: () => void log.push("all"),
      },
    );
    pipe({
      write(chunk) {
        chunks.push(typeof chunk === "string" ? new TextEncoder().encode(chunk) : chunk);
        return true;
      },
      end: () => void log.push("end"),
      on: () => undefined,
    });
    const text = async () => read(await new Blob(chunks as BlobPart[]).text());
    await settle(12);
    expect(log).toEqual(["shell"]);
    expect(await text()).toBe(FIRST);
    part.open("done");
    await settle(8);
    expect(await text()).toBe(FIRST + LAST);
    expect(log).toEqual(["shell", "end", "all"]);
  });
});
