/**
 * Server rendering and hydration fixes found while writing the agent docs
 * (2.6.1), on the production code path (no `__DEV__`, except the SW211 and
 * SW212 cases). Server renders run without a DOM (`window`/`document`
 * removed), client cases in happy-dom with the server's HTML.
 *
 *    1. Every renderer waits for `useFetch` (per component) and returns its data.
 *    2. Streams send compiled templates piece by piece.
 *    3. `renderShell`'s default boot script; `hydrate` twice returns the app.
 *    4. Islands render and hydrate on the client.
 *    5. Async content inside `Suspense` hydrates in place.
 *    6. `hydrateIslands`' missing-name warning is development-only.
 *    7. Static renderers run components under instances.
 *    8. Async components hydrate in place without `Suspense`.
 *    9. Server renders are torn down (effects stop, `onDispose` runs).
 *   10. Dynamic `htmlFor` / `defaultValue` / `defaultChecked` render once.
 *   11. `useId` is a tree position, equal on server and client.
 *   12. Sibling components get the right parent on the server.
 *   13. Concurrent server renders are isolated.
 *   14. `$` patterns in values are written literally.
 *   15. A text slot before an element's only child slot keeps both.
 *   16. Effects created while hydrating stop on `unmount()`.
 *   17. A component body runs untracked when hydrated, as when mounted.
 *   18. `isHydrationMode()` (public in `sinwan/renderer/web`) is true during a whole `hydrate`.
 */

import { afterEach, beforeEach, describe, expect, it, spyOn } from "bun:test";
import { Window } from "happy-dom";
import { cc } from "../src/component/create.ts";
import { island } from "../src/component/island.ts";
import { onDispose, onError, onHydrated, onMounted, onUnmounted } from "../src/component/lifecycle.ts";
import { inject, provide, type InjectionKey } from "../src/component/provide-inject.ts";
import { ErrorBoundary, Show, Virtual } from "../src/component/control-flow.ts";
import { Suspense } from "../src/react/suspense.ts";
import { resetDevWarnings } from "../src/dev/warn.ts";
import { useFetch } from "../src/hook/use-fetch.ts";
import { hydrate } from "../src/hydration/hydrate.ts";
import { hydrateIslands } from "../src/hydration/islands.ts";
import { jsx } from "../src/jsx/jsx-runtime.ts";
import { useId } from "../src/react/use-id.ts";
import { effect, nextTick, signal } from "../src/reactivity/index.ts";
import { mount } from "../src/renderer/mount.ts";
import { _$createTemplate } from "../src/renderer/template.ts";
import { SINWAN_SERVER_TEMPLATE } from "../src/renderer/template-identity.ts";
import type { TemplateDef } from "../src/renderer/template-protocol.ts";
import { renderNodeToHydratableString, renderToHydratableString } from "../src/server/hydration-markers.ts";
import { registerPage, renderPage, renderToHydratablePage, renderToString } from "../src/server/renderer.ts";
import { renderShell, streamShell } from "../src/server/shell.ts";
import { streamHydratableNode, streamHydratablePage, streamPage } from "../src/server/stream.ts";
import type { SinwanComponent, SinwanNode } from "../src/types.ts";

const DOM_GLOBALS = ["window", "document", "Element", "HTMLElement", "Node", "Text", "Comment", "DocumentFragment"];

/** Remove the DOM globals: server renders run as on a server. */
function serverSide(): void {
  for (const key of DOM_GLOBALS) Reflect.deleteProperty(globalThis, key);
}

function clientSide(): HTMLElement {
  const window = new Window({ url: "http://localhost" });
  Object.assign(globalThis, {
    window,
    document: window.document,
    Element: window.Element,
    HTMLElement: window.HTMLElement,
    Node: window.Node,
    Text: window.Text,
    Comment: window.Comment,
    DocumentFragment: window.DocumentFragment,
  });
  const container = document.createElement("div");
  document.body.appendChild(container);
  return container;
}

beforeEach(() => {
  Reflect.deleteProperty(globalThis, "__DEV__");
  resetDevWarnings();
});

