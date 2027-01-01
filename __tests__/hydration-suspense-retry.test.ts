import { beforeEach, describe, expect, test } from "bun:test";
import { Window } from "happy-dom";
import { Suspense } from "../src/component/control-flow.ts";
import { inject, provide } from "../src/component/index.ts";
import { hydrate } from "../src/hydration/hydrate.ts";
import { jsx } from "../src/jsx/jsx-runtime.ts";
import { nextTick, signal } from "../src/reactivity/index.ts";
import { use } from "../src/react/use.ts";
import { renderToHydratableString } from "../src/server/hydration-markers.ts";
import type { SinwanNode } from "../src/types.ts";

/** A promise that is resolved by hand. */
function later<T>() {
  let resolve: (value: T) => void = () => {};
  const promise = new Promise<T>((done) => (resolve = done));
  return { promise, resolve };
}

const settle = () => Bun.sleep(5);

let container: HTMLElement;
beforeEach(() => {
  const win = new Window({ url: "http://localhost" });
  Reflect.set(win, "SyntaxError", SyntaxError);
  Reflect.set(globalThis, "window", win);
  Reflect.set(globalThis, "document", win.document);
  container = document.createElement("div");
  document.body.append(container);
});

async function serverHtml(App: () => SinwanNode): Promise<string> {
  const win = globalThis.window;
  Reflect.deleteProperty(globalThis, "window");
  try {
    return await renderToHydratableString(App);
  } finally {
    Reflect.set(globalThis, "window", win);
  }
}

describe("a hydrated <Suspense> that loads again", () => {
  for (const fallbackDelay of [0, 1]) {
    test(`keeps provided values, in its content and its fallback (delay ${fallbackDelay})`, async () => {
      const first = later<string>();
      const second = later<string>();
      let inBrowser = false;
      const Wait = () => jsx("i", { children: ["wait ", inject("who", "nobody")] });
      const Child = () => {
        const who = inject("who", "nobody");
        const text = inBrowser ? use(first.promise) + use(second.promise) : "server";
        return jsx("b", { children: [text, " ", who] });
      };
      const App = () => {
        provide("who", "Mona");
        return jsx("div", {
          children: jsx(Suspense, { fallback: jsx(Wait, {}), fallbackDelay, children: jsx(Child, {}) }),
        });
      };
      container.innerHTML = await serverHtml(App);
      inBrowser = true;
      hydrate(App, container);
      first.resolve("a");
      await settle();
      expect(container.textContent).toBe("wait Mona");
      second.resolve("b");
      await settle();
      expect(container.textContent).toBe("ab Mona");
    });
  }

  test("draws SVG content as SVG", async () => {
    const ready = later<number>();
    let inBrowser = false;
    const Dot = () => jsx("circle", { r: inBrowser ? use(ready.promise) : 1 });
    const App = () => jsx("svg", { children: jsx(Suspense, { fallback: jsx("g", {}), children: jsx(Dot, {}) }) });
    container.innerHTML = await serverHtml(App);
    inBrowser = true;
    hydrate(App, container);
    ready.resolve(2);
    await settle();
    expect(container.querySelector("circle")?.namespaceURI).toBe("http://www.w3.org/2000/svg");
  });
});

describe("a hydrated <Suspense>", () => {
  test("keeps its elements when a signal in its content changes", async () => {
    const count = signal(1);
    const App = () =>
      jsx(Suspense, {
        fallback: jsx("i", {}),
        children: jsx("p", { children: [jsx("input", {}), () => count.value] }),
      });
    container.innerHTML = await serverHtml(App);
    const input = container.querySelector("input");
    hydrate(App, container);
    count.value = 2;
    await nextTick();
    expect(container.textContent).toBe("2");
    expect(container.querySelector("input")).toBe(input);
  });
});
