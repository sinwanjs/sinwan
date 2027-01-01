import { beforeEach, expect, test } from "bun:test";
import { Window } from "happy-dom";
import { Show } from "../src/component/control-flow.ts";
import { hydrate } from "../src/hydration/hydrate.ts";
import { jsx } from "../src/jsx/jsx-runtime.ts";
import { signal } from "../src/reactivity/index.ts";
import { renderToHydratableString } from "../src/server/hydration-markers.ts";
import type { SinwanComponent } from "../src/types.ts";

let container: HTMLElement;
beforeEach(() => {
  const win = new Window({ url: "http://localhost" });
  Reflect.set(win, "SyntaxError", SyntaxError);
  Reflect.set(globalThis, "window", win);
  Reflect.set(globalThis, "document", win.document);
  container = document.createElement("div");
  document.body.append(container);
});

test("an async component that is removed before it is hydrated leaves nothing behind", async () => {
  const on = signal(true);
  let ready: (value: undefined) => void = () => {};
  let slow: Promise<undefined> = Promise.resolve(undefined);
  const Late = (async () => {
    await slow;
    return jsx("b", { children: "server" });
  }) as unknown as SinwanComponent;
  const App = () => jsx(Show, { when: on, children: ["a", jsx(Late, {})] });

  const win = globalThis.window;
  Reflect.deleteProperty(globalThis, "window");
  const html = await renderToHydratableString(App).finally(() => Reflect.set(globalThis, "window", win));
  container.innerHTML = html;
  slow = new Promise((resolve) => (ready = resolve));
  hydrate(App, container);
  expect(container.textContent).toBe("aserver");

  on.value = false;
  await Bun.sleep(1);
  expect(container.textContent).toBe("");
  ready(undefined);
  await Bun.sleep(1);
  expect(container.textContent).toBe("");
});