afterEach(() => {
  Reflect.deleteProperty(globalThis, "__DEV__");
});

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** A fetch implementation answering JSON after `ms`, recording the URLs. */
function fakeFetch(urls: string[], ms = 5): typeof fetch {
  const fn = async (input: string) => {
    urls.push(String(input));
    await wait(ms);
    const id = String(input).split("/").pop();
    return Response.json({ name: `user ${id}` });
  };
  const value: unknown = fn;
  return value as typeof fetch;
}

/** A compiled template result as the compiler's code returns it on the server. */
function serverTemplate(def: TemplateDef, dynamics: unknown[]): SinwanNode {
  const result: unknown = { [SINWAN_SERVER_TEMPLATE]: true, def, dynamics };
  return result as SinwanNode;
}

/** `_$createTemplate` as compiled code calls it in the browser. */
function clientTemplate(def: TemplateDef, dynamics: unknown[]): SinwanNode {
  const result: unknown = _$createTemplate(def, dynamics);
  return result as SinwanNode;
}

async function text(stream: ReadableStream<Uint8Array>): Promise<string> {
  return new Response(stream).text();
}

describe("1. every renderer waits for useFetch", () => {
  const urls: string[] = [];
  const Profile = cc(() => {
    const { data } = useFetch("/api/users/2", { fetch: fakeFetch(urls) }).json<{ name: string }>();
    return jsx("p", { children: () => data.value?.name ?? "loading" });
  });
  const Page = cc(() => jsx("main", { children: jsx(Profile, {}) }));
  const options = { baseUrl: "http://api.test" };

  beforeEach(() => {
    serverSide();
    urls.length = 0;
  });

  it("strings, pages and streams render the data", async () => {
    registerPage("fix-1-page", Page);
    const outputs = [
      await renderToString(jsx(Page, {}), options),
      await renderToHydratableString(Page, {}, options),
      await renderNodeToHydratableString(jsx(Page, {}), options),
      await renderPage("fix-1-page", {}, options),
      await renderToHydratablePage("fix-1-page", {}, options),
      await text(streamPage(Page, {}, options)),
      await text(streamHydratablePage(Page, {}, options)),
      await text(streamHydratableNode(jsx(Page, {}), options)),
    ];
    for (const html of outputs) expect(html).toContain("user 2");
    expect(urls.every((url) => url === "http://api.test/api/users/2")).toBe(true);
  });

  it("returns the data through out, and the shell embeds it", async () => {
    const out: { fetchData?: Record<string, unknown> } = {};
    await renderToString(jsx(Page, {}), { ...options, out });
    expect(Object.keys(out.fetchData ?? {})).toEqual(["GET:/api/users/2"]);

    const shellOut: { fetchData?: Record<string, unknown> } = {};
    const html = await renderShell({ component: Page, ...options, out: shellOut, bootScript: false });
    expect(html).toContain("user 2");
    expect(html).toContain('<script id="__SINWAN_DATA__" type="application/json">{"fetchData":{"GET:/api/users/2":');
    expect(Object.keys(shellOut.fetchData ?? {})).toEqual(["GET:/api/users/2"]);
    const streamed = await text(streamShell({ component: Page, ...options, bootScript: false }));
    expect(streamed).toContain("user 2");
    expect(streamed).toContain('<script id="__SINWAN_DATA__"');
    // Nothing fetched: no data script.
    const plain = await renderShell({ component: cc(() => jsx("p", { children: "x" })), bootScript: false });
    expect(plain).not.toContain("__SINWAN_DATA__");
    expect(await renderShell({ component: Page, ...options, embedData: false, bootScript: false })).not.toContain("__SINWAN_DATA__");
  });

  it("a discarded first pass may reject: the second pass renders", async () => {
    const Flaky = cc(async () => {
      const { data } = useFetch("/api/users/4", { fetch: fakeFetch(urls) }).json<{ name: string }>();
      const name = data.value?.name;
      await wait(1);
      if (!name) throw new Error("no data yet");
      return jsx("p", { children: name });
    });
    expect(await renderToString(jsx(Flaky, {}), options)).toBe("<p>user 4</p>");
  });

  it("waits for a request that depends on another one (waterfall), and gives up after five passes", async () => {
    const Chain = cc(() => {
      const first = useFetch("/api/users/1", { fetch: fakeFetch(urls) }).json<{ name: string }>();
      const second = useFetch(`/api/users/${first.data.value ? "3" : "x"}`, { fetch: fakeFetch(urls) }).json<{ name: string }>();
      return jsx("p", { children: () => `${first.data.value?.name}|${second.data.value?.name}` });
    });
    expect(await renderToString(jsx(Chain, {}), options)).toBe("<p>user 1|user 3</p>");

    let n = 0;
    const Endless = cc(() => {
      useFetch(`/api/users/${n++}`, { fetch: fakeFetch(urls, 1) });
      return jsx("i", { children: "done" });
    });
    expect(await renderToString(jsx(Endless, {}), options)).toBe("<i>done</i>");
    expect(n).toBe(5);
  });
});

