/**
 * Event bus fixes found while writing the agent docs (2.6.1), on the
 * production code path (no `__DEV__`). Server renders run without a DOM;
 * type fixes are checked by `tsc` (`bun run typecheck` covers this file).
 *
 *   1. The hooks use the request's bus on the server, and leave nothing behind.
 *   2. A component that never mounts gives its subscription back.
 *   3. `clear(event)` leaves namespace subscriptions alone.
 *   4. The bus can be typed by an event map; typed handlers work on the plain bus.
 *   5. A listener that throws does not stop the others.
 *   6. A listener subscribed during an emit waits for the next one.
 *   7. `listenerCount` / `hasListeners` count matching namespace listeners.
 */

import { beforeEach, describe, expect, it } from "bun:test";
import { Window } from "happy-dom";
import { cc } from "../src/component/create.ts";
import { SinwanEventBus, globalEventBus } from "../src/event/bus.ts";
import { getSSRContext } from "../src/event/ssr-context.ts";
import { useEvent, useEventNamespace, useEventOnce } from "../src/event/use-event.ts";
import { jsx } from "../src/jsx/jsx-runtime.ts";
import { mount } from "../src/renderer/mount.ts";
import { renderToString } from "../src/server/renderer.ts";

const DOM_GLOBALS = ["window", "document", "Element", "HTMLElement", "Node", "Text", "Comment", "DocumentFragment"];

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
  return document.body.appendChild(document.createElement("div"));
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

beforeEach(() => {
  globalEventBus.clear();
});

describe("1. hooks during server renders", () => {
  beforeEach(serverSide);

  it("subscribe to the request's bus, which the render's own emits reach, and leave the global bus empty", async () => {
    const seen: unknown[] = [];
    const Listener = cc(() => {
      useEvent("cart:add", (sku) => seen.push(sku));
      useEventNamespace("cart:*", (event) => seen.push(`ns ${event}`));
      useEventOnce("cart:clear", () => seen.push("cleared"));
      getSSRContext()?.eventBus.emit("cart:add", "tea");
      return jsx("p", { children: "x" });
    });
    for (let i = 0; i < 3; i++) await renderToString(jsx(Listener, {}));
    expect(globalEventBus.listenerCount("cart:add")).toBe(0);
    expect(globalEventBus.listenerCount("cart:clear")).toBe(0);
    globalEventBus.emit("cart:add", "late");
    expect(seen).toEqual(["tea", "ns cart:add", "tea", "ns cart:add", "tea", "ns cart:add"]);
  });

  it("a bus passed explicitly is used, and unsubscribed when the render ends", async () => {
    const bus = new SinwanEventBus();
    const Listener = cc(() => {
      useEvent("ping", () => {}, bus);
      return jsx("p", { children: "x" });
    });
    await renderToString(jsx(Listener, {}));
    expect(bus.listenerCount("ping")).toBe(0);
  });
});

describe("2. a component that never mounts", () => {
  it("an async component unmounted before it resolves gives its subscription back", async () => {
    const container = clientSide();
    const seen: unknown[] = [];
    const Slow = cc(async () => {
      useEvent("ping", (value) => seen.push(value));
      await wait(10);
      return jsx("i", { children: "late" });
    });
    const app = mount(cc(() => jsx("div", { children: jsx(Slow, {}) })), container);
    app.unmount();
    globalEventBus.emit("ping", 1);
    await wait(20);
    expect(seen).toEqual([]);
    expect(globalEventBus.listenerCount("ping")).toBe(0);
  });

  it("outside a component the hooks still throw", () => {
    expect(() => useEvent("x", () => {})).toThrow("useEvent() called outside of component setup.");
  });
});

describe("3 to 7. the bus", () => {
  it("3. clear(event) leaves namespace subscriptions", () => {
    const bus = new SinwanEventBus();
    const seen: string[] = [];
    bus.on("user:login", () => seen.push("direct"));
    bus.onNamespace("user:*", (event) => seen.push(`ns ${event}`));
    bus.onNamespace("*", (event) => seen.push(`all ${event}`));
    bus.clear("user:login");
    bus.emit("user:logout");
    expect(seen).toEqual(["ns user:logout", "all user:logout"]);
  });

  it("4. typed by an event map; typed handlers on the plain bus", () => {
    type User = { id: number };
    const bus = new SinwanEventBus<{ "user:login": [user: User]; toast: [text: string, ms?: number] }>();
    const ids: number[] = [];
    bus.on("user:login", (user) => ids.push(user.id));
    bus.emit("user:login", { id: 7 });
    // @ts-expect-error a number is not the toast's text
    bus.emit("toast", 5);
    // @ts-expect-error unknown event name
    bus.emit("nope");
    const plain = new SinwanEventBus();
    plain.on("user:login", (user: User) => ids.push(user.id));
    plain.emit("user:login", { id: 8 });
    expect(ids).toEqual([7, 8]);
  });

  it("5. a listener that throws does not stop the others; the error is thrown after", () => {
    const bus = new SinwanEventBus();
    const seen: string[] = [];
    bus.on("e", () => {
      throw new Error("first");
    });
    bus.on("e", () => seen.push("second ran"));
    bus.onNamespace("e", () => seen.push("namespace ran"));
    expect(() => bus.emit("e")).toThrow("first");
    expect(seen).toEqual(["second ran", "namespace ran"]);

    bus.on("e", () => {
      throw new Error("another");
    });
    let thrown: unknown;
    try {
      bus.emit("e");
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(AggregateError);
    expect(thrown instanceof AggregateError && thrown.errors.length).toBe(2);
  });

  it("6. a listener subscribed during an emit waits for the next emit; once is removed before it runs", () => {
    const bus = new SinwanEventBus();
    let added = 0;
    bus.on("e", () => {
      bus.on("e", () => added++);
    });
    bus.emit("e");
    expect(added).toBe(0);
    bus.emit("e");
    expect(added).toBe(1);

    let onceCalls = 0;
    bus.once("o", () => {
      onceCalls++;
      bus.emit("o");
    });
    bus.emit("o");
    expect(onceCalls).toBe(1);
  });

  it("7. listenerCount and hasListeners count matching namespace listeners", () => {
    const bus = new SinwanEventBus();
    bus.onNamespace("a:*", () => {});
    expect(bus.hasListeners("a:b")).toBe(true);
    expect(bus.listenerCount("a:b")).toBe(1);
    bus.on("a:b", () => {});
    expect(bus.listenerCount("a:b")).toBe(2);
    expect(bus.hasListeners("c")).toBe(false);
  });
});
