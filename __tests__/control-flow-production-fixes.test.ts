/**
 * Control-flow fixes found while writing the agent docs (2.6.1). Each case
 * runs without `__DEV__` (the production code path) unless it tests a
 * development warning.
 *
 *   1. Suspense: two instances of one async component get their own result.
 *   2. Suspense: a rejected async component is reported once (onError or a
 *      log), never an unhandled rejection, and the fallback is replaced.
 *   3. Switch: a wrapper component returning `<Match>` in JSX form works.
 *   4. ErrorBoundary: a closer boundary beats an ancestor's `onError`.
 *   5. ErrorBoundary: an error it catches is not logged as unhandled.
 *   6. Virtual: `index()` follows kept rows; hydrated rows use the client's
 *      row identity.
 *   7. SW201 also covers number and string `when` values.
 */

import { afterEach, beforeEach, describe, expect, it, spyOn } from "bun:test";
import { Window } from "happy-dom";
import { cc } from "../src/component/create.ts";
import { onError } from "../src/component/lifecycle.ts";
import {
  ErrorBoundary,
  Key,
  Match,
  Show,
  Switch,
  Virtual,
} from "../src/component/control-flow.ts";
import { Suspense } from "../src/react/suspense.ts";
import { hasActiveErrorBoundary } from "../src/control-flow/components/error-boundary/stack.ts";
import { resetDevWarnings } from "../src/dev/warn.ts";
import { hydrate } from "../src/hydration/hydrate.ts";
import { jsx } from "../src/jsx/jsx-runtime.ts";
import { nextTick, signal } from "../src/reactivity/index.ts";
import { mount } from "../src/renderer/mount.ts";
import { renderToHydratableString } from "../src/server/hydration-markers.ts";
import { renderToString } from "../src/server/renderer.ts";
import { setGlobals } from "./support/globals.ts";

let container: HTMLElement;
let restoreGlobals: () => void = () => {};

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function setDev(value: boolean | undefined): void {
  if (value === undefined) Reflect.deleteProperty(globalThis, "__DEV__");
  else Reflect.set(globalThis, "__DEV__", value);
}

function texts(selector: string): string[] {
  return [...container.querySelectorAll(selector)].map((element) => element.textContent ?? "");
}

beforeEach(() => {
  const window = new Window({ url: "http://localhost" });
  restoreGlobals = setGlobals({
    window,
    document: window.document,
    Element: window.Element,
    HTMLElement: window.HTMLElement,
    Node: window.Node,
    Text: window.Text,
    Comment: window.Comment,
    DocumentFragment: window.DocumentFragment,
    Event: window.Event,
  });
  setDev(undefined);
  resetDevWarnings();
  container = document.createElement("div");
  document.body.appendChild(container);
});

afterEach(() => {
  container.remove();
  setDev(undefined);
  restoreGlobals();
});

describe("1. Suspense caches async results per instance", () => {
  it("renders each instance's own result", async () => {
    const UserCard = cc<{ id: number }>(async (props) => {
      const id = props.id;
      await wait(2);
      return jsx("p", { children: `user ${id}` });
    });
    const app = mount(
      cc(() =>
        jsx(Suspense, {
          fallback: "loading",
          children: [jsx(UserCard, { id: 1 }), jsx(UserCard, { id: 2 })],
        }),
      ),
      container,
    );
    expect(container.textContent).toBe("loading");
    await wait(30);
    expect(texts("p")).toEqual(["user 1", "user 2"]);
    app.unmount();
  });
});