describe("2. streams send compiled templates piece by piece", () => {
  beforeEach(serverSide);

  const Slow = cc(async () => {
    await wait(40);
    return jsx("p", { children: "slow" });
  });
  const def: TemplateDef = { html: "<main><h1>Title</h1><!--s:0--><footer>end</footer></main>", slots: [{ path: [1], type: "child" }] };
  const App = cc(() => serverTemplate(def, [jsx(Slow, {})]));

  it("writes the static HTML before an async slot resolves", async () => {
    for (const stream of [streamHydratablePage(App), streamPage(App, {})]) {
      const reader = stream.getReader();
      const started = performance.now();
      const first = await reader.read();
      expect(performance.now() - started).toBeLessThan(30);
      expect(new TextDecoder().decode(first.value)).toBe("<main><h1>Title</h1>");
      let rest = "";
      for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) rest += new TextDecoder().decode(chunk.value);
      expect(rest).toContain("slow");
      expect(rest.endsWith("<footer>end</footer></main>")).toBe(true);
    }
  });

  it("streams the same bytes as the string renderers", async () => {
    const count = signal(3);
    const Inner = cc(() => serverTemplate({ html: "<b></b>", slots: [{ path: [], type: "child" }] }, [() => count.value]));
    const Page = cc(() =>
      jsx("section", {
        children: [
          serverTemplate({ html: "<p><!--s:0--> and <!--s:1--></p>", slots: [{ path: [1], type: "child" }, { path: [3], type: "child" }] }, [jsx(Inner, {}), [jsx("i", { children: "x" }), "y"]]),
          jsx(Slow, {}),
        ],
      }),
    );
    expect(await text(streamHydratablePage(Page))).toBe(await renderToHydratableString(Page));
    expect(await text(streamPage(Page, {}))).toBe(await renderToString(jsx(Page, {})));
    const List = cc(() =>
      jsx(Virtual, { each: [1, 2, 3], itemHeight: 10, height: 20, children: (n: number) => jsx("i", { children: n }) }),
    );
    expect(await text(streamHydratablePage(List))).toBe(await renderToHydratableString(List));
  });

  it("does not send half of an ErrorBoundary's content before its fallback", async () => {
    const Bad = cc(async (): Promise<never> => {
      await wait(1);
      throw new Error("db down");
    });
    const Page = cc(() =>
      jsx("div", { children: jsx(ErrorBoundary, { fallback: "failed", children: [jsx("b", { children: "first" }), jsx(Bad, {})] }) }),
    );
    expect(await text(streamHydratablePage(Page))).toBe('<div data-sinwan-id="c0"><!--sinwan-ef-->failed<!--/sinwan-e--></div>');
  });
});

describe("3. boot script and hydrating twice", () => {
  it("bootScript: true boots from the first module script; nothing without one", async () => {
    serverSide();
    const App = cc(() => jsx("p", { children: "x" }));
    const html = await renderShell({ component: App, scripts: [{ src: "/legacy.js", module: false }, "/client.js"] });
    expect(html).toContain('const m=await import("/client.js");');
    expect(await renderShell({ component: App })).not.toContain("await import");
  });

  it("hydrate on a hydrated container returns the existing app (SW211 in development)", () => {
    const container = clientSide();
    container.innerHTML = "<p>x</p>";
    const App = cc(() => jsx("p", { children: "x" }));
    const first = hydrate(App, container);
    expect(hydrate(App, container)).toBe(first);
    Reflect.set(globalThis, "__DEV__", true);
    const warn = spyOn(console, "warn").mockImplementation(() => {});
    try {
      expect(hydrate(App, container)).toBe(first);
      expect(String(warn.mock.calls[0]?.[0])).toContain("SW211");
    } finally {
      warn.mockRestore();
    }
    first.unmount();
    // Content replaced since: the old app is stale and a new one hydrates.
    container.innerHTML = "<p>x</p>";
    const again = hydrate(App, container);
    container.innerHTML = "<p>x</p>";
    expect(hydrate(App, container)).not.toBe(again);
  });
});

