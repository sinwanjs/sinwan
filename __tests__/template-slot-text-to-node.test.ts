import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { Window } from "happy-dom";
import { cc } from "../src/component/create.ts";
import { onMounted, onUnmounted, onUpdated } from "../src/component/lifecycle.ts";
import { hydrate } from "../src/hydration/hydrate.ts";
import { jsx } from "../src/jsx/jsx-runtime.ts";
import { mount } from "../src/renderer/mount.ts";
import { renderNodeToDOM } from "../src/renderer/render-children.ts";
import { _$createTemplate } from "../src/renderer/template.ts";
import { unmountNode } from "../src/renderer/unmount.ts";
import { SINWAN_SERVER_TEMPLATE } from "../src/renderer/template-identity.ts";
import type { TemplateDef } from "../src/renderer/template-protocol.ts";
import { nextTick, signal } from "../src/reactivity/index.ts";
import { renderToHydratableString } from "../src/server/hydration-markers.ts";
import type { SinwanComponent, SinwanNode } from "../src/types.ts";

/** `<p>{slot}</p>`: the slot fills its element. */
const fill: TemplateDef = { html: "<p></p>", slots: [{ path: [], type: "child" }] };

/** `<p>before {slot} after<i /></p>`: the slot sits between siblings. */
const between: TemplateDef = {
  html: "<p>before <!--s:0--> after<i></i></p>",
  slots: [{ path: [1], type: "child" }],
};

const bold: TemplateDef = { html: "<b>x</b>", slots: [] };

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
  container = document.createElement("div");
  document.body.appendChild(container);
});

afterEach(() => {
  container.remove();
});

/** The container's HTML without sinwan's comment anchors. */
function html(): string {
  return container.innerHTML.replace(/<!--[^>]*-->/g, "");
}

function serverTemplate(def: TemplateDef, dynamics: unknown[]): SinwanNode {
  const result: unknown = { [SINWAN_SERVER_TEMPLATE]: true, def, dynamics };
  return result as SinwanNode;
}

function clientTemplate(def: TemplateDef, dynamics: unknown[]): SinwanNode {
  const result: unknown = _$createTemplate(def, dynamics);
  return result as SinwanNode;
}

type Build = (def: TemplateDef, dynamics: unknown[]) => SinwanNode;

/** A component rendering `def` with one reactive child slot read from `slot`. */
function app(build: Build, def: TemplateDef, slot: () => unknown): SinwanComponent {
  return cc(() => build(def, [slot]));
}

describe("a reactive child slot that starts as text becomes a node later", () => {
  for (const [label, empty] of [
    ["null", null],
    ["undefined", undefined],
    ["false", false],
    ["0", 0],
    ["text", "t"],
  ] as const) {
    it(`starting as ${label}: renders the element, then the text again`, async () => {
      const open = signal(false);
      const emptyText = empty == null || typeof empty === "boolean" ? "" : String(empty);
      const instance = mount(
        app(clientTemplate, fill, () => (open.value ? _$createTemplate(bold, []) : empty)),
        container,
      );
      expect(html()).toBe(`<p>${emptyText}</p>`);

      open.value = true;
      await nextTick();
      expect(html()).toBe("<p><b>x</b></p>");
      expect(container.textContent).not.toContain("[object Object]");

      open.value = false;
      await nextTick();
      expect(html()).toBe(`<p>${emptyText}</p>`);

      open.value = true;
      await nextTick();
      expect(html()).toBe("<p><b>x</b></p>");
      instance.unmount();
    });
  }

  it("keeps its place between static siblings", async () => {
    const open = signal(false);
    const instance = mount(
      app(clientTemplate, between, () => (open.value ? _$createTemplate(bold, []) : "t")),
      container,
    );
    expect(html()).toBe("<p>before t after<i></i></p>");

    open.value = true;
    await nextTick();
    expect(html()).toBe("<p>before <b>x</b> after<i></i></p>");

    open.value = false;
    await nextTick();
    expect(html()).toBe("<p>before t after<i></i></p>");
    instance.unmount();
  });

  it("mounts a component it switches to, fires its hooks once and the owner's onUpdated", async () => {
    const open = signal(false);
    const events: string[] = [];
    const Panel = cc(() => {
      onMounted(() => events.push("panel mounted"));
      onUnmounted(() => events.push("panel unmounted"));
      return jsx("section", { children: "panel" });
    });
    const App = cc(() => {
      onUpdated(() => events.push("app updated"));
      return _$createTemplate(fill, [() => (open.value ? jsx(Panel, {}) : null)]);
    });
    const instance = mount(App, container);
    expect(events).toEqual([]);

    open.value = true;
    await nextTick();
    expect(html()).toBe("<p><section>panel</section></p>");
    expect(events.filter((event) => event === "panel mounted")).toHaveLength(1);
    expect(events).toContain("app updated");

    open.value = false;
    await nextTick();
    expect(html()).toBe("<p></p>");
    expect(events.filter((event) => event === "panel unmounted")).toHaveLength(1);
    expect(events.filter((event) => event === "panel mounted")).toHaveLength(1);
    instance.unmount();
  });

  it("switches outside any component too", async () => {
    const open = signal(false);
    const mounted = renderNodeToDOM(
      clientTemplate(fill, [() => (open.value ? _$createTemplate(bold, []) : "t")]),
      container,
      null,
      null,
    );
    expect(html()).toBe("<p>t</p>");

    open.value = true;
    await nextTick();
    expect(html()).toBe("<p><b>x</b></p>");

    open.value = false;
    await nextTick();
    expect(html()).toBe("<p>t</p>");
    unmountNode(mounted);
  });

  it("unmounting after the switch removes the element and stops updating", async () => {
    const open = signal(false);
    const reads: boolean[] = [];
    const instance = mount(
      app(clientTemplate, fill, () => {
        reads.push(open.value);
        return open.value ? _$createTemplate(bold, []) : null;
      }),
      container,
    );
    open.value = true;
    await nextTick();
    expect(html()).toBe("<p><b>x</b></p>");

    instance.unmount();
    expect(container.querySelector("b")).toBeNull();
    const before = reads.length;
    open.value = false;
    await nextTick();
    expect(reads).toHaveLength(before);
  });
});

describe("a hydrated reactive child slot that started as text becomes a node later", () => {
  async function roundTrip(def: TemplateDef, slot: () => unknown) {
    container.innerHTML = await renderToHydratableString(app(serverTemplate, def, slot));
    return hydrate(app(clientTemplate, def, slot), container);
  }

  it("server-rendered empty: renders the element, then empty again", async () => {
    const open = signal(false);
    const instance = await roundTrip(fill, () => (open.value ? _$createTemplate(bold, []) : null));
    expect(html()).toBe("<p></p>");

    open.value = true;
    await nextTick();
    expect(html()).toBe("<p><b>x</b></p>");

    open.value = false;
    await nextTick();
    expect(html()).toBe("<p></p>");
    instance.unmount();
  });

  it("server-rendered text between siblings: the element takes the text's place", async () => {
    const open = signal(false);
    const instance = await roundTrip(between, () => (open.value ? _$createTemplate(bold, []) : "t"));
    expect(html()).toBe("<p>before t after<i></i></p>");

    open.value = true;
    await nextTick();
    expect(html()).toBe("<p>before <b>x</b> after<i></i></p>");
    expect(container.textContent).not.toContain("[object Object]");

    open.value = false;
    await nextTick();
    expect(html()).toBe("<p>before t after<i></i></p>");
    instance.unmount();
    expect(container.querySelector("b")).toBeNull();
  });
});