describe("2. Suspense with a rejected async component", () => {
  it("reports it once to onError, keeps the other content and runs setup once", async () => {
    const caught: string[] = [];
    let setups = 0;
    const Failing = cc(async () => {
      setups++;
      await wait(2);
      throw new Error("load failed");
    });
    const Ok = cc(async () => {
      await wait(4);
      return jsx("b", { children: "ok" });
    });
    const app = mount(
      cc(() => {
        onError((err) => caught.push(err.message));
        return jsx(Suspense, {
          fallback: "loading",
          children: [jsx(Failing, {}), jsx(Ok, {})],
        });
      }),
      container,
    );
    await wait(40);
    expect(caught).toEqual(["load failed"]);
    expect(container.textContent).toBe("ok");
    expect(setups).toBe(1);
    app.unmount();
  });

  it("is logged, not an unhandled rejection, when nothing handles it", async () => {
    const error = spyOn(console, "error").mockImplementation(() => {});
    try {
      const Failing = cc(() => Promise.reject("plain reason"));
      const app = mount(
        cc(() => jsx(Suspense, { fallback: "…", children: jsx(Failing, {}) })),
        container,
      );
      await wait(20);
      expect(String(error.mock.calls[0]?.[0])).toContain("[Sinwan] Unhandled component error:");
      expect(container.textContent).toBe("");
      app.unmount();
    } finally {
      error.mockRestore();
    }
  });
});

describe("3. Switch with a Match wrapper written in JSX", () => {
  const ok = signal(true);
  let wrapperSetups = 0;
  const Wrapper = cc(() => {
    wrapperSetups++;
    return jsx(Match, { when: () => ok.value, children: jsx("p", { children: "wrapped" }) });
  });
  const App = cc(() =>
    jsx(Switch, { fallback: jsx("i", { children: "fallback" }), children: [jsx(Wrapper, {})] }),
  );

  it("renders the Match, follows its condition and sets the wrapper up once (client)", async () => {
    ok.value = true;
    wrapperSetups = 0;
    const app = mount(App, container);
    expect(container.textContent).toBe("wrapped");
    ok.value = false;
    await nextTick();
    expect(container.textContent).toBe("fallback");
    ok.value = true;
    await nextTick();
    expect(container.textContent).toBe("wrapped");
    expect(wrapperSetups).toBe(1);
    app.unmount();
  });

  it("falls back on the server when the wrapped Match is false", async () => {
    ok.value = false;
    expect(await renderToString(jsx(App, {}))).toBe("<i>fallback</i>");
    ok.value = true;
    expect(await renderToHydratableString(App)).toContain("wrapped");
  });
});

describe("4 and 5. ErrorBoundary precedence", () => {
  const Boom = cc(() => {
    throw new Error("boom");
  });

  it("a closer boundary beats an ancestor's onError, without a log", () => {
    const error = spyOn(console, "error").mockImplementation(() => {});
    const caught: string[] = [];
    try {
      const app = mount(
        cc(() => {
          onError((err) => caught.push(err.message));
          return jsx(ErrorBoundary, {
            fallback: (err: Error) => jsx("i", { children: `boundary ${err.message}` }),
            children: jsx(Boom, {}),
          });
        }),
        container,
      );
      expect(container.textContent).toBe("boundary boom");
      expect(caught).toEqual([]);
      expect(error).not.toHaveBeenCalled();
      app.unmount();
    } finally {
      error.mockRestore();
    }
  });

  it("no boundary is active outside a boundary's render", () => {
    expect(hasActiveErrorBoundary()).toBe(false);
  });

  it("an onError inside the boundary is closer and wins", () => {
    const caught: string[] = [];
    const Inner = cc(() => {
      onError((err) => caught.push(err.message));
      return jsx(Boom, {});
    });
    const app = mount(
      cc(() => jsx(ErrorBoundary, { fallback: "boundary", children: jsx(Inner, {}) })),
      container,
    );
    expect(caught).toEqual(["boom"]);
    expect(container.textContent).toBe("");
    app.unmount();
  });

  it("applies the same rule while hydrating", async () => {
    const error = spyOn(console, "error").mockImplementation(() => {});
    const caught: string[] = [];
    try {
      const App = cc(() => {
        onError((err) => caught.push(err.message));
        return jsx(ErrorBoundary, {
          fallback: jsx("i", { children: "boundary" }),
          children: jsx(Boom, {}),
        });
      });
      container.innerHTML = await renderToHydratableString(App);
      const serverFallback = container.querySelector("i");
      const app = hydrate(App, container);
      expect(container.textContent).toBe("boundary");
      expect(container.querySelector("i")).toBe(serverFallback); // hydrated, not rendered twice
      expect(caught).toEqual([]);
      expect(error).not.toHaveBeenCalled();
      app.unmount();
    } finally {
      error.mockRestore();
    }
  });
});