describe("4 and 6. islands on the client", () => {
  const Counter = cc(function Counter(props: { start: number }) {
    const count = signal(props.start);
    return jsx("button", { onclick: () => count.value++, children: () => count.value });
  });
  const CounterIsland = island(Counter, { name: "counter" });
  const Page = cc(() => jsx("main", { children: [jsx("h1", { children: "page" }), jsx(CounterIsland, { start: 5 })] }));

  it("mount renders the wrapper and the component, live", async () => {
    const container = clientSide();
    mount(Page, container);
    const wrapper = container.querySelector("[data-sinwan-island]")!;
    expect(wrapper.getAttribute("data-sinwan-island")).toBe("counter");
    expect(wrapper.getAttribute("data-sinwan-island-props")).toBe('{"start":5}');
    container.querySelector("button")!.click();
    await nextTick();
    expect(container.querySelector("button")!.textContent).toBe("6");
    // Already live: hydrateIslands leaves it alone.
    expect(hydrateIslands({ counter: Counter }, container)).toEqual([]);
  });

  it("hydrate adopts the island in place, and hydrateIslands skips it", async () => {
    serverSide();
    const html = await renderToHydratableString(Page);
    // Page "0" → the island() wrapper "0.0" → Counter "0.0.0".
    expect(html).toContain('data-sinwan-island-path="0.0.0"');
    const container = clientSide();
    container.innerHTML = html;
    const button = container.querySelector("button");
    const app = hydrate(Page, container);
    expect(container.querySelector("button")).toBe(button);
    button!.click();
    await nextTick();
    expect(button!.textContent).toBe("6");
    expect(hydrateIslands({ counter: Counter }, container)).toEqual([]);
    app.unmount();
  });

  it("hydrateIslands called twice hydrates once; a missing name is silent in production", async () => {
    serverSide();
    const html = await renderToString(jsx(CounterIsland, { start: 1 }));
    const container = clientSide();
    container.innerHTML = html + '<div data-sinwan-island="nope"></div>';
    const warn = spyOn(console, "warn").mockImplementation(() => {});
    try {
      expect(hydrateIslands({ counter: Counter }, container).length).toBe(1);
      expect(hydrateIslands({ counter: Counter }, container).length).toBe(0);
      expect(warn).not.toHaveBeenCalled();
    } finally {
      warn.mockRestore();
    }
    container.querySelector("button")!.click();
    await nextTick();
    expect(container.querySelector("button")!.textContent).toBe("2");
  });

  it("an island sees no provide() from the page, on the server and the client", async () => {
    const Key: InjectionKey<string> = Symbol("page");
    const Reader = cc(function Reader() {
      return jsx("i", { children: String(inject(Key) ?? "none") });
    });
    const ReaderIsland = island(Reader, { name: "reader" });
    const Host = cc(() => {
      provide(Key, "page value");
      return jsx("div", { children: jsx(ReaderIsland, {}) });
    });
    serverSide();
    expect(await renderToHydratableString(Host)).toContain(">none</i>");
    const container = clientSide();
    mount(Host, container);
    expect(container.textContent).toBe("none");
  });
});

