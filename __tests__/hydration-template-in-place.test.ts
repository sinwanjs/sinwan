/**
 * Compiled templates hydrate in place (2.6.1): the server's DOM nodes are
 * kept, not replaced. Before, only templates whose slots were all reactive
 * text were bound in place; any other template (no slots, attributes,
 * events, components, nested elements) was rebuilt on the client and swapped
 * in, losing DOM identity, focus and scroll. Runs without `__DEV__` (the
 * production path) except the SW210 case.
 *
 * Each case renders the same `TemplateDef` and values on the server (a
 * server template result) and hydrates it with `_$createTemplate`, as
 * compiled code does.
 */

import { afterEach, beforeEach, describe, expect, it, spyOn } from "bun:test";
import { Window } from "happy-dom";
import { cc } from "../src/component/create.ts";
import { onUpdated } from "../src/component/lifecycle.ts";
import { Show } from "../src/component/control-flow.ts";
import { resetDevWarnings } from "../src/dev/warn.ts";
import { safeHtml } from "../src/common/escaper.ts";
import { hydrate } from "../src/hydration/hydrate.ts";
import { jsx } from "../src/jsx/jsx-runtime.ts";
import { nextTick, signal } from "../src/reactivity/index.ts";
import { renderNodeToDOM } from "../src/renderer/render-children.ts";
import { _$createTemplate, isHydrationMode, setHydrationMode } from "../src/renderer/template.ts";
import { SINWAN_SERVER_TEMPLATE } from "../src/renderer/template-identity.ts";
import type { TemplateDef } from "../src/renderer/template-protocol.ts";
import { renderToHydratableString } from "../src/server/hydration-markers.ts";
import type { SinwanComponent, SinwanNode } from "../src/types.ts";

let container: HTMLElement;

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
  resetDevWarnings();
  container = document.createElement("div");
  document.body.appendChild(container);
});

afterEach(() => {
  container.remove();
  Reflect.deleteProperty(globalThis, "__DEV__");
});

function serverTemplate(def: TemplateDef, dynamics: unknown[]): SinwanNode {
  const result: unknown = { [SINWAN_SERVER_TEMPLATE]: true, def, dynamics };
  return result as SinwanNode;
}

function clientTemplate(def: TemplateDef, dynamics: unknown[]): SinwanNode {
  const result: unknown = _$createTemplate(def, dynamics);
  return result as SinwanNode;
}

type Build = (def: TemplateDef, dynamics: unknown[]) => SinwanNode;

/** Server-render `app(serverTemplate)`, then hydrate `app(clientTemplate)`; returns the nodes before hydration. */
async function roundTrip(app: (build: Build) => SinwanComponent) {
  container.innerHTML = await renderToHydratableString(app(serverTemplate));
  const before = [...container.querySelectorAll("*")];
  const instance = hydrate(app(clientTemplate), container);
  const kept = before.filter((node) => node.isConnected).length;
  return { instance, before, kept };
}

