/**
 * `<ErrorBoundary>` catches errors raised after its content rendered (2.6.1):
 * an async component that rejects (with or without `<Suspense>`), and
 * content rendered later inside it (a `<Show>` that toggles). Before, only
 * errors thrown while the boundary itself rendered were caught; later ones
 * went to `onError` or the console. The nearest catcher still wins. These
 * run without `__DEV__` (the production code path).
 */

import { afterEach, beforeEach, describe, expect, it, spyOn } from "bun:test";
import { Window } from "happy-dom";
import { cc } from "../src/component/create.ts";
import { getCurrentInstance, type ComponentInstance } from "../src/component/instance.ts";
import { onError } from "../src/component/lifecycle.ts";
import { ErrorBoundary, Show } from "../src/component/control-flow.ts";
import { Suspense } from "../src/react/suspense.ts";
import { Activity } from "../src/react/activity.ts";
import { hydrate } from "../src/hydration/hydrate.ts";
import { jsx } from "../src/jsx/jsx-runtime.ts";
import { nextTick, signal } from "../src/reactivity/index.ts";
import { mount } from "../src/renderer/mount.ts";
import { renderToHydratableString } from "../src/server/hydration-markers.ts";

let container: HTMLElement;
let error: ReturnType<typeof spyOn<Console, "error">>;

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

beforeEach(() => {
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
  Reflect.deleteProperty(globalThis, "__DEV__");
  container = document.createElement("div");
  document.body.appendChild(container);
  error = spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  error.mockRestore();
  container.remove();
});

const failNow = signal(true);
const Failing = cc(async () => {
  await wait(2);
  if (failNow.value) throw new Error("async boom");
  return jsx("b", { children: "loaded" });
});
const Boom = cc(() => {
  throw new Error("later boom");
});

let reset: () => void = () => {};
function fallback(err: Error, resetBoundary: () => void) {
  reset = resetBoundary;
  return jsx("i", { children: `fallback: ${err.message}` });
}