describe("5 and 8. async components hydrate in place", () => {
  const def: TemplateDef = { html: "<p>loaded <!--s:0--></p>", slots: [{ path: [1], type: "child" }] };

  async function roundTrip(wrap: (child: SinwanNode) => SinwanNode, log: string[]) {
    const count = signal(1);
    const make = (build: typeof serverTemplate) => {
      const Async = cc(async () => {
        onMounted(() => log.push("mounted"));
        onHydrated(() => log.push("hydrated"));
        await wait(5);
        return build(def, [() => count.value]);
      });
      return cc(() => jsx("main", { children: wrap(jsx(Async, {})) }));
    };
    serverSide();
    const html = await renderToHydratableString(make(serverTemplate));
    expect(html).toContain("<!--sinwan-a--><p>loaded <!--sinwan-t:0-->1<!--/sinwan-t--></p><!--/sinwan-a-->");
    const container = clientSide();
    container.innerHTML = html;
    const p = container.querySelector("p");
    const app = hydrate(make(clientTemplate), container);
    return { container, p, app, count };
  }

  it("without Suspense: nodes kept, hooks after the promise, bindings live", async () => {
    const log: string[] = [];
    const { container, p, app, count } = await roundTrip((child) => child, log);
    expect(log).toEqual([]);
    await wait(15);
    expect(container.querySelector("p")).toBe(p);
    expect(log).toEqual(["mounted", "hydrated"]);
    count.value = 2;
    await nextTick();
    expect(p!.textContent).toBe("loaded 2");
    app.unmount();
  });

  it("inside Suspense: no fallback, nodes kept, no SW210", async () => {
    Reflect.set(globalThis, "__DEV__", true);
    const warn = spyOn(console, "warn").mockImplementation(() => {});
    try {
      const log: string[] = [];
      const { container, p, app } = await roundTrip((child) => jsx(Suspense, { fallback: jsx("i", { children: "wait" }), children: child }), log);
      expect(container.querySelector("i")).toBeNull();
      await wait(15);
      expect(container.querySelector("p")).toBe(p);
      expect(warn).not.toHaveBeenCalled();
      app.unmount();
    } finally {
      warn.mockRestore();
    }
  });

  it("a rejection goes to onError; HTML without markers warns SW212 in development", async () => {
    const errors: string[] = [];
    const Failing = cc(async (): Promise<never> => {
      await wait(1);
      throw new Error("late failure");
    });
    const Host = cc(() => {
      onError((error) => {
        errors.push(error.message);
        return true;
      });
      return jsx("main", { children: jsx(Failing, {}) });
    });
    const container = clientSide();
    container.innerHTML = "<main><!--sinwan-a--><!--/sinwan-a--></main>";
    const failingApp = hydrate(Host, container);
    await wait(10);
    failingApp.unmount();
    expect(errors).toEqual(["late failure"]);

    Reflect.set(globalThis, "__DEV__", true);
    const warn = spyOn(console, "warn").mockImplementation(() => {});
    try {
      const Quiet = cc(async () => jsx("b", { children: "x" }));
      const other = document.createElement("div");
      other.innerHTML = "<main><b>x</b></main>";
      hydrate(cc(() => jsx("main", { children: jsx(Quiet, {}) })), other);
      expect(String(warn.mock.calls[0]?.[0])).toContain("SW212");
      // A rejection there still reaches onError.
      const Rejecting = cc(async (): Promise<never> => {
        throw new Error("unmarked failure");
      });
      other.innerHTML = "<main></main>";
      hydrate(cc(() => {
        onError((error) => {
          errors.push(error.message);
          return true;
        });
        return jsx("main", { children: jsx(Rejecting, {}) });
      }), other);
      await wait(5);
      expect(errors).toContain("unmarked failure");
    } finally {
      warn.mockRestore();
    }
  });
});

