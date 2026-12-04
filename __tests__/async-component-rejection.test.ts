/**
 * A nested async component that rejects is routed like a synchronous setup
 * error: to the nearest `onError`, else logged. Before 2.6.1 only the root
 * component passed to `mount` was handled; a nested one was an unhandled
 * promise rejection.
 */

import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { Window } from "happy-dom";
import { cc } from "../src/component/create.ts";
import { onError, onMounted } from "../src/component/lifecycle.ts";
import { jsx } from "../src/jsx/jsx-runtime.ts";
import { mount } from "../src/renderer/mount.ts";
import { renderNodeToDOM } from "../src/renderer/render-children.ts";

let container: HTMLElement;

function settle(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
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
  container = document.createElement("div");
  document.body.appendChild(container);
});

afterEach(() => {
  container.remove();
});

describe("rejected nested async component", () => {
  it("goes to the nearest onError and never mounts", async () => {
    const log: string[] = [];
    const Broken = cc(async () => {
      onMounted(() => log.push("mounted"));
      await Promise.resolve();
      throw new Error("no data");
    });
    const Panel = cc(() => {
      onError((err) => log.push(`caught ${err.message}`));
      return jsx("div", { children: [jsx(Broken, {}), jsx("p", { children: "sibling" })] });
    });

    const app = mount(Panel, container);
    await settle();
    expect(log).toEqual(["caught no data"]);
    expect(container.textContent).toBe("sibling");
    app.unmount();
  });

  it("wraps a non-Error rejection", async () => {
    const caught: unknown[] = [];
    const Broken = cc(() => Promise.reject("plain reason"));
    const Panel = cc(() => {
      onError((err) => caught.push(err));
      return jsx("div", { children: jsx(Broken, {}) });
    });
    const app = mount(Panel, container);
    await settle();
    expect(caught).toHaveLength(1);
    expect(caught[0]).toBeInstanceOf(Error);
    expect((caught[0] as Error).message).toBe("plain reason");
    app.unmount();
  });

  it("is logged when no component handles it", async () => {
    const errors: unknown[] = [];
    const original = console.error;
    console.error = (...args: unknown[]) => errors.push(args);
    try {
      const Broken = cc(async () => {
        throw new Error("lost");
      });
      const app = mount(cc(() => jsx("section", { children: jsx(Broken, {}) })), container);
      await settle();
      expect(errors).toHaveLength(1);
      expect(String((errors[0] as unknown[])[0])).toContain("[Sinwan] Unhandled component error:");
      app.unmount();
    } finally {
      console.error = original;
    }
  });

  it("is ignored after the component was removed", async () => {
    const caught: string[] = [];
    let fail: (reason: Error) => void = () => {};
    const Broken = cc(() => new Promise<never>((_, reject) => { fail = reject; }));
    const Panel = cc(() => {
      onError((err) => caught.push(err.message));
      return jsx("div", { children: jsx(Broken, {}) });
    });
    const app = mount(Panel, container);
    app.unmount();
    fail(new Error("too late"));
    await settle();
    expect(caught).toEqual([]);
  });

  it("is logged when a rejected promise renders outside any component", async () => {
    const errors: unknown[] = [];
    const original = console.error;
    console.error = (...args: unknown[]) => errors.push(args);
    try {
      renderNodeToDOM(Promise.reject(new Error("orphan")), container, null);
      await settle();
      expect(String((errors[0] as unknown[])[0])).toContain("[Sinwan] Unhandled component error:");
    } finally {
      console.error = original;
    }
  });
});