describe("client", () => {
  it("catches a rejected async component inside Suspense", async () => {
    failNow.value = true;
    const app = mount(
      cc(() =>
        jsx(ErrorBoundary, {
          fallback,
          children: jsx(Suspense, { fallback: "…", children: jsx(Failing, {}) }),
        }),
      ),
      container,
    );
    await wait(30);
    expect(container.textContent).toBe("fallback: async boom");
    expect(error).not.toHaveBeenCalled();
    app.unmount();
  });

  it("catches a nested async rejection, and reset renders the content again", async () => {
    failNow.value = true;
    const app = mount(
      cc(() =>
        jsx(ErrorBoundary, {
          fallback,
          children: jsx("div", { children: ["before ", jsx(Failing, {})] }),
        }),
      ),
      container,
    );
    await wait(30);
    expect(container.textContent).toBe("fallback: async boom");
    failNow.value = false;
    reset();
    await wait(30);
    expect(container.textContent).toBe("before loaded");
    app.unmount();
  });

  it("catches an error in content rendered later, keeping the first error until reset", async () => {
    const show = signal(false);
    const app = mount(
      cc(() =>
        jsx(ErrorBoundary, {
          fallback,
          children: [
            jsx("p", { children: "stable" }),
            jsx(Show, { when: () => show.value, children: [jsx(Boom, {}), jsx(Boom, {})] }),
          ],
        }),
      ),
      container,
    );
    expect(container.textContent).toBe("stable");
    show.value = true;
    await nextTick();
    await nextTick();
    expect(container.textContent).toBe("fallback: later boom");
    show.value = false;
    reset();
    await nextTick();
    expect(container.textContent).toBe("stable");
    app.unmount();
  });

  it("lets an onError inside the boundary handle a later error", async () => {
    failNow.value = true;
    const caught: string[] = [];
    const Inner = cc(() => {
      onError((err) => caught.push(err.message));
      return jsx(Failing, {});
    });
    const app = mount(cc(() => jsx(ErrorBoundary, { fallback, children: jsx(Inner, {}) })), container);
    await wait(30);
    expect(caught).toEqual(["async boom"]);
    expect(container.textContent).toBe("");
    app.unmount();
  });

  it("beats an ancestor's onError for a later error", async () => {
    failNow.value = true;
    const caught: string[] = [];
    const app = mount(
      cc(() => {
        onError((err) => caught.push(err.message));
        return jsx(ErrorBoundary, { fallback, children: jsx(Failing, {}) });
      }),
      container,
    );
    await wait(30);
    expect(container.textContent).toBe("fallback: async boom");
    expect(caught).toEqual([]);
    app.unmount();
  });

  it("removes content rendered before a synchronous error", () => {
    const Ok = cc(() => jsx("p", { children: "ok" }));
    const app = mount(
      cc(() =>
        jsx("div", {
          children: [
            jsx(ErrorBoundary, {
              fallback: jsx("i", { children: "fb" }),
              children: [jsx(Ok, {}), "text", jsx("section", { children: [jsx(Ok, {}), jsx(Boom, {})] })],
            }),
            "|after",
          ],
        }),
      ),
      container,
    );
    expect(container.textContent).toBe("fb|after");
    app.unmount();
  });

  it("sends an error thrown by the fallback to the next catcher, not back to itself", () => {
    const caught: string[] = [];
    const BrokenFallback = cc(() => {
      throw new Error("fallback broke");
    });
    const app = mount(
      cc(() => {
        onError((err) => caught.push(err.message));
        return jsx(ErrorBoundary, { fallback: jsx(BrokenFallback, {}), children: jsx(Boom, {}) });
      }),
      container,
    );
    expect(caught).toEqual(["fallback broke"]);
    app.unmount();
  });

  it("puts its scope between the owner and the content, and removes it with the boundary", async () => {
    let owner: ComponentInstance | null = null;
    let inside: ComponentInstance | null = null;
    const Probe = cc(() => {
      inside = getCurrentInstance();
      return "probe";
    });
    const visible = signal(true);
    const app = mount(
      cc(() => {
        owner = getCurrentInstance();
        return jsx(Show, {
          when: () => visible.value,
          children: jsx(ErrorBoundary, { fallback: "fb", children: jsx(Probe, {}) }),
        });
      }),
      container,
    );
    const scope = inside!.parent!;
    expect(scope._errorBoundary).toBeDefined();
    expect(scope.parent).toBe(owner);
    expect(owner!.children).toContain(scope);
    visible.value = false;
    await nextTick();
    expect(owner!.children).not.toContain(scope);
    app.unmount();
  });
});

describe("inside Activity", () => {
  it("keeps catching after a hide/show (the scope's setup is replayed too)", async () => {
    const mode = signal<"visible" | "hidden">("visible");
    const show = signal(false);
    // The boundary lives in a component, whose setup replay (on show) walks
    // its child instances, the boundary scope included.
    const Panel = cc(() =>
      jsx(ErrorBoundary, {
        fallback,
        children: [
          jsx("p", { children: "stable" }),
          jsx(Show, { when: () => show.value, children: jsx(Boom, {}) }),
        ],
      }),
    );
    const app = mount(
      cc(() => jsx(Activity, { mode: () => mode.value, children: jsx(Panel, {}) })),
      container,
    );
    mode.value = "hidden";
    await nextTick();
    mode.value = "visible";
    await nextTick();
    expect(container.textContent).toBe("stable");
    show.value = true;
    await nextTick();
    await nextTick();
    expect(container.textContent).toBe("fallback: later boom");
    app.unmount();
  });
});

describe("hydration", () => {
  it("catches a later error after hydration, and reset renders the content again", async () => {
    const show = signal(false);
    const App = cc(() =>
      jsx(ErrorBoundary, {
        fallback,
        children: [
          jsx("p", { children: "stable" }),
          jsx(Show, { when: () => show.value, children: jsx(Boom, {}) }),
        ],
      }),
    );
    container.innerHTML = await renderToHydratableString(App);
    const app = hydrate(App, container);
    expect(container.textContent).toBe("stable");
    show.value = true;
    await nextTick();
    await nextTick();
    expect(container.textContent).toBe("fallback: later boom");
    show.value = false;
    reset();
    await nextTick();
    expect(container.textContent).toBe("stable");

    // A synchronous error in the re-rendered content is caught too.
    show.value = true;
    reset();
    await nextTick();
    expect(container.textContent).toBe("fallback: later boom");
    app.unmount();
  });
});