describe("async hydration edge cases", () => {
  it("nested async content, a missing close marker, text results and errors", async () => {
    const container = clientSide();
    const error = spyOn(console, "error").mockImplementation(() => {});
    try {
      // Nested: the outer component's markers contain the inner one's.
      const Inner = cc(async () => {
        await wait(1);
        return "inner text";
      });
      const Outer = cc(async () => {
        await wait(1);
        return jsx("div", { children: jsx(Inner, {}) });
      });
      container.innerHTML = "<section><!--sinwan-a--><div><!--sinwan-a-->inner text<!--/sinwan-a--></div><!--/sinwan-a--><hr></section>";
      const div = container.querySelector("div");
      const app = hydrate(cc(() => jsx("section", { children: [jsx(Outer, {}), jsx("hr", {})] })), container);
      await wait(15);
      expect(container.querySelector("div")).toBe(div);
      expect(container.textContent).toBe("inner text");
      app.unmount();

      // No close marker (truncated HTML): the content still hydrates.
      container.innerHTML = "<p><!--sinwan-a--><b>x</b></p>";
      const b = container.querySelector("b");
      const Async = cc(async () => jsx("b", { children: "x" }));
      const second = hydrate(cc(() => jsx("p", { children: jsx(Async, {}) })), container);
      await wait(5);
      expect(container.querySelector("b")).toBe(b);
      second.unmount();

      // Resolved content that throws, with no onError: logged.
      const Thrower = cc((): never => {
        throw new Error("resolved boom");
      });
      const Breaking = cc(async () => jsx(Thrower, {}));
      container.innerHTML = "<p><!--sinwan-a--><!--/sinwan-a--></p>";
      const third = hydrate(cc(() => jsx("p", { children: jsx(Breaking, {}) })), container);
      await wait(5);
      expect(error.mock.calls.some((call) => String(call[1] ?? call[0]).includes("resolved boom"))).toBe(true);
      third.unmount();

      // Outside any component (the walker used directly): logged.
      const { hydrateNode } = await import("../src/hydration/walk.ts");
      const { DEFAULT_HYDRATION_ADAPTER } = await import("../src/hydration/markers.ts");
      container.innerHTML = "<!--sinwan-a--><!--/sinwan-a-->";
      error.mockClear();
      hydrateNode(Promise.reject(new Error("no owner")), {
        parent: container,
        current: container.firstChild,
        adapter: DEFAULT_HYDRATION_ADAPTER,
      });
      await wait(1);
      expect(String(error.mock.calls[0]?.[1])).toContain("no owner");
    } finally {
      error.mockRestore();
    }
  });

  it("an async component returning another one: markers at the same level", async () => {
    const Inner = cc(async () => {
      await wait(1);
      return "inner text";
    });
    const Wrapper = cc(async () => jsx(Inner, {}));
    const App = cc(() => jsx("p", { children: [jsx(Wrapper, {}), "!"] }));
    serverSide();
    const html = await renderToHydratableString(App);
    expect(html).toContain("<!--sinwan-a--><!--sinwan-a-->inner text<!--/sinwan-a--><!--/sinwan-a-->!");
    const container = clientSide();
    container.innerHTML = html;
    const app = hydrate(App, container);
    await wait(15);
    expect(container.textContent).toBe("inner text!");
    app.unmount();
  });

  it("an island whose props do not serialize still renders on the client", () => {
    const container = clientSide();
    const Big = island(cc(function Big(props: { n: bigint }) {
      return jsx("b", { children: String(props.n) });
    }), { name: "big" });
    mount(cc(() => jsx(Big, { n: 1n })), container);
    expect(container.textContent).toBe("1");
    expect(container.querySelector("[data-sinwan-island]")!.hasAttribute("data-sinwan-island-props")).toBe(false);
  });
});

describe("7. static renderers run components under instances", () => {
  beforeEach(serverSide);

  it("onMounted, provide/inject and useId work in renderToString, renderPage and streamPage", async () => {
    const Key: InjectionKey<string> = Symbol("ctx");
    const Child = cc(() => {
      onMounted(() => {});
      const id = useId();
      return jsx("label", { for: id, children: String(inject(Key)) });
    });
    const Page = cc(() => {
      provide(Key, "provided");
      return jsx("div", { children: jsx(Child, {}) });
    });
    registerPage("fix-7-page", Page);
    const expected = '<div><label for=":t0.0-0:">provided</label></div>';
    expect(await renderPage("fix-7-page", {})).toBe(expected);
    expect(await text(streamPage(Page, {}))).toBe(expected);
    expect(await renderToString(jsx(Page, {}))).toBe('<div><label for=":t0.0.0-0:">provided</label></div>');
  });
});