describe("compiled templates keep the server DOM", () => {
  it("a template without slots", async () => {
    const def: TemplateDef = { html: "<main><p>plain</p></main>", slots: [] };
    const { instance, before, kept } = await roundTrip((build) => cc(() => build(def, [])));
    expect(kept).toBe(before.length);
    instance.unmount();
  });

  it("attributes, events, refs and reactive text, split from merged static text", async () => {
    const count = signal(1);
    const clicks: string[] = [];
    const ref: { el: Element | null } = { el: null };
    // <p class={…} onclick={…} ref={…}>Hello {"Ada"}!{count.value}<b>{count.value * 2}</b></p>
    const def: TemplateDef = {
      html: "<p>Hello <!--s:0-->!<!--s:1--><b></b></p>",
      slots: [
        { path: [], type: "attr", name: "class" },
        { path: [], type: "event", name: "onclick" },
        { path: [], type: "ref", name: "ref" },
        { path: [1], type: "child" },
        { path: [3], type: "child" },
        { path: [4], type: "child" },
      ],
    };
    const { instance, before, kept } = await roundTrip((build) =>
      cc(() =>
        build(def, [
          () => (count.value > 1 ? "many" : "one"),
          () => clicks.push("click"),
          (el: Element | null) => (ref.el = el),
          "Ada",
          () => count.value,
          () => count.value * 2,
        ]),
      ),
    );
    expect(kept).toBe(before.length);
    const p = container.querySelector("p")!;
    expect(ref.el).toBe(p);
    expect(p.hasAttribute("data-sinwan-ev")).toBe(false);
    expect(container.innerHTML).not.toContain("sinwan-t");
    p.click();
    count.value = 2;
    await nextTick();
    expect(p.className).toBe("many");
    expect(p.textContent).toBe("Hello Ada!24");
    expect(clicks).toEqual(["click"]);
    instance.unmount();
    expect(ref.el).toBeNull();
  });

  it("components, control flow and content props inside the template", async () => {
    const open = signal(true);
    const Badge = cc(() => jsx("span", { class: "badge", children: "B" }));
    const def: TemplateDef = {
      html: "<section><!--s:0--><div></div><article></article></section>",
      slots: [
        { path: [0], type: "child" },
        { path: [1], type: "child" },
        { path: [2], type: "attr", name: "innerHTML" },
      ],
    };
    const { instance, before, kept } = await roundTrip((build) =>
      cc(() =>
        build(def, [
          jsx(Badge, {}),
          jsx(Show, { when: () => open.value, fallback: build({ html: "<i>closed</i>", slots: [] }, []), children: "open" }),
          "<em>trusted</em>",
        ]),
      ),
    );
    expect(kept).toBe(before.length);
    expect(container.querySelector("article")!.innerHTML).toBe("<em>trusted</em>");
    // The fallback was created while hydrating (a server result): it renders on the client later.
    open.value = false;
    await nextTick();
    expect(container.querySelector("i")?.textContent).toBe("closed");
    instance.unmount();
  });

  it("a multi-root template and an object-valued reactive slot", async () => {
    const show = signal(true);
    const def: TemplateDef = { html: "<h1></h1><h2>two</h2>", slots: [{ path: [], type: "child" }] };
    const { instance, before, kept } = await roundTrip((build) =>
      cc(() => build(def, [() => (show.value ? jsx("em", { children: "x" }) : jsx("strong", { children: "y" }))])),
    );
    expect(kept).toBe(before.length);
    expect(container.querySelector("h1 em")).not.toBeNull();
    show.value = false;
    await nextTick();
    expect(container.querySelector("h1")!.textContent).toBe("y");
    instance.unmount();
  });

  it("empty reactive text (with and without server markers) and updated hooks", async () => {
    const label = signal<string | null>("");
    const other = signal<string | null>(null);
    let updates = 0;
    const def: TemplateDef = {
      html: "<p><!--s:0-->|<!--s:1--></p>",
      slots: [{ path: [0], type: "child" }, { path: [2], type: "child" }],
    };
    const { instance } = await roundTrip((build) =>
      cc(() => {
        onUpdated(() => updates++);
        return build(def, [label, () => other.value]);
      }),
    );
    expect(container.querySelector("p")!.textContent).toBe("|");
    label.value = "a";
    other.value = "b";
    await nextTick();
    await nextTick();
    expect(container.querySelector("p")!.textContent).toBe("a|b");
    expect(updates).toBeGreaterThan(0);
    instance.unmount();
  });
});

describe("slots next to other markers", () => {
  it("an empty reactive slot right before trusted HTML", async () => {
    const value = signal<string | null>(null);
    const def: TemplateDef = {
      html: "<p><!--s:0--><!--s:1--></p>",
      slots: [{ path: [0], type: "child" }, { path: [1], type: "child" }],
    };
    const { instance, before, kept } = await roundTrip((build) =>
      cc(() => build(def, [() => value.value, safeHtml("<b>html</b>")])),
    );
    expect(kept).toBe(before.length);
    value.value = "x";
    await nextTick();
    expect(container.querySelector("p")!.textContent).toBe("xhtml");
    instance.unmount();
  });
});

describe("a mismatch falls back to rendering the template again", () => {
  const def: TemplateDef = { html: "<p><b>bold</b></p>", slots: [] };
  const App = cc(() => clientTemplate(def, []));

  it("replaces the server nodes, and warns in development (SW210)", () => {
    Reflect.set(globalThis, "__DEV__", true);
    const warn = spyOn(console, "warn").mockImplementation(() => {});
    try {
      container.innerHTML = "<p><i>other</i></p>";
      const instance = hydrate(App, container);
      expect(container.innerHTML).toContain("<b>bold</b>");
      expect(container.innerHTML).not.toContain("other");
      expect(String(warn.mock.calls[0]?.[0])).toContain("[Sinwan] SW210: Hydration mismatch");
      instance.unmount();
    } finally {
      warn.mockRestore();
    }
  });

  it("a text mismatch falls back too, silently in production", () => {
    const warn = spyOn(console, "warn").mockImplementation(() => {});
    try {
      const textDef: TemplateDef = { html: "<p>expected</p>", slots: [] };
      container.innerHTML = "<p>something else</p>";
      const instance = hydrate(cc(() => clientTemplate(textDef, [])), container);
      expect(container.textContent).toBe("expected");
      expect(warn).not.toHaveBeenCalled();
      instance.unmount();
    } finally {
      warn.mockRestore();
    }
  });

  it("restores the previous hydration mode after a fallback", () => {
    setHydrationMode(false);
    container.innerHTML = "<p><i>other</i></p>";
    const instance = hydrate(App, container);
    expect(isHydrationMode()).toBe(false);
    instance.unmount();
  });
});

describe("server results rendered on the client", () => {
  it("are built live", () => {
    renderNodeToDOM(serverTemplate({ html: "<b>live</b>", slots: [] }, []), container);
    expect(container.innerHTML).toBe("<b>live</b>");
  });
});
