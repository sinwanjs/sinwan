import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { Window } from "happy-dom";
import { cc } from "../src/component/create.ts";
import { hydrate } from "../src/hydration/hydrate.ts";
import { jsx } from "../src/jsx/jsx-runtime.ts";
import { computed, nextTick, signal } from "../src/reactivity/index.ts";
import { SINWAN_SERVER_TEMPLATE } from "../src/renderer/template-identity.ts";
import type { TemplateDef } from "../src/renderer/template-protocol.ts";
import { _$createTemplate } from "../src/renderer/template.ts";
import type { MountedReactiveText } from "../src/renderer/types.ts";
import { unmountNode } from "../src/renderer/unmount.ts";
import { renderToHydratableString } from "../src/server/hydration-markers.ts";
import { renderToString } from "../src/server/renderer.ts";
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

function bold(): SinwanNode {
  return jsx("b", { children: "x" });
}

/** `<p>{child}<i /></p>` built without the compiler (the vnode path). */
function paragraph(child: unknown): SinwanComponent {
  return cc(() => jsx("p", { children: [child, jsx("i", {})] }));
}

/** Server-render `App`, put the HTML in the container and hydrate the same component. */
async function roundTrip(App: SinwanComponent) {
  container.innerHTML = await renderToHydratableString(App);
  return hydrate(App, container);
}

describe("server: a signal child holding a node renders the node", () => {
  it("renderToHydratableString, vnode path", async () => {
    const out = await renderToHydratableString(paragraph(signal(bold())));
    expect(out).toContain("<b>x</b>");
    expect(out).not.toContain("[object Object]");
  });

  it("renderToHydratableString, a computed", async () => {
    const out = await renderToHydratableString(paragraph(computed(() => bold())));
    expect(out).toContain("<b>x</b>");
  });

  it("renderToHydratableString, a compiled template slot", async () => {
    const def: TemplateDef = { html: "<p></p>", slots: [{ path: [], type: "child" }] };
    const server: unknown = { [SINWAN_SERVER_TEMPLATE]: true, def, dynamics: [signal(bold())] };
    const out = await renderToHydratableString(cc(() => server as SinwanNode));
    expect(out).toContain("<p><b>x</b></p>");
    expect(out).not.toContain("[object Object]");
  });

  it("renderToString", async () => {
    expect(await renderToString(jsx("p", { children: signal(bold()) }))).toBe("<p><b>x</b></p>");
  });

  it("a signal holding null, false or true renders nothing, not their names", async () => {
    for (const value of [null, false, true]) {
      const out = await renderToHydratableString(paragraph(signal(value)));
      expect(out.replace(/<!--[^>]*-->/g, "").replace(/ data-sinwan-id="[^"]*"/g, "")).toBe("<p><i></i></p>");
    }
  });
});

describe("hydration: a signal child switches between text and nodes", () => {
  it("starting as text: becomes the element, then text again", async () => {
    const value = signal<SinwanNode>("t");
    const instance = await roundTrip(paragraph(value));
    const i = container.querySelector("i");
    expect(html()).toBe("<p>t<i></i></p>");

    value.value = bold();
    await nextTick();
    expect(html()).toBe("<p><b>x</b><i></i></p>");
    expect(container.textContent).not.toContain("[object Object]");

    value.value = "u";
    await nextTick();
    expect(html()).toBe("<p>u<i></i></p>");
    expect(container.querySelector("i")).toBe(i);
    instance.unmount();
  });

  it("starting as an element: keeps the server's element, then switches to text", async () => {
    const value = signal<SinwanNode>(bold());
    container.innerHTML = await renderToHydratableString(paragraph(value));
    const serverBold = container.querySelector("b");
    const instance = hydrate(paragraph(value), container);
    expect(container.querySelector("b")).toBe(serverBold);
    expect(html()).toBe("<p><b>x</b><i></i></p>");

    value.value = "t";
    await nextTick();
    expect(html()).toBe("<p>t<i></i></p>");

    value.value = bold();
    await nextTick();
    expect(html()).toBe("<p><b>x</b><i></i></p>");
    instance.unmount();
  });

  it("starting as null: shows nothing, then the element", async () => {
    const value = signal<SinwanNode>(null);
    const instance = await roundTrip(paragraph(value));
    expect(html()).toBe("<p><i></i></p>");

    value.value = bold();
    await nextTick();
    expect(html()).toBe("<p><b>x</b><i></i></p>");
    instance.unmount();
  });

  it("starting as an empty string: does not take its sibling's node", async () => {
    const value = signal<SinwanNode>("");
    const instance = await roundTrip(paragraph(value));
    const i = container.querySelector("i");
    expect(html()).toBe("<p><i></i></p>");

    value.value = "z";
    await nextTick();
    expect(html()).toBe("<p>z<i></i></p>");
    expect(container.querySelector("i")).toBe(i);
    instance.unmount();
  });

  it("a compiled template slot holding a signal that starts as an element", async () => {
    const def: TemplateDef = { html: "<p></p>", slots: [{ path: [], type: "child" }] };
    const value = signal<SinwanNode>(bold());
    const build = (server: boolean): SinwanComponent =>
      cc(() => {
        const result: unknown = server
          ? { [SINWAN_SERVER_TEMPLATE]: true, def, dynamics: [value] }
          : _$createTemplate(def, [value]);
        return result as SinwanNode;
      });
    container.innerHTML = await renderToHydratableString(build(true));
    const serverBold = container.querySelector("b");
    const instance = hydrate(build(false), container);
    expect(container.querySelector("b")).toBe(serverBold);

    value.value = "t";
    await nextTick();
    expect(html()).toBe("<p>t</p>");
    instance.unmount();
  });

  it("goes from text to the element to nothing", async () => {
    const value = signal<SinwanNode>("t");
    const mounted = await roundTrip(paragraph(value));
    expect(html()).toBe("<p>t<i></i></p>");
    value.value = bold();
    await nextTick();
    value.value = null;
    await nextTick();
    expect(html()).toBe("<p><i></i></p>");
    mounted.unmount();
  });

  it("unmountNode still disposes a reactive-text record (public type, no longer produced)", () => {
    let disposed = 0;
    const record: MountedReactiveText = {
      type: "reactive-text",
      node: document.createTextNode("t"),
      dispose: () => {
        disposed++;
      },
    };
    unmountNode(record);
    expect(disposed).toBe(1);
  });

  it("unmounting removes what the signal shows", async () => {
    const value = signal<SinwanNode>("t");
    const instance = await roundTrip(paragraph(value));
    value.value = bold();
    await nextTick();
    instance.unmount();
    expect(container.querySelector("b")).toBeNull();
  });
});