describe("9. server renders are torn down", () => {
  beforeEach(serverSide);

  it("effects stop and onDispose runs after the render; onUnmounted does not", async () => {
    const shared = signal(0);
    const log: string[] = [];
    const Comp = cc(() => {
      effect(() => {
        log.push(`effect ${shared.value}`);
      });
      onDispose(() => log.push("dispose"));
      onUnmounted(() => log.push("unmounted"));
      return jsx("p", { children: "x" });
    });
    await renderToHydratableString(Comp);
    await renderToString(jsx(Comp, {}));
    await text(streamHydratablePage(Comp));
    log.push("--");
    shared.value = 1;
    await nextTick();
    expect(log).toEqual(["effect 0", "dispose", "effect 0", "dispose", "effect 0", "dispose", "--"]);
  });

  it("a cancelled stream tears the render down", async () => {
    let disposed = 0;
    const Slow = cc(async () => {
      onDispose(() => disposed++);
      await wait(10);
      return jsx("p", { children: "late" });
    });
    const stream = streamHydratablePage(cc(() => jsx("main", { children: jsx(Slow, {}) })));
    const reader = stream.getReader();
    await reader.read();
    await reader.cancel();
    await wait(20);
    expect(disposed).toBe(1);
  });
});

describe("10, 14 and 15. compiled template attributes and slots", () => {
  beforeEach(serverSide);

  it("htmlFor, defaultValue and defaultChecked fill their placeholder", async () => {
    const def: TemplateDef = {
      html: '<form><label for=""></label><input value="" /><input type="checkbox" checked="" /></form>',
      slots: [
        { path: [0], type: "attr", name: "htmlFor" },
        { path: [1], type: "attr", name: "defaultValue" },
        { path: [2], type: "attr", name: "defaultChecked" },
      ],
    };
    expect(await renderToString(serverTemplate(def, ["q", "Ada", true]))).toBe(
      '<form><label for="q"></label><input value="Ada" /><input type="checkbox" checked /></form>',
    );
  });

  it("writes $ patterns literally", async () => {
    const def: TemplateDef = {
      html: '<p title=""><!--s:0--> end</p>',
      slots: [{ path: [], type: "attr", name: "title" }, { path: [0], type: "child" }],
    };
    expect(await renderToHydratableString(cc(() => serverTemplate(def, ["costs $' now", "price $& and $` here"])))).toBe(
      '<p title="costs $&#x27; now">price $&amp; and $` here end</p>',
    );
  });

  it("a text slot before an element's only child slot keeps both", async () => {
    // <div>Hi {a}<p>{b}</p></div>
    const def: TemplateDef = { html: "<div>Hi <!--s:0--><p></p></div>", slots: [{ path: [1], type: "child" }, { path: [2], type: "child" }] };
    expect(await renderToString(serverTemplate(def, ["Ada", "Bob"]))).toBe("<div>Hi Ada<p>Bob</p></div>");
  });
});

describe("11. useId is the same on the server and the client", () => {
  it("whatever the server rendered before, and inside an ErrorBoundary", async () => {
    const ids: string[] = [];
    const Field = cc(() => {
      const id = useId();
      ids.push(id);
      return jsx("label", { for: id, children: "f" });
    });
    const App = cc(() => jsx("div", { children: [jsx(Field, {}), jsx(ErrorBoundary, { fallback: "x", children: jsx(Field, {}) })] }));
    serverSide();
    await renderToHydratableString(App);
    await renderToHydratableString(App);
    const html = await renderToHydratableString(App);
    const server = ids.splice(0);
    expect(server.slice(0, 2)).toEqual(server.slice(4, 6));
    const container = clientSide();
    container.innerHTML = html;
    hydrate(App, container).unmount();
    expect(ids).toEqual(server.slice(4, 6));
  });
});