describe("6. Virtual index() and row identity", () => {
  type Row = { id: number; name: string };

  function list(rows: ReturnType<typeof signal<Row[]>>, names: ReturnType<typeof signal<string[]>>) {
    return cc(() =>
      jsx("div", {
        children: [
          jsx(Virtual, {
            each: () => rows.value,
            by: (row: Row) => row.id,
            itemHeight: 10,
            containerHeight: 50,
            children: (row: Row, index: () => number) =>
              jsx("p", { class: "k", children: () => `#${index()} ${row.name}` }),
          }),
          jsx(Virtual, {
            each: () => names.value,
            itemHeight: 10,
            containerHeight: 50,
            children: (name: string) => jsx("p", { class: "n", children: name }),
          }),
        ],
      }),
    );
  }

  function sortedByTop(selector: string): string[] {
    return [...container.querySelectorAll(selector)]
      .map((element) => element as HTMLElement)
      .sort((a, b) => parseFloat(topOf(a)) - parseFloat(topOf(b)))
      .map((element) => element.textContent ?? "");
  }

  function topOf(element: HTMLElement): string {
    return element.style.top || (element.parentElement as HTMLElement).style.top;
  }

  it("updates index() of kept rows on the client", async () => {
    const rows = signal<Row[]>([{ id: 1, name: "a" }, { id: 2, name: "b" }]);
    const names = signal(["a"]);
    const app = mount(list(rows, names), container);
    rows.value = [{ id: 0, name: "z" }, ...rows.value];
    await nextTick();
    expect(sortedByTop(".k")).toEqual(["#0 z", "#1 a", "#2 b"]);
    app.unmount();
  });

  it("updates index() of kept rows and replaces changed items after hydration", async () => {
    const rows = signal<Row[]>([{ id: 1, name: "a" }, { id: 2, name: "b" }]);
    const names = signal(["a", "b"]);
    const App = list(rows, names);
    container.innerHTML = await renderToHydratableString(App);
    const app = hydrate(App, container);
    expect(sortedByTop(".k")).toEqual(["#0 a", "#1 b"]);

    rows.value = [{ id: 0, name: "z" }, ...rows.value];
    names.value = ["x", "y"]; // new items at the same positions
    await nextTick();
    expect(sortedByTop(".k")).toEqual(["#0 z", "#1 a", "#2 b"]);
    expect(sortedByTop(".n")).toEqual(["x", "y"]);
    app.unmount();
  });
});

describe("7. SW201 for number and string `when`", () => {
  it("warns once when static content is rebuilt for a new number, not for render props or Key", async () => {
    setDev(true);
    const warn = spyOn(console, "warn").mockImplementation(() => {});
    try {
      const count = signal(1);
      const label = signal("a");
      const App = cc(function Counts() {
        return jsx("div", {
          children: [
            jsx(Show, { when: () => count.value, children: jsx("b", { children: "static" }) }),
            jsx(Show, { when: () => count.value, children: (value: number) => jsx("b", { children: String(value) }) }),
            jsx(Switch, { children: [jsx(Match, { when: () => label.value, children: "match" })] }),
            jsx(Key, { when: () => count.value, children: "keyed" }),
          ],
        });
      });
      const app = mount(App, container);
      count.value = 2;
      label.value = "b";
      await nextTick();
      count.value = 3;
      await nextTick();
      const messages = warn.mock.calls.map((call) => String(call[0]));
      expect(messages).toHaveLength(2);
      expect(messages[0]).toContain("[Sinwan] SW201: <Show> in <Counts> rebuilt its content because `when` changed from one number to another");
      expect(messages[1]).toContain("<Match> in <Counts>");
      expect(messages[1]).toContain("from one string to another");
      app.unmount();
    } finally {
      warn.mockRestore();
    }
  });

  it("stays silent outside development", async () => {
    const warn = spyOn(console, "warn").mockImplementation(() => {});
    try {
      const count = signal(1);
      const app = mount(
        cc(() => jsx(Show, { when: () => count.value, children: "static" })),
        container,
      );
      count.value = 2;
      await nextTick();
      expect(warn).not.toHaveBeenCalled();
      app.unmount();
    } finally {
      warn.mockRestore();
    }
  });
});

