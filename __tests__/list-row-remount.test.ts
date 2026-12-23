import { beforeEach, describe, expect, it } from "bun:test";
import { Window } from "happy-dom";
import { cc } from "../src/component/create.ts";
import { Dynamic, For, Index, Key } from "../src/component/control-flow.ts";
import { jsx } from "../src/jsx/jsx-runtime.ts";
import { nextTick, signal } from "../src/reactivity/index.ts";
import { Suspense } from "../src/react/suspense.ts";
import { mount } from "../src/renderer/mount.ts";
import type { SinwanElement } from "../src/types.ts";

let container: HTMLElement;

beforeEach(() => {
  const window = new Window({ url: "http://localhost" });
  Object.assign(globalThis, {
    window,
    document: window.document,
    Element: window.Element,
    Node: window.Node,
    Text: window.Text,
    Comment: window.Comment,
    DocumentFragment: window.DocumentFragment,
  });
  container = document.createElement("div");
  document.body.appendChild(container);
});

function rows(): string[] {
  return Array.from(container.querySelectorAll("ul > *"), (node) => `${node.tagName}:${node.textContent}`);
}

function mountList(list: typeof For | typeof Index, row: (item: unknown) => SinwanElement): () => void {
  const App = cc(() => jsx("ul", { children: jsx(list, { each: ["a", "b"], children: row }) }));
  return mount(App, container).unmount;
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Suspends until `ready` resolves, then renders `text`. */
function suspending(ready: Promise<void>, text: string) {
  let settled = false;
  void ready.then(() => {
    settled = true;
  });
  return cc(() => {
    if (!settled) throw ready;
    return jsx("b", { children: text });
  });
}

describe("blocks placed directly in a list row", () => {
  it("Dynamic swaps its tag in place in a For row", async () => {
    const tag = signal<string | null>("h1");
    const unmount = mountList(For, (item) => jsx(Dynamic, { component: tag, children: String(item) }));
    expect(rows()).toEqual(["H1:a", "H1:b"]);
    tag.value = "h2";
    await nextTick();
    expect(rows()).toEqual(["H2:a", "H2:b"]);
    tag.value = null;
    await nextTick();
    expect(rows()).toEqual([]);
    tag.value = "h3";
    await nextTick();
    expect(rows()).toEqual(["H3:a", "H3:b"]);
    unmount();
    expect(container.textContent).toBe("");
  });

  it("Dynamic swaps its tag in an Index row", async () => {
    const tag = signal("h1");
    mountList(Index, () => jsx(Dynamic, { component: tag, children: "x" }));
    tag.value = "h2";
    await nextTick();
    expect(rows()).toEqual(["H2:x", "H2:x"]);
  });

  for (const cache of [false, true]) {
    it(`Key shows its next key in a For row (cache: ${cache})`, async () => {
      const key = signal(1);
      mountList(For, (item) =>
        jsx(Key, { when: key, cache, children: (value: number) => jsx("b", { children: `${String(item)}${value}` }) }),
      );
      expect(rows()).toEqual(["B:a1", "B:b1"]);
      key.value = 2;
      await nextTick();
      expect(rows()).toEqual(["B:a2", "B:b2"]);
      key.value = 1;
      await nextTick();
      expect(rows()).toEqual(["B:a1", "B:b1"]);
    });
  }

  it("Suspense replaces its fallback in a For row", async () => {
    const Slow = suspending(wait(5), "loaded");
    mountList(For, () => jsx(Suspense, { fallback: jsx("i", { children: "wait" }), children: jsx(Slow, {}) }));
    expect(rows()).toEqual(["I:wait", "I:wait"]);
    await wait(20);
    expect(rows()).toEqual(["B:loaded", "B:loaded"]);
  });

  it("Suspense shows a delayed fallback in a For row", async () => {
    let finish = (): void => {};
    const Slow = suspending(new Promise<void>((resolve) => (finish = resolve)), "loaded");
    mountList(For, () =>
      jsx(Suspense, { fallbackDelay: 1, fallback: jsx("i", { children: "wait" }), children: jsx(Slow, {}) }),
    );
    expect(rows()).toEqual([]);
    await wait(15);
    expect(rows()).toEqual(["I:wait", "I:wait"]);
    finish();
    await wait(5);
    expect(rows()).toEqual(["B:loaded", "B:loaded"]);
  });
});