describe("12 and 13. parents and isolation on the server", () => {
  beforeEach(serverSide);
  const Key: InjectionKey<string> = Symbol("value");
  const Reader = cc(() => jsx("b", { children: String(inject(Key)) }));
  const Shadow = cc(() => {
    provide(Key, "sibling");
    return jsx("i", { children: "s" });
  });
  const Page = (value: string, slow: boolean): SinwanComponent =>
    cc(() => {
      provide(Key, value);
      const Slow = cc(async () => {
        if (slow) await wait(5);
        return jsx("s", { children: "slow" });
      });
      return jsx("div", { children: [jsx(Shadow, {}), jsx(Slow, {}), jsx(Reader, {})] });
    });

  it("a sibling's provide() does not reach the next sibling", async () => {
    expect(await renderToHydratableString(Page("parent", false))).toContain(">parent</b>");
  });

  it("two renders at the same time keep their own context and fetch data", async () => {
    const [a, b] = await Promise.all([
      renderToHydratableString(Page("request A", true)),
      renderToHydratableString(Page("request B", false)),
    ]);
    expect(a).toContain(">request A</b>");
    expect(b).toContain(">request B</b>");

    const urls: string[] = [];
    const User = cc((props: { id: string }) => {
      const { data } = useFetch(`/api/users/${props.id}`, { fetch: fakeFetch(urls, Number(props.id)) }).json<{ name: string }>();
      return jsx("p", { children: () => data.value?.name ?? "" });
    });
    const outA: { fetchData?: Record<string, unknown> } = {};
    const outB: { fetchData?: Record<string, unknown> } = {};
    const [htmlA, htmlB] = await Promise.all([
      renderToHydratableString(User, { id: "8" }, { baseUrl: "http://a.test", out: outA }),
      renderToHydratableString(User, { id: "1" }, { baseUrl: "http://b.test", out: outB }),
    ]);
    expect(htmlA).toContain("user 8");
    expect(htmlB).toContain("user 1");
    expect(Object.keys(outA.fetchData ?? {})).toEqual(["GET:/api/users/8"]);
    expect(Object.keys(outB.fetchData ?? {})).toEqual(["GET:/api/users/1"]);
    expect(urls.sort()).toEqual(["http://a.test/api/users/8", "http://b.test/api/users/1"]);
  });
});

describe("16. effects created while hydrating stop on unmount", () => {
  it("in the root and in children", async () => {
    const container = clientSide();
    const shared = signal(0);
    let runs = 0;
    const Child = cc(() => {
      effect(() => {
        void shared.value;
        runs++;
      });
      return jsx("i", { children: "c" });
    });
    const App = cc(() => {
      effect(() => {
        void shared.value;
        runs++;
      });
      return jsx("p", { children: jsx(Child, {}) });
    });
    container.innerHTML = "<p><i>c</i></p>";
    hydrate(App, container).unmount();
    runs = 0;
    shared.value = 1;
    await nextTick();
    expect(runs).toBe(0);
  });
});

describe("17. a component body runs untracked when hydrated, as when mounted", () => {
  it("a signal read in the body does not render the block again", async () => {
    const trigger = signal(0);
    let bodies = 0;
    const Child = cc(() => {
      bodies++;
      void trigger.value; // a one-time read: the body runs once
      return jsx("span", { children: "ok" });
    });
    const App = cc(() =>
      jsx("div", {
        children: [
          jsx(ErrorBoundary, { fallback: "caught", children: jsx(Child, {}) }),
          jsx(Show, { when: true, children: jsx(Child, {}) }),
        ],
      }),
    );

    const container = clientSide();
    const mounted = mount(App, container);
    trigger.value = 1;
    await nextTick();
    expect(bodies).toBe(2);
    const mountedHtml = container.innerHTML;
    mounted.unmount();

    serverSide();
    const html = await renderToHydratableString(App);
    const target = clientSide();
    target.innerHTML = html;
    bodies = 0;
    const span = target.querySelector("span");
    const hydrated = hydrate(App, target);
    trigger.value = 2;
    await nextTick();
    expect(bodies).toBe(2);
    expect(target.querySelector("span")).toBe(span);
    expect(target.textContent).toBe(mountedHtml.replace(/<[^>]*>/g, ""));
    hydrated.unmount();
  });
});

describe("18. isHydrationMode is public and true during a whole hydrate", () => {
  it("a component can tell it is hydrating (setup included), not when mounted", async () => {
    const { isHydrationMode } = await import("../src/renderer/web.ts");
    const seen: boolean[] = [];
    const App = cc(() => {
      seen.push(isHydrationMode());
      return jsx("p", { children: "x" });
    });
    serverSide();
    const html = await renderToHydratableString(App);
    const container = clientSide();
    container.innerHTML = html;
    hydrate(App, container);
    mount(App, document.createElement("div"));
    expect(seen).toEqual([false, true, false]);
    expect(isHydrationMode()).toBe(false);
  });
});
